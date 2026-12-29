const express = require("express");
const path = require("node:path");
const { authRequest, parseIdentity } = require("../../../shared/clients/auth.client");
const { isValidUuid, parseSubmissionInput } = require("../../../shared/validators/submission-input.validator");
const { parseSnapshot } = require("../../../shared/validators/submission-snapshot.validator");

function createGatewayApp(config) {
  const app = express();
  const fail = (res, status, message) => res.status(status).json({ success: false, message, data: null });
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff"); res.set("Referrer-Policy", "no-referrer");
    res.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
    next();
  });
  app.get("/health", (req, res) => res.json({ success: true }));
  app.use("/api/browser", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const host = req.get("host") || "";
    if (!/^(?:127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(host) || req.get("sec-fetch-site") === "cross-site") return fail(res, 403, "Local browser access only");
    const origin = req.get("origin");
    if ((origin && origin !== `http://${host}` && !config.origins.includes(origin)) || req.get("x-codearena-client") !== "react") return fail(res, 403, "Browser request is not authorized");
    next();
  }, express.json({ limit: "2mb" }));

  async function upstream(url, { method = "GET", body, identity } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetch(url, { method, redirect: "error", cache: "no-store", signal: controller.signal,
        headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(identity ? { "x-service-key": config.gatewayKey, "x-user-id": identity.user.id, "x-session-id": identity.sessionId } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      const value = await response.json();
      return { status: response.status, value };
    } finally { clearTimeout(timer); }
  }
  const cookieOptions = { httpOnly: true, sameSite: "strict", path: "/api/browser" };
  const readToken = (req) => {
    const token = (req.get("cookie") || "").split(";").map((part) => part.trim()).find((part) => part.startsWith("codearena_session="))?.slice("codearena_session=".length);
    return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
  };
  async function identify(req) {
    const token = readToken(req); if (!token) return undefined;
    const result = await authRequest(config, "/v1/session", { token });
    if (result.status === 401) return undefined;
    const identity = result.status === 200 && result.value.success ? parseIdentity(result.value.data) : undefined;
    if (!identity) throw Error("Authentication unavailable");
    return identity;
  }
  async function requireUser(req, res, next) {
    const identity = await identify(req);
    if (!identity) { res.clearCookie("codearena_session", cookieOptions); return fail(res, 401, "Please sign in to access submissions"); }
    req.identity = identity; next();
  }
  app.get("/api/browser/session", async (req, res) => {
    const identity = await identify(req);
    if (!identity && readToken(req)) res.clearCookie("codearena_session", cookieOptions);
    res.json({ success: true, data: { socketUrl: config.socketUrl, user: identity?.user || null } });
  });
  for (const operation of ["register", "login"]) app.post("/api/browser/auth/" + operation, async (req, res) => {
    const body = { email: req.body?.email, password: req.body?.password, ...(operation === "register" ? { name: req.body?.name } : {}) };
    const result = await authRequest(config, "/v1/" + operation, { method: "POST", body, token: readToken(req) });
    if (![200, 201].includes(result.status)) return fail(res, [400, 401, 409, 429].includes(result.status) ? result.status : 503,
      result.status === 401 ? "Email or password is incorrect" : result.status === 409 ? "An account with that email already exists" : result.status === 429 ? "Too many attempts. Try again later" : result.status === 400 ? "Use a valid email, name and a password of 12–128 characters" : "Authentication temporarily unavailable");
    const identity = parseIdentity(result.value.data), token = result.value.data?.token;
    if (!identity || !/^[A-Za-z0-9_-]{43}$/.test(token || "")) return fail(res, 503, "Authentication temporarily unavailable");
    res.cookie("codearena_session", token, { ...cookieOptions, maxAge: Date.parse(identity.expiresAt) - Date.now() });
    res.status(result.status).json({ success: true, data: { user: identity.user, socketUrl: config.socketUrl } });
  });
  app.post("/api/browser/auth/logout", async (req, res) => {
    const token = readToken(req);
    if (token) {
      const result = await authRequest(config, "/v1/logout", { method: "POST", token });
      if (result.status !== 200) return fail(res, 503, "Logout could not be confirmed. Try again");
    }
    res.clearCookie("codearena_session", cookieOptions); res.json({ success: true, data: null });
  });
  app.get("/api/browser/problems", async (req, res) => {
    const params = new URLSearchParams();
    for (const key of ["page", "limit", "search", "difficulty", "tag"]) if (typeof req.query[key] === "string") params.set(key, req.query[key]);
    const result = await upstream(`${config.problemUrl}/api/v1/problems?${params}`);
    if (result.status !== 200 || result.value.success !== true || !Array.isArray(result.value.data)) return fail(res, 503, "Problem Service is temporarily unavailable");
    res.json(result.value);
  });
  app.post("/api/browser/submissions", requireUser, async (req, res) => {
    const input = parseSubmissionInput(req.body);
    if (!input) return fail(res, 400, "Choose a problem/language and provide nonblank code of at most 50000 characters");
    const result = await upstream(`${config.submissionUrl}/internal/v1/user-submissions`, { method: "POST", body: input, identity: req.identity });
    const snapshot = parseSnapshot(result.value.data, result.value.data?.id);
    if (snapshot && snapshot.problemId === input.problemId && snapshot.language === input.language && [201, 503].includes(result.status)) {
      return res.status(result.status).json({ success: result.status === 201, data: snapshot,
        message: result.status === 201 ? "Submission created" : "Submission saved; queue dispatch could not be confirmed" });
    }
    return fail(res, [400, 404, 503].includes(result.status) ? result.status : 503, "Submission could not be confirmed; check the local services before submitting again");
  });
  app.get("/api/browser/submissions", requireUser, async (req, res) => {
    const result = await upstream(config.submissionUrl + "/internal/v1/user-submissions?limit=20", { identity: req.identity });
    if (result.status !== 200 || !Array.isArray(result.value.data)) return fail(res, 503, "Submission history temporarily unavailable");
    const snapshots = result.value.data.map((value) => parseSnapshot(value, value.id));
    if (snapshots.some((value) => !value)) return fail(res, 503, "Submission history temporarily unavailable");
    res.json({ success: true, data: snapshots });
  });
  app.get("/api/browser/submissions/:id", requireUser, async (req, res) => {
    if (!isValidUuid(req.params.id)) return fail(res, 404, "Submission not found");
    const result = await upstream(`${config.submissionUrl}/internal/v1/user-submissions/${req.params.id}`, { identity: req.identity });
    const snapshot = parseSnapshot(result.value.data, req.params.id);
    if (result.status !== 200 || !snapshot) return fail(res, result.status === 404 ? 404 : 503, "Submission status is temporarily unavailable");
    res.json({ success: true, data: snapshot });
  });
  app.post("/api/browser/submissions/:id/socket-ticket", requireUser, async (req, res) => {
    if (!isValidUuid(req.params.id)) return fail(res, 404, "Submission not found");
    const result = await upstream(`${config.submissionUrl}/internal/v1/user-submissions/${req.params.id}/socket-ticket`, { method: "POST", identity: req.identity });
    const ticket = result.value.data;
    if (result.status !== 201 || ticket?.submissionId !== req.params.id || !/^[A-Za-z0-9_-]{43}$/.test(ticket.ticket)) return fail(res, result.status === 404 ? 404 : 503, "Live connection temporarily unavailable");
    res.status(201).json({ success: true, data: { ticket: ticket.ticket, submissionId: req.params.id, expiresInSeconds: 60 } });
  });
  app.use("/api", (req, res) => fail(res, 404, "Route not found"));
  const dist = path.resolve(__dirname, "../../../frontend/dist");
  app.use(express.static(dist, { dotfiles: "deny" }));
  app.use((req, res) => {
    if (req.method === "GET" && req.accepts("html")) return res.sendFile(path.join(dist, "index.html"));
    return fail(res, 404, "Route not found");
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === "entity.parse.failed") return fail(res, 400, "Invalid JSON body");
    if (error.type === "entity.too.large") return fail(res, 413, "Request body is too large");
    return fail(res, 503, "Local web service is temporarily unavailable");
  });
  return app;
}
module.exports = { createGatewayApp };
