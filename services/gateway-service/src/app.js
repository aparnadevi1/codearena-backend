const express = require("express");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { isValidUuid, parseSubmissionInput } = require("../../../shared/validators/submission-input.validator");
const { parseSnapshot } = require("../../../shared/validators/submission-snapshot.validator");

function createGatewayApp(config) {
  const app = express();
  const sessions = new Map();
  const maxAgeMs = 24 * 60 * 60 * 1000;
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
    const now = Date.now();
    for (const [token, session] of sessions) if (session.expiresAt < now) sessions.delete(token);
    const token = (req.get("cookie") || "").split(";").map((part) => part.trim()).find((part) => part.startsWith("codearena_session="))?.slice("codearena_session=".length);
    let session = token && /^[A-Za-z0-9_-]{43}$/.test(token) ? sessions.get(token) : undefined;
    if (!session) {
      if (sessions.size >= 1000) return fail(res, 503, "Local browser session capacity reached");
      const fresh = randomBytes(32).toString("base64url");
      session = { ids: new Set(), expiresAt: now + maxAgeMs };
      sessions.set(fresh, session);
      res.cookie("codearena_session", fresh, { httpOnly: true, sameSite: "strict", path: "/api/browser", maxAge: maxAgeMs });
    }
    req.browserSession = session;
    next();
  }, express.json({ limit: "2mb" }));

  async function upstream(url, { method = "GET", body, authenticated = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetch(url, { method, redirect: "error", cache: "no-store", signal: controller.signal,
        headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(authenticated ? { "x-admin-key": config.adminKey } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      const value = await response.json();
      return { status: response.status, value };
    } finally { clearTimeout(timer); }
  }
  const owns = (req, res, next) => {
    if (!isValidUuid(req.params.id) || !req.browserSession.ids.has(req.params.id)) return fail(res, 404, "Submission is not available in this local browser session");
    next();
  };
  app.get("/api/browser/session", (req, res) => res.json({ success: true, data: { socketUrl: config.socketUrl } }));
  app.get("/api/browser/problems", async (req, res) => {
    const params = new URLSearchParams();
    for (const key of ["page", "limit", "search", "difficulty", "tag"]) if (typeof req.query[key] === "string") params.set(key, req.query[key]);
    const result = await upstream(`${config.problemUrl}/api/v1/problems?${params}`);
    if (result.status !== 200 || result.value.success !== true || !Array.isArray(result.value.data)) return fail(res, 503, "Problem Service is temporarily unavailable");
    res.json(result.value);
  });
  app.post("/api/browser/submissions", async (req, res) => {
    const input = parseSubmissionInput(req.body);
    if (!input) return fail(res, 400, "Choose a problem/language and provide nonblank code of at most 50000 characters");
    if (req.browserSession.ids.size >= 50) return fail(res, 429, "This local session has reached its submission limit");
    const result = await upstream(`${config.submissionUrl}/api/v1/submissions`, { method: "POST", body: input, authenticated: true });
    const snapshot = parseSnapshot(result.value.data, result.value.data?.id);
    if (snapshot && snapshot.problemId === input.problemId && snapshot.language === input.language && [201, 503].includes(result.status)) {
      req.browserSession.ids.add(snapshot.id);
      return res.status(result.status).json({ success: result.status === 201, data: snapshot,
        message: result.status === 201 ? "Submission created" : "Submission saved; queue dispatch could not be confirmed" });
    }
    return fail(res, [400, 404, 503].includes(result.status) ? result.status : 503, "Submission could not be confirmed; check the local services before submitting again");
  });
  app.get("/api/browser/submissions/:id", owns, async (req, res) => {
    const result = await upstream(`${config.submissionUrl}/api/v1/submissions/${req.params.id}`, { authenticated: true });
    const snapshot = parseSnapshot(result.value.data, req.params.id);
    if (result.status !== 200 || !snapshot) return fail(res, result.status === 404 ? 404 : 503, "Submission status is temporarily unavailable");
    res.json({ success: true, data: snapshot });
  });
  app.post("/api/browser/submissions/:id/socket-ticket", owns, async (req, res) => {
    const result = await upstream(`${config.submissionUrl}/api/v1/submissions/${req.params.id}/socket-ticket`, { method: "POST", authenticated: true });
    const ticket = result.value.data;
    if (result.status !== 201 || ticket?.submissionId !== req.params.id || !/^[A-Za-z0-9_-]{43}$/.test(ticket.ticket)) return fail(res, 503, "Live connection temporarily unavailable");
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
