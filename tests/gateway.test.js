const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createServer, request } = require("node:http");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { createGatewayApp } = require("../services/gateway-service/src/app");
const { getWebConfig } = require("../services/gateway-service/src/config");

const keys = { AUTH_SERVICE_KEY: "auth-test-" + randomUUID(), GATEWAY_SERVICE_KEY: "gateway-test-" + randomUUID() };
test("Web gateway requires separate backend service keys and fixed HTTP origins", () => {
  assert.equal(getWebConfig(keys).port, 4100);
  for (const change of [{ AUTH_SERVICE_KEY: "" }, { GATEWAY_SERVICE_KEY: "short" }, { WEB_PORT: "0" }, { WEB_PORT: "x" },
    { AUTH_SERVICE_URL: "https://user:pass@example.com" }, { PROBLEM_SERVICE_URL: "https://a.test/private" }, { WEB_ALLOWED_ORIGINS: "*" }]) {
    assert.throws(() => getWebConfig({ ...keys, ...change }));
  }
});
test("Gateway rejects cross-site requests and anonymous submission access without creating an in-memory login", async () => {
  const app = createGatewayApp(getWebConfig(keys)); const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const call = (route, headers = {}) => fetch(base + "/api/browser" + route, { headers: { "x-codearena-client": "react", ...headers } });
  try {
    const session = await call("/session"); assert.equal((await session.json()).data.user, null); assert.equal(session.headers.get("set-cookie"), null);
    assert.equal((await fetch(base + "/api/browser/session")).status, 403);
    assert.equal((await call("/session", { Origin: "https://evil.test" })).status, 403);
    assert.equal((await call("/session", { "sec-fetch-site": "cross-site" })).status, 403);
    const rebound = await new Promise((resolve, reject) => { const req = request(base + "/api/browser/session", { headers: { Host: "evil.test:4100", "x-codearena-client": "react" } },
      (response) => { response.resume(); resolve(response.statusCode); }); req.on("error", reject); req.end(); });
    assert.equal(rebound, 403);
    assert.equal((await call("/submissions/" + randomUUID())).status, 401);
    assert.equal((await call("/internal/admin")).status, 404);
    assert.equal((await call("/session")).headers.get("cache-control"), "no-store");
  } finally { server.close(); server.closeAllConnections(); }
});
