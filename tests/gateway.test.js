const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createServer, request } = require("node:http");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { createGatewayApp } = require("../services/gateway-service/src/app");
const { getWebConfig } = require("../services/gateway-service/src/config");

test("Local web configuration requires a backend-only key and fixed HTTP origins", () => {
  assert.equal(getWebConfig({ ADMIN_API_KEY: "test" }).port, 4100);
  for (const change of [{ ADMIN_API_KEY: "" }, { WEB_PORT: "0" }, { WEB_PORT: "x" }, { PROBLEM_SERVICE_URL: "https://a.test/private" },
    { SUBMISSION_SERVICE_URL: "http://user:pass@a.test" }, { SOCKET_PUBLIC_URL: "javascript:alert(1)" }, { WEB_ALLOWED_ORIGINS: "*" }]) {
    assert.throws(() => getWebConfig({ ADMIN_API_KEY: "test", ...change }));
  }
});

test("Browser gateway keeps credentials server-side, binds IDs to sessions and rejects CSRF/arbitrary proxy routes", async () => {
  const secret = "BACKEND_PRIVATE_" + randomUUID(); const problemId = randomUUID(), id = randomUUID(); const requests = [];
  const now = new Date().toISOString();
  let partial = false;
  const snapshot = () => ({ id, problemId, language: "python", status: partial ? "PENDING" : "QUEUED", createdAt: now, updatedAt: now, sourceCode: "SOURCE_PRIVATE" });
  const upstream = createServer(async (req, res) => {
    let raw = ""; for await (const part of req) raw += part;
    requests.push({ path: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });
    res.setHeader("Content-Type", "application/json");
    if (req.url.startsWith("/api/v1/problems")) return res.end(JSON.stringify({ success: true, data: [{ id: problemId, title: "Sum" }], pagination: { total: 1 } }));
    if (req.url.endsWith("/socket-ticket")) { res.statusCode = 201; return res.end(JSON.stringify({ success: true, data: { ticket: "t".repeat(43), submissionId: id } })); }
    if (req.method === "POST") res.statusCode = partial ? 503 : 201;
    res.end(JSON.stringify({ success: !partial, data: snapshot(), message: secret }));
  });
  upstream.listen(0, "127.0.0.1"); await once(upstream, "listening");
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;
  const app = createGatewayApp({ ...getWebConfig({ ADMIN_API_KEY: secret }), problemUrl: upstreamUrl, submissionUrl: upstreamUrl });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening"); const base = `http://127.0.0.1:${server.address().port}`;
  const call = (route, options = {}, cookie) => fetch(base + "/api/browser" + route, { ...options,
    headers: { "x-codearena-client": "react", ...(cookie ? { cookie } : {}), ...options.headers } });
  try {
    const session = await call("/session"); const setCookie = session.headers.get("set-cookie"); const cookie = setCookie.split(";")[0];
    assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /SameSite=Strict/i); assert.equal(session.headers.get("cache-control"), "no-store");
    assert.equal(JSON.stringify(await session.json()).includes(secret), false);
    assert.equal((await fetch(base + "/api/browser/session")).status, 403);
    assert.equal((await call("/session", { headers: { Origin: "https://evil.test" } }, cookie)).status, 403);
    assert.equal((await call("/session", { headers: { "sec-fetch-site": "cross-site" } }, cookie)).status, 403);
    const rebound = await new Promise((resolve, reject) => {
      const req = request(base + "/api/browser/session", { headers: { Host: "evil.test:4100", "x-codearena-client": "react", cookie } },
        (response) => { response.resume(); resolve(response.statusCode); });
      req.on("error", reject); req.end();
    });
    assert.equal(rebound, 403);
    const problemResponse = await call("/problems", {}, cookie); assert.equal(problemResponse.status, 200);
    assert.equal(requests.at(-1).headers["x-admin-key"], undefined);
    const sourceCode = "  print(5)\n";
    const created = await call("/submissions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "UNTRUSTED" },
      body: JSON.stringify({ problemId, language: "python", sourceCode, status: "ACCEPTED", result: {}, adminKey: "forged" }) }, cookie);
    assert.equal(created.status, 201); const value = await created.json();
    assert.equal(JSON.stringify(value).includes("PRIVATE"), false);
    assert.deepEqual(requests.at(-1).body, { problemId, language: "python", sourceCode });
    assert.equal(requests.at(-1).headers["x-admin-key"], secret); assert.equal(requests.at(-1).headers.authorization, undefined);
    assert.equal(requests.at(-1).headers.cookie, undefined);
    assert.equal((await call(`/submissions/${id}`, {}, cookie)).status, 200);
    const issued = await call(`/submissions/${id}/socket-ticket`, { method: "POST" }, cookie);
    assert.equal(issued.status, 201); assert.equal((await issued.json()).data.ticket, "t".repeat(43));
    const outsider = await call("/session"); const otherCookie = outsider.headers.get("set-cookie").split(";")[0];
    const before = requests.length;
    assert.equal((await call(`/submissions/${id}`, {}, otherCookie)).status, 404);
    assert.equal((await call(`/submissions/${id}/socket-ticket`, { method: "POST" }, otherCookie)).status, 404);
    assert.equal(requests.length, before);
    assert.equal((await call("/internal/v1/submissions/" + id, {}, cookie)).status, 404);
    assert.equal((await call(`/submissions/${id}/queue`, { method: "POST" }, cookie)).status, 404);
    assert.equal((await call("/submissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"oops":' }, cookie)).status, 400);
    partial = true;
    const saved = await call("/submissions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ problemId, language: "python", sourceCode }) }, otherCookie);
    assert.equal(saved.status, 503); assert.equal((await saved.json()).data.status, "PENDING");
    assert.equal((await call(`/submissions/${id}`, {}, otherCookie)).status, 200);
  } finally { server.close(); server.closeAllConnections(); upstream.close(); upstream.closeAllConnections(); }
});
