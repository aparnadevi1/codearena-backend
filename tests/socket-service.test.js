const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID, createHash } = require("node:crypto");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { createServer } = require("node:http");
const { fork, spawn } = require("node:child_process");
const path = require("node:path");
const mongoose = require("mongoose");
const Redis = require("ioredis");
const { Queue } = require("bullmq");
const { io } = require("socket.io-client");
const { getSocketConfig } = require("../services/socket-service/src/config/socket.config");
const { parseSnapshot, fetchSnapshot } = require("../services/socket-service/src/clients/submission.client");
const { startSocketService } = require("../services/socket-service/src/server");
const { startResultWorker } = require("../services/submission-service/src/workers/result.worker");
const { connectQueue, getQueueConnection } = require("../services/submission-service/src/queues/submission.queue");
const { issueSocketTicket } = require("../services/submission-service/src/services/socket-ticket.service");
const Submission = require("../services/submission-service/src/models/submission.model");
const { saveExecutionResult, findSubmissionById } = require("../services/submission-service/src/repositories/submission.repository");
const { statusChannel, ticketKey } = require("../shared/config/socket-events");
const { RESULT_QUEUE_NAME, RESULT_JOB_NAME } = require("../shared/config/submission-queue");
const { prefix } = require("./fixtures/queue-test-env").configureQueueTests();
const enabled = { skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL, timeout: 45000 };
const key = "socket-test-key-" + randomUUID();

async function waitFor(check, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await check(); if (value) return value; await delay(20); }
  throw new Error("Socket test condition timed out");
}
function terminalResult() {
  return { verdict: "ACCEPTED", passed: 2, total: 2, cases: [
    { index: 1, verdict: "ACCEPTED", timeMs: 12, hidden: false, stdout: "5\n", stderr: "" },
    { index: 2, verdict: "ACCEPTED", timeMs: 10, hidden: true, stdout: "HIDDEN_PRIVATE", stderr: "HIDDEN_ERROR" }
  ] };
}
function socketClient(port, ticket, origin) {
  const client = io(`http://127.0.0.1:${port}`, { transports: ["websocket"], reconnection: false, forceNew: true, autoConnect: false,
    timeout: 2000, auth: { ticket }, ...(origin ? { extraHeaders: { Origin: origin } } : {}) });
  client.updates = []; client.statusErrors = []; client.connectionErrors = [];
  client.on("submission:status", (value) => client.updates.push(value));
  client.on("submission:error", (value) => client.statusErrors.push(value));
  client.on("connect_error", (value) => client.connectionErrors.push(value.message));
  client.connect();
  return client;
}
async function fixture(options = {}) {
  const name = "codearena_socket_" + randomUUID().replaceAll("-", "");
  const uri = new URL(process.env.TEST_MONGODB_URI); uri.pathname = "/" + name;
  const oldAdmin = process.env.ADMIN_API_KEY, oldKey = process.env.SOCKET_SERVICE_KEY;
  process.env.ADMIN_API_KEY = "test-admin-" + randomUUID(); process.env.SOCKET_SERVICE_KEY = key;
  await mongoose.connect(uri.toString(), { serverSelectionTimeoutMS: 2000 });
  await connectQueue();
  const app = require("../services/submission-service/src/app");
  const http = app.listen(0, "127.0.0.1"); await once(http, "listening");
  const base = `http://127.0.0.1:${http.address().port}`;
  const config = getSocketConfig({ REDIS_URL: process.env.TEST_REDIS_URL, SUBMISSION_QUEUE_PREFIX: prefix, SOCKET_SERVICE_KEY: key,
    SUBMISSION_SERVICE_URL: base, SOCKET_REFRESH_INTERVAL_MS: "250", SUBMISSION_SERVICE_TIMEOUT_MS: "300" });
  let socket;
  const clients = [];
  try { socket = await startSocketService({ config, port: 0, logger: () => {}, ...options }); }
  catch (error) { http.close(); http.closeAllConnections(); await mongoose.disconnect(); throw error; }
  async function create() { return Submission.create({ problemId: randomUUID(), language: "python", sourceCode: "SOURCE_PRIVATE", status: "QUEUED" }); }
  return { socket, config, base, create,
    client(ticket, origin) { const value = socketClient(socket.port, ticket, origin); clients.push(value); return value; },
    async close() {
      for (const client of clients) client.disconnect();
      await socket.close();
      http.close(); http.closeAllConnections();
      try { assert.equal(mongoose.connection.name, name); await mongoose.connection.dropDatabase(); }
      finally {
        await mongoose.disconnect();
        if (oldAdmin === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = oldAdmin;
        if (oldKey === undefined) delete process.env.SOCKET_SERVICE_KEY; else process.env.SOCKET_SERVICE_KEY = oldKey;
      }
    }
  };
}

test("Socket configuration validates origins, ports, key length and bounded refresh/timeouts", () => {
  const config = getSocketConfig({ SOCKET_SERVICE_KEY: key });
  assert.equal(config.port, 4104); assert.equal(config.refreshIntervalMs, 5000);
  for (const changed of [{ SOCKET_PORT: "0" }, { SOCKET_PORT: "abc" }, { SOCKET_SERVICE_KEY: "short" }, { SOCKET_ALLOWED_ORIGINS: "*" },
    { SOCKET_ALLOWED_ORIGINS: "http://localhost:5173/path" }, { SUBMISSION_SERVICE_URL: "https://user:pass@example.com" },
    { SOCKET_REFRESH_INTERVAL_MS: "1" }, { SUBMISSION_SERVICE_TIMEOUT_MS: "0" }]) {
    assert.throws(() => getSocketConfig({ SOCKET_SERVICE_KEY: key, ...changed }));
  }
  assert.throws(() => getSocketConfig({}));
});

test("Snapshot validation drops source/expected fields and enforces terminal results", () => {
  const id = randomUUID(), now = new Date().toISOString();
  const data = { id, problemId: randomUUID(), language: "python", status: "ACCEPTED", createdAt: now, updatedAt: now, completedAt: now,
    result: terminalResult(), sourceCode: "SOURCE_PRIVATE", testCases: [{ expectedOutput: "EXPECTED_PRIVATE" }] };
  const safe = parseSnapshot(data, id); assert.ok(safe); assert.equal(JSON.stringify(safe).includes("PRIVATE"), false);
  for (const changed of [{ status: "unknown" }, { updatedAt: "bad" }, { result: null }, { completedAt: "bad" }, { id: randomUUID() }]) {
    assert.equal(parseSnapshot({ ...data, ...changed }, id), undefined);
  }
});

test("Socket snapshot client keeps service credentials server-side and bounds unfinished response bodies", { timeout: 5000 }, async () => {
  const id = randomUUID(); let requests = 0;
  const upstream = createServer((req, res) => {
    requests++; assert.equal(req.headers["x-service-key"], key); assert.equal(req.headers["x-admin-key"], undefined);
    assert.equal(req.url, `/internal/v1/submissions/${id}/status`);
    res.writeHead(200, { "content-type": "application/json" }); res.write('{"success":');
  });
  upstream.listen(0, "127.0.0.1"); await once(upstream, "listening");
  try {
    await assert.rejects(fetchSnapshot(id, { submissionUrl: `http://127.0.0.1:${upstream.address().port}`, serviceKey: key, timeoutMs: 100 }, new AbortController().signal),
      /Submission status temporarily unavailable/);
    assert.equal(requests, 1);
  } finally { upstream.close(); upstream.closeAllConnections(); }
});

test("Ticket/internal APIs require the correct key; tickets are scoped, expiring and single-use across simultaneous socket handshakes", enabled, async () => {
  const f = await fixture();
  try {
    const data = await f.create(); const endpoint = `/api/v1/submissions/${data._id}/socket-ticket`;
    assert.equal((await fetch(f.base + endpoint, { method: "POST" })).status, 401);
    assert.equal((await fetch(f.base + `/internal/v1/submissions/${data._id}/status`)).status, 401);
    const internal = await fetch(f.base + `/internal/v1/submissions/${data._id}/status`, { headers: { "x-service-key": key } });
    assert.equal(internal.status, 200); assert.equal(internal.headers.get("cache-control"), "no-store");
    assert.equal(JSON.stringify(await internal.json()).includes("SOURCE_PRIVATE"), false);
    const response = await fetch(f.base + endpoint, { method: "POST", headers: { "x-admin-key": process.env.ADMIN_API_KEY } });
    assert.equal(response.status, 201); assert.equal(response.headers.get("cache-control"), "no-store");
    const ticket = (await response.json()).data; assert.equal(ticket.expiresInSeconds, 60);
    const first = f.client(ticket.ticket), second = f.client(ticket.ticket);
    await waitFor(() => [first, second].filter((c) => c.connected).length === 1 && [first, second].some((c) => c.connectionErrors.length));
    assert.equal([first, second].filter((c) => c.connected).length, 1);
    const connected = first.connected ? first : second; await waitFor(() => connected.updates.length);
    assert.equal(connected.updates[0].id, data._id);
    const expired = await issueSocketTicket(data._id);
    const digest = createHash("sha256").update(expired.ticket).digest("hex");
    assert.ok(await getQueueConnection().ttl(ticketKey(prefix, digest)) > 0);
    await getQueueConnection().pexpire(ticketKey(prefix, digest), 1); await delay(20);
    const expiredClient = f.client(expired.ticket); await waitFor(() => expiredClient.connectionErrors.length);
    const invalid = f.client("not-a-ticket"); await waitFor(() => invalid.connectionErrors.length);
    assert.equal(expiredClient.updates.length, 0); assert.equal(invalid.updates.length, 0);
    const missing = await fetch(f.base + `/api/v1/submissions/${randomUUID()}/socket-ticket`, { method: "POST", headers: { "x-admin-key": process.env.ADMIN_API_KEY } });
    assert.equal(missing.status, 404);
  } finally { await f.close(); }
});

test("Live result notifications follow MongoDB commit, isolate submission rooms and omit private material", enabled, async () => {
  const f = await fixture();
  const connection = new Redis(process.env.TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue(RESULT_QUEUE_NAME, { connection, prefix }); queue.on("error", () => {});
  let worker;
  try {
    const first = await f.create(), other = await f.create();
    const a = f.client((await issueSocketTicket(first._id)).ticket), b = f.client((await issueSocketTicket(other._id)).ticket);
    await waitFor(() => a.updates.length && b.updates.length);
    a.emit("subscribe", other._id); a.emit("join", "submission:" + other._id);
    worker = await startResultWorker({ logger: () => {} });
    await queue.add(RESULT_JOB_NAME, { submissionId: first._id, problemId: first.problemId, language: first.language, result: terminalResult() }, { jobId: first._id, attempts: 3 });
    await waitFor(() => a.updates.some((value) => value.status === "ACCEPTED"));
    const saved = await findSubmissionById(first._id);
    assert.equal(saved.status, "ACCEPTED"); assert.deepEqual(a.updates.at(-1), saved);
    assert.equal(JSON.stringify(a.updates).includes("PRIVATE"), false);
    await delay(350); assert.ok(b.updates.every((value) => value.id === other._id && value.status === "QUEUED"));
    assert.ok(a.updates.every((value) => value.id === first._id));
    const count = a.updates.length;
    await getQueueConnection().publish(statusChannel(prefix), JSON.stringify({ submissionId: first._id }));
    await delay(350); assert.equal(a.updates.length, count);
  } finally { if (worker) await worker.close(); await queue.close(); connection.disconnect(); await f.close(); }
});

test("Refresh recovers missed Pub/Sub updates and new tickets recover current status after reconnect", enabled, async () => {
  const f = await fixture();
  try {
    const data = await f.create(); const ticket = await issueSocketTicket(data._id);
    const client = f.client(ticket.ticket); await waitFor(() => client.updates.length);
    // No Pub/Sub publish here: reconciliation must independently discover the saved result.
    await saveExecutionResult({ submissionId: data._id, problemId: data.problemId, language: data.language, result: terminalResult() });
    await waitFor(() => client.updates.at(-1)?.status === "ACCEPTED");
    client.disconnect();
    const reused = f.client(ticket.ticket); await waitFor(() => reused.connectionErrors.length); assert.equal(reused.updates.length, 0);
    const fresh = f.client((await issueSocketTicket(data._id)).ticket);
    await waitFor(() => fresh.updates.length); assert.equal(fresh.updates[0].status, "ACCEPTED");
    assert.equal((await fetch(`http://127.0.0.1:${f.socket.port}/health`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${f.socket.port}/ready`)).status, 200);
  } finally { await f.close(); }
});

test("Socket connections reject disallowed browser origins and expire without exposing tickets or service keys", enabled, async () => {
  const f = await fixture({ connectionLifetimeMs: 600 });
  try {
    const data = await f.create(); const ticket = await issueSocketTicket(data._id);
    const denied = f.client(ticket.ticket, "https://untrusted.example"); await waitFor(() => denied.connectionErrors.length);
    assert.equal(denied.updates.length, 0);
    // Rejection happens before ticket consumption; its intended origin may still use it.
    const allowed = f.client(ticket.ticket, "http://localhost:5173"); await waitFor(() => allowed.updates.length);
    await waitFor(() => !allowed.connected);
    assert.equal(JSON.stringify(allowed.updates).includes(ticket.ticket), false); assert.equal(JSON.stringify(allowed.updates).includes(key), false);
    const firstClose = f.socket.close(); assert.equal(f.socket.close(), firstClose); await firstClose;
  } finally { await f.close(); }
});

test("Status dependency failures emit a safe error and refresh resumes after service-key recovery", enabled, async () => {
  const f = await fixture();
  try {
    const data = await f.create();
    process.env.SOCKET_SERVICE_KEY = "different-test-key-" + randomUUID();
    const client = f.client((await issueSocketTicket(data._id)).ticket);
    await waitFor(() => client.statusErrors.length);
    assert.equal(client.updates.length, 0);
    assert.deepEqual(client.statusErrors[0], { message: "Submission status temporarily unavailable" });
    process.env.SOCKET_SERVICE_KEY = key;
    await waitFor(() => client.updates.length); assert.equal(client.updates[0].status, "QUEUED");
  } finally { await f.close(); }
});

test("Independent Socket Service instances both receive a status hint for their own connected clients", enabled, async () => {
  const f = await fixture(); let second, client;
  try {
    second = await startSocketService({ config: f.config, port: 0, logger: () => {} });
    const data = await f.create();
    const first = f.client((await issueSocketTicket(data._id)).ticket);
    client = socketClient(second.port, (await issueSocketTicket(data._id)).ticket);
    await waitFor(() => first.updates.length && client.updates.length);
    await saveExecutionResult({ submissionId: data._id, problemId: data.problemId, language: data.language, result: terminalResult() });
    await getQueueConnection().publish(statusChannel(prefix), JSON.stringify({ submissionId: data._id }));
    await waitFor(() => first.updates.at(-1)?.status === "ACCEPTED" && client.updates.at(-1)?.status === "ACCEPTED");
    assert.deepEqual(first.updates.at(-1), client.updates.at(-1));
  } finally { client?.disconnect(); if (second) await second.close(); await f.close(); }
});

test("Socket Service startup rejects an occupied port and unavailable Redis without leaving owned resources running", enabled, async () => {
  const occupied = createServer(); occupied.listen(0, "127.0.0.1"); await once(occupied, "listening");
  const config = getSocketConfig({ SOCKET_SERVICE_KEY: key, REDIS_URL: process.env.TEST_REDIS_URL, SUBMISSION_QUEUE_PREFIX: prefix });
  try { await assert.rejects(startSocketService({ config, port: occupied.address().port, logger: () => {} }), /Socket Service startup failed/); }
  finally { occupied.close(); occupied.closeAllConnections(); }
  await assert.rejects(startSocketService({ config: { ...config, redisUrl: "redis://127.0.0.1:1/2" }, port: 0, logger: () => {} }), /Socket Service startup failed/);
});

test("Socket CLI handles duplicate shutdown signals and closes connected clients", enabled, async () => {
  const f = await fixture(); let child, exited, client;
  try {
    child = fork(path.join(__dirname, "fixtures/socket-service-child.js"), [], {
      env: { ...process.env, SOCKET_SERVICE_KEY: key, REDIS_URL: process.env.TEST_REDIS_URL, SUBMISSION_SERVICE_URL: f.base },
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    exited = once(child, "exit");
    const ready = await Promise.race([once(child, "message"), exited.then(() => { throw Error("Socket child failed startup"); })]);
    const data = await f.create(); client = socketClient(ready[0].port, (await issueSocketTicket(data._id)).ticket);
    await waitFor(() => client.updates.length);
    child.send("SIGTERM"); child.send("SIGINT");
    const [code] = await exited; assert.equal(code, 0); await waitFor(() => !client.connected);
  } finally {
    client?.disconnect();
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await exited; }
    await f.close();
  }
});

test("Trusted local watcher prints live snapshots without printing tickets or backend keys", enabled, async () => {
  const f = await fixture(); let child, exited;
  try {
    const data = await f.create();
    child = spawn(process.execPath, [path.join(__dirname, "../scripts/watch-submission.js"), data._id], {
      env: { ...process.env, SOCKET_PORT: String(f.socket.port), SUBMISSION_SERVICE_URL: f.base }, stdio: ["ignore", "pipe", "pipe"]
    });
    exited = once(child, "exit"); let output = "";
    child.stdout.on("data", (text) => { output += text; }); child.stderr.on("data", (text) => { output += text; });
    await waitFor(() => output.includes('"status":"QUEUED"'));
    await saveExecutionResult({ submissionId: data._id, problemId: data.problemId, language: data.language, result: terminalResult() });
    await getQueueConnection().publish(statusChannel(prefix), JSON.stringify({ submissionId: data._id }));
    await waitFor(() => output.includes('"status":"ACCEPTED"'));
    assert.equal(output.includes(process.env.ADMIN_API_KEY), false); assert.equal(output.includes(key), false);
    assert.equal(output.includes("PRIVATE"), false); assert.equal(output.includes('"ticket"'), false);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await exited; }
    await f.close();
  }
});
