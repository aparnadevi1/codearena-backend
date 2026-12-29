const express = require("express");
const { createHash, randomBytes } = require("node:crypto");
const { matchesKey } = require("../../../shared/middleware/api-key.middleware");
const { sessionRevocationChannel } = require("../../../shared/config/socket-events");
const { hashPassword, verifyPassword } = require("./passwords");
const tokenDigest = (token) => createHash("sha256").update(token).digest("hex");
const publicUser = (user) => ({ id: user._id, email: user.email, name: user.name });
function parseCredentials(body, registering = false) {
  if (!body || typeof body.email !== "string" || typeof body.password !== "string") return undefined;
  const email = body.email.trim().toLowerCase(), password = body.password;
  if (email.length > 254 || !/^[\x21-\x7e]+$/.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 128 || !password.trim()) return undefined;
  if (registering && (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 60)) return undefined;
  return { email, password, ...(registering ? { name: body.name.trim() } : {}) };
}
function createAuthApp({ config, store, redis }) {
  const app = express(); let hashing = 0;
  const fail = (res, status, message) => res.status(status).json({ success: false, message, data: null });
  app.disable("x-powered-by");
  app.get("/health", (req, res) => res.json({ success: true }));
  app.get("/ready", (req, res) => { const ready = store.connection.readyState === 1 && redis.status === "ready"; res.status(ready ? 200 : 503).json({ success: ready }); });
  app.use("/v1", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!matchesKey(req.get("x-service-key"), config.serviceKey)) return fail(res, 401, "Unauthorized");
    next();
  }, express.json({ limit: "8kb" }));
  const bearer = (req) => /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get("authorization") || "")?.[1];
  async function revoke(token) {
    if (!token) return;
    const sessionId = tokenDigest(token);
    await store.Session.deleteOne({ _id: sessionId });
    await redis.publish(sessionRevocationChannel(config.prefix), JSON.stringify({ sessionId }));
  }
  async function issue(user, previousToken) {
    await revoke(previousToken);
    const token = randomBytes(32).toString("base64url"), sessionId = tokenDigest(token), expiresAt = new Date(Date.now() + config.sessionMs);
    await store.Session.create({ _id: sessionId, userId: user._id, expiresAt });
    return { user: publicUser(user), token, sessionId, expiresAt: expiresAt.toISOString() };
  }
  async function identity(sessionId) {
    const session = await store.Session.findOne({ _id: sessionId, expiresAt: { $gt: new Date() } });
    if (!session) return undefined;
    const user = await store.User.findById(session.userId);
    return user ? { user: publicUser(user), sessionId, expiresAt: session.expiresAt.toISOString() } : undefined;
  }
  const limitScript = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900) end; return n";
  for (const operation of ["register", "login"]) app.post(`/v1/${operation}`, async (req, res) => {
    const input = parseCredentials(req.body, operation === "register");
    if (!input) return fail(res, 400, "Provide a valid email and a password of 12–128 characters; registration also requires a name of 1–60 characters");
    const address = req.socket.remoteAddress || "local";
    const bucket = tokenDigest(operation + ":" + address + (operation === "login" ? ":" + input.email : ""));
    const count = await redis.eval(limitScript, 1, `${config.prefix}:auth-rate:${bucket}`);
    if (count > (operation === "register" ? 5 : 10)) { res.set("Retry-After", "900"); return fail(res, 429, "Too many attempts. Try again later"); }
    if (hashing >= 2) return fail(res, 503, "Authentication is busy. Try again shortly");
    hashing++;
    try {
      let user;
      if (operation === "register") {
        const password = await hashPassword(input.password);
        try { user = await store.User.create({ email: input.email, name: input.name, ...password }); }
        catch (error) { if (error.code === 11000) return fail(res, 409, "An account with that email already exists"); throw error; }
      } else {
        user = await store.User.findOne({ email: input.email }).select("+passwordHash +passwordSalt +passwordVersion");
        if (!await verifyPassword(input.password, user)) return fail(res, 401, "Email or password is incorrect");
      }
      res.status(operation === "register" ? 201 : 200).json({ success: true, data: await issue(user, bearer(req)) });
    } finally { hashing--; }
  });
  app.get("/v1/session", async (req, res) => {
    const token = bearer(req); const data = token ? await identity(tokenDigest(token)) : undefined;
    if (!data) return fail(res, 401, "Login required"); res.json({ success: true, data });
  });
  app.get("/v1/sessions/:id", async (req, res) => {
    const data = /^[0-9a-f]{64}$/.test(req.params.id) ? await identity(req.params.id) : undefined;
    if (!data) return fail(res, 401, "Session is no longer active"); res.json({ success: true, data });
  });
  app.post("/v1/logout", async (req, res) => { await revoke(bearer(req)); res.json({ success: true, data: null }); });
  app.use((req, res) => fail(res, 404, "Route not found"));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === "entity.parse.failed") return fail(res, 400, "Invalid JSON");
    if (error.type === "entity.too.large") return fail(res, 413, "Request too large");
    return fail(res, 503, "Authentication service temporarily unavailable");
  });
  return app;
}
module.exports = { createAuthApp, parseCredentials, tokenDigest };
