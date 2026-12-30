const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { createGatewayApp } = require("../services/gateway-service/src/app");
const { getWebConfig } = require("../services/gateway-service/src/config");

test("local admin console keeps the API key server-side and forwards protected problem operations", async () => {
  const adminKey = "admin-console-test-" + randomUUID();
  const problemId = "11111111-1111-4111-8111-111111111111";
  const requests = [];
  const upstream = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, key: req.headers["x-admin-key"] });
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.method === "DELETE") { res.statusCode = 204; return res.end(); }
      const parsed = body ? JSON.parse(body) : {};
      const data = req.method === "POST" ? { id: problemId, title: parsed.title, difficulty: parsed.difficulty || "Easy" } : [{ id: problemId, title: "Existing", difficulty: "Easy" }];
      res.statusCode = req.method === "POST" ? 201 : 200;
      return res.end(JSON.stringify({ success: true, data }));
    });
  });
  await once(upstream.listen(0, "127.0.0.1"), "listening");
  const config = getWebConfig({ AUTH_SERVICE_KEY: "auth-console-test-" + randomUUID(), GATEWAY_SERVICE_KEY: "gateway-console-test-" + randomUUID(), ADMIN_API_KEY: adminKey, PROBLEM_SERVICE_URL: `http://127.0.0.1:${upstream.address().port}` });
  const web = createGatewayApp(config).listen(0, "127.0.0.1");
  await once(web, "listening");
  const base = `http://127.0.0.1:${web.address().port}/api/browser`;
  const call = (path, options = {}) => fetch(base + path, { ...options, headers: { "x-codearena-client": "react", ...(options.body ? { "content-type": "application/json" } : {}), ...(options.headers || {}) } });
  try {
    assert.equal((await call("/admin/login", { method: "POST", body: JSON.stringify({ key: "wrong" }) })).status, 401);
    const login = await call("/admin/login", { method: "POST", body: JSON.stringify({ key: adminKey }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";", 1)[0];
    const auth = { Cookie: cookie };
    assert.equal((await call("/admin/problems", { headers: auth })).status, 200);
    assert.equal((await (await call("/admin/problems", { headers: auth })).json()).success, true);
    assert.equal((await call("/admin/problems", { method: "POST", headers: auth, body: JSON.stringify({ title: "Created", difficulty: "Medium", unwanted: "discard" }) })).status, 201);
    assert.equal((await call(`/admin/problems/${problemId}`, { method: "PATCH", headers: auth, body: JSON.stringify({ title: "Renamed" }) })).status, 200);
    assert.equal((await call(`/admin/problems/${problemId}`, { method: "DELETE", headers: auth })).status, 204);
    assert.ok(requests.every((request) => request.key === adminKey));
    assert.equal((await call("/admin/logout", { method: "POST", headers: auth })).status, 200);
    assert.equal((await call("/admin/problems", { headers: auth })).status, 401);
  } finally { web.close(); upstream.close(); }
});
