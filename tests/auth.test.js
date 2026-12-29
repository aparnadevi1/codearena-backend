const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const { io } = require("socket.io-client");
const { parseCredentials, tokenDigest } = require("../services/auth-service/src/app");
const { startAuthService } = require("../services/auth-service/src/server");
const { getAuthConfig } = require("../services/auth-service/src/config");
const { startWebGateway } = require("../services/gateway-service/src/server");
const { getWebConfig } = require("../services/gateway-service/src/config");
const { startSocketService } = require("../services/socket-service/src/server");
const { getSocketConfig } = require("../services/socket-service/src/config/socket.config");
const { startProblemStub } = require("./fixtures/problem-http-server");
const { connectQueue } = require("../services/submission-service/src/queues/submission.queue");
const Submission = require("../services/submission-service/src/models/submission.model");
const { prefix } = require("./fixtures/queue-test-env").configureQueueTests();
const enabled = { skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL, timeout: 60000 };
const password = "A careful practice password 7!";
async function waitFor(check) { for (let i = 0; i < 400; i++) { const value = await check(); if (value) return value; await delay(20); } throw Error("Auth test condition timed out"); }
async function fixture(withSubmissions = false) {
  const suffix = randomUUID().replaceAll("-", ""), authDb = "codearena_auth_test_" + suffix, subDb = "codearena_owner_" + suffix;
  const authKey = "auth-test-key-" + randomUUID(), gatewayKey = "gateway-test-key-" + randomUUID(), socketKey = "socket-test-key-" + randomUUID();
  const uri = new URL(process.env.TEST_MONGODB_URI); uri.pathname = "/" + authDb;
  const config = getAuthConfig({ AUTH_MONGODB_URI: uri.toString(), AUTH_SERVICE_KEY: authKey, REDIS_URL: process.env.TEST_REDIS_URL, SUBMISSION_QUEUE_PREFIX: prefix });
  let auth = await startAuthService({ config, port: 0 });
  const old = Object.fromEntries(["GATEWAY_SERVICE_KEY", "SOCKET_SERVICE_KEY", "PROBLEM_SERVICE_URL"].map((name) => [name, process.env[name]]));
  Object.assign(process.env, { GATEWAY_SERVICE_KEY: gatewayKey, SOCKET_SERVICE_KEY: socketKey });
  let submissions, problem, web, sockets, webConfig;
  if (withSubmissions) {
    const subUri = new URL(process.env.TEST_MONGODB_URI); subUri.pathname = "/" + subDb;
    await mongoose.connect(subUri.toString()); await connectQueue();
    problem = await startProblemStub(randomUUID()); process.env.PROBLEM_SERVICE_URL = problem.url;
    submissions = require("../services/submission-service/src/app").listen(0, "127.0.0.1"); await once(submissions, "listening");
    const submissionUrl = `http://127.0.0.1:${submissions.address().port}`;
    webConfig = { ...getWebConfig({ AUTH_SERVICE_KEY: authKey, GATEWAY_SERVICE_KEY: gatewayKey }), authUrl: `http://127.0.0.1:${auth.port}`, submissionUrl };
    web = await startWebGateway({ config: webConfig, port: 0 });
    sockets = await startSocketService({ config: getSocketConfig({ SOCKET_SERVICE_KEY: socketKey, AUTH_SERVICE_KEY: authKey, AUTH_SERVICE_URL: webConfig.authUrl,
      REDIS_URL: process.env.TEST_REDIS_URL, SUBMISSION_QUEUE_PREFIX: prefix, SUBMISSION_SERVICE_URL: submissionUrl, SOCKET_REFRESH_INTERVAL_MS: "250" }), port: 0, logger: () => {} });
    webConfig.socketUrl = `http://127.0.0.1:${sockets.port}`;
  }
  const direct = (route, { token, body, method = body ? "POST" : "GET", key = authKey } = {}) => fetch(`http://127.0.0.1:${auth.port}` + route, {
    method, headers: { "x-service-key": key, ...(token ? { Authorization: "Bearer " + token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const browser = (route, { cookie, body, method = body ? "POST" : "GET", headers = {} } = {}) => fetch(`http://127.0.0.1:${web.port}/api/browser` + route, {
    method, headers: { Connection: "close", "x-codearena-client": "react", ...(cookie ? { cookie } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { direct, browser, get auth() { return auth; }, get web() { return web; }, sockets, authKey, gatewayKey,
    async restart() { const port = auth.port; await auth.close(); auth = await startAuthService({ config, port }); },
    async restartGateway() { const port = web.port; await web.close(); web = await startWebGateway({ config: webConfig, port }); },
    async close() {
      if (sockets) await sockets.close(); if (web) await web.close();
      if (submissions) { submissions.close(); submissions.closeAllConnections(); }
      if (problem) { problem.server.close(); problem.server.closeAllConnections(); }
      try {
        const keys = await auth.redis.keys(prefix + ":auth-rate:*"); assert.match(prefix, /^codearena-test-[0-9a-f-]{36}$/); if (keys.length) await auth.redis.del(...keys);
        assert.equal(auth.store.connection.name, authDb); await auth.store.connection.dropDatabase();
        if (withSubmissions) { assert.equal(mongoose.connection.name, subDb); await mongoose.connection.dropDatabase(); }
      } finally { await auth.close(); await mongoose.disconnect(); for (const [name, value] of Object.entries(old)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } }
    }
  };
}

test("Credentials validate types and bounds, normalize email and preserve exact passwords", () => {
  assert.deepEqual(parseCredentials({ email: " TEST@Example.com ", password }), { email: "test@example.com", password });
  for (const value of [null, {}, { email: 1, password }, { email: "bad", password }, { email: "a@b.c", password: "short" }, { email: "a@b.c", password: "x".repeat(129) }]) assert.equal(parseCredentials(value), undefined);
  assert.equal(parseCredentials({ email: "a@b.c", password, name: " " }, true), undefined);
  for (const change of [{ AUTH_SERVICE_KEY: "short" }, { AUTH_PORT: "0" }, { AUTH_MONGODB_URI: "https://example.com" }]) {
    assert.throws(() => getAuthConfig({ AUTH_SERVICE_KEY: "test-key-" + randomUUID(), ...change }));
  }
});

test("Users/sessions persist across Auth Service restart; hashes are salted and secret fields never leave auth responses", enabled, async () => {
  const f = await fixture();
  try {
    const first = await f.direct("/v1/register", { body: { email: "FIRST@example.com", name: "First", password, role: "admin" } });
    assert.equal(first.status, 201); const one = (await first.json()).data;
    const second = await f.direct("/v1/register", { body: { email: "second@example.com", name: "Second", password } }); assert.equal(second.status, 201);
    const users = await f.auth.store.User.find().select("+passwordHash +passwordSalt +passwordVersion");
    assert.notEqual(users[0].passwordHash, users[1].passwordHash); assert.notEqual(users[0].passwordSalt, users[1].passwordSalt);
    assert.ok(users.every((user) => user.passwordVersion === 1 && !JSON.stringify(user).includes(password)));
    assert.equal((await f.auth.store.User.findOne()).passwordHash, undefined);
    const stored = await f.auth.store.Session.findById(tokenDigest(one.token)); assert.ok(stored); assert.equal(stored.userId, one.user.id);
    assert.equal(JSON.stringify(stored).includes(one.token), false); assert.equal(JSON.stringify(one).includes("password"), false);
    await f.restart();
    const current = await f.direct("/v1/session", { token: one.token }); assert.equal(current.status, 200); assert.equal((await current.json()).data.user.id, one.user.id);
    const duplicate = await f.direct("/v1/register", { body: { email: " first@EXAMPLE.com ", name: "Duplicate", password } }); assert.equal(duplicate.status, 409);
    assert.equal((await f.direct("/v1/session", { token: one.token, key: "wrong" })).status, 401);
    const wrong = await f.direct("/v1/login", { body: { email: "first@example.com", password: "An incorrect password 88" } });
    const missing = await f.direct("/v1/login", { body: { email: "missing@example.com", password: "An incorrect password 88" } });
    assert.equal(wrong.status, 401); assert.deepEqual(await wrong.json(), await missing.json());
    const login = await f.direct("/v1/login", { token: one.token, body: { email: "first@example.com", password } }); const rotated = (await login.json()).data;
    assert.notEqual(rotated.token, one.token); assert.equal((await f.direct("/v1/session", { token: one.token })).status, 401);
    await f.auth.store.Session.updateOne({ _id: tokenDigest(rotated.token) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await f.direct("/v1/session", { token: rotated.token })).status, 401);
  } finally { await f.close(); }
});

test("Repeated invalid logins are rate-limited and login/logout revoke persistent sessions", enabled, async () => {
  const f = await fixture();
  try {
    const response = await f.direct("/v1/register", { body: { name: "Rate", email: "rate@example.com", password } }); const data = (await response.json()).data;
    for (let i = 0; i < 10; i++) assert.equal((await f.direct("/v1/login", { body: { email: "limited@example.com", password } })).status, 401);
    const limited = await f.direct("/v1/login", { body: { email: "limited@example.com", password } }); assert.equal(limited.status, 429); assert.equal(limited.headers.get("retry-after"), "900");
    assert.equal((await f.direct("/v1/logout", { token: data.token, method: "POST" })).status, 200);
    assert.equal((await f.direct("/v1/session", { token: data.token })).status, 401);
  } finally { await f.close(); }
});

test("Persistent owners isolate history/status/tickets, survive gateway restart, ignore forged IDs and revoke live access at logout", enabled, async () => {
  const f = await fixture(true); let client;
  try {
    const aliceResponse = await f.browser("/auth/register", { body: { name: "Alice", email: "alice@example.com", password } }); assert.equal(aliceResponse.status, 201);
    const cookie = aliceResponse.headers.get("set-cookie").split(";")[0], alice = (await aliceResponse.json()).data.user;
    assert.match(aliceResponse.headers.get("set-cookie"), /HttpOnly/); assert.match(aliceResponse.headers.get("set-cookie"), /SameSite=Strict/);
    const bobResponse = await f.browser("/auth/register", { body: { name: "Bob", email: "bob@example.com", password } }); const bobCookie = bobResponse.headers.get("set-cookie").split(";")[0], bob = (await bobResponse.json()).data.user;
    // Point the public problem stub at an explicit ID for this saved submission.
    const problemId = randomUUID(); const stub = await startProblemStub(problemId); const oldProblem = process.env.PROBLEM_SERVICE_URL; process.env.PROBLEM_SERVICE_URL = stub.url;
    let saved;
    try {
      const response = await f.browser("/submissions", { cookie, body: { problemId, language: "python", sourceCode: "print(5)\n", userId: bob.id, ownerId: bob.id }, headers: { "x-user-id": bob.id } });
      assert.equal(response.status, 201); saved = (await response.json()).data;
    } finally { process.env.PROBLEM_SERVICE_URL = oldProblem; stub.server.close(); stub.server.closeAllConnections(); }
    assert.equal((await Submission.findById(saved.id)).userId, alice.id);
    await Submission.updateOne({ _id: saved.id }, { $set: { userId: bob.id } });
    assert.equal((await Submission.findById(saved.id)).userId, alice.id);
    assert.equal((await f.browser(`/submissions/${saved.id}`, { cookie: bobCookie })).status, 404);
    assert.equal((await f.browser(`/submissions/${saved.id}/socket-ticket`, { cookie: bobCookie, method: "POST" })).status, 404);
    assert.equal((await f.browser(`/submissions/${saved.id}`)).status, 401);
    assert.equal((await f.browser(`/submissions/${saved.id}`, { cookie: "codearena_session=" + "x".repeat(43) })).status, 401);
    assert.equal((await (await f.browser("/submissions", { cookie: bobCookie })).json()).data.length, 0);
    await f.restartGateway();
    assert.equal((await f.browser(`/submissions/${saved.id}`, { cookie })).status, 200);
    assert.equal((await (await f.browser("/submissions", { cookie })).json()).data[0].id, saved.id);
    const issued = await f.browser(`/submissions/${saved.id}/socket-ticket`, { cookie, method: "POST" }); const ticket = (await issued.json()).data.ticket;
    client = io(`http://127.0.0.1:${f.sockets.port}`, { transports: ["websocket"], reconnection: false, auth: { ticket } });
    client.on("connect_error", () => {}); await waitFor(() => client.connected);
    const unused = (await (await f.browser(`/submissions/${saved.id}/socket-ticket`, { cookie, method: "POST" })).json()).data.ticket;
    assert.equal((await f.browser("/auth/logout", { cookie, method: "POST" })).status, 200);
    await waitFor(() => !client.connected);
    assert.equal((await f.browser(`/submissions/${saved.id}`, { cookie })).status, 401);
    const replay = io(`http://127.0.0.1:${f.sockets.port}`, { transports: ["websocket"], reconnection: false, auth: { ticket: unused } });
    try { await once(replay, "connect_error"); assert.equal(replay.connected, false); } finally { replay.disconnect(); }
    const relogin = await f.browser("/auth/login", { body: { email: "alice@example.com", password } }); const freshCookie = relogin.headers.get("set-cookie").split(";")[0];
    assert.equal((await f.browser(`/submissions/${saved.id}`, { cookie: freshCookie })).status, 200);
    const uri = f.auth.store.connection.getClient().s.url;
    await f.auth.store.connection.close();
    assert.equal((await f.browser(`/submissions/${saved.id}`, { cookie: freshCookie })).status, 503);
    await f.auth.store.connection.openUri(uri, { serverSelectionTimeoutMS: 2000 });
    assert.equal((await f.browser(`/submissions/${saved.id}`, { cookie: freshCookie })).status, 200);
    const legacy = await Submission.create({ problemId, language: "python", sourceCode: "legacy" });
    assert.equal((await f.browser(`/submissions/${legacy._id}`, { cookie: freshCookie })).status, 404);
  } finally { client?.disconnect(); await f.close(); }
});
