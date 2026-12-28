const assert = require("node:assert/strict");
const { test } = require("node:test");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const path = require("node:path");
const mongoose = require("mongoose");
const Submission = require("../services/submission-service/src/models/submission.model");
const { getQueueConfig } = require("../services/submission-service/src/config/queue.config");
const { connectQueue, closeQueue, isQueueReady } = require("../services/submission-service/src/queues/submission.queue");
const { startProblemStub } = require("./fixtures/problem-http-server");
require("./fixtures/queue-test-env").configureQueueTests();

test("queue configuration validates Redis schemes, databases, ports and isolated prefixes", () => {
  assert.deepEqual(getQueueConfig({}), { redisUrl: "redis://127.0.0.1:6380/2", prefix: "codearena-learning" });
  assert.equal(getQueueConfig({ REDIS_URL: "rediss://localhost:6379/15", SUBMISSION_QUEUE_PREFIX: "custom-prefix" }).prefix, "custom-prefix");
  for (const url of ["invalid", "http://localhost", "redis://localhost:0/2", "redis://localhost/16", "redis://localhost/-1", "redis://localhost/01", "redis://localhost/2?x=1", "redis://localhost/2#fragment"]) {
    assert.throws(() => getQueueConfig({ REDIS_URL: url }), /REDIS_URL/);
  }
  for (const prefix of ["has:colon", "has space", "a".repeat(81)]) {
    assert.throws(() => getQueueConfig({ SUBMISSION_QUEUE_PREFIX: prefix }), /SUBMISSION_QUEUE_PREFIX/);
  }
});

test("MongoDB/Redis queue integration: payload, safe retries, partial failures, readiness and data preservation", {
  skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL
}, async () => {
  const dbName = "codearena_queue_check_" + randomUUID().replaceAll("-", "");
  const oldAdmin = process.env.ADMIN_API_KEY;
  const oldUrl = process.env.PROBLEM_SERVICE_URL;
  const key = randomUUID();
  process.env.ADMIN_API_KEY = key;
  const input = { problemId: randomUUID(), language: "python", sourceCode: "  # queue source\r\nprint(5)\n\t\n" };
  const upstream = await startProblemStub(input.problemId);
  process.env.PROBLEM_SERVICE_URL = upstream.url;
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    let queue = await connectQueue();
    const app = require("../services/submission-service/src/app");
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (url, method = "GET", body, headers = { "x-admin-key": key }) => fetch(base + url, {
      method, headers: { "Content-Type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const submit = () => request("/api/v1/submissions", "POST", { ...input, status: "ACCEPTED", extra: "ignored" });
    const retry = (id, body = {}) => request(`/api/v1/submissions/${id}/queue`, "POST", body);
    const response = await submit();
    assert.equal(response.status, 201);
    const saved = (await response.json()).data;
    assert.equal(saved.status, "QUEUED");
    const job = await queue.getJob(saved.id);
    assert.equal(job.id, saved.id);
    assert.equal(job.name, "evaluate-submission");
    assert.equal(await job.getState(), "waiting");
    assert.deepEqual(job.data, { submissionId: saved.id, ...input });
    assert.equal(job.opts.attempts, 3);
    assert.equal((await Submission.findById(saved.id)).status, "QUEUED");
    assert.equal(await queue.getWaitingCount(), 1);
    const beforeRetry = await Submission.collection.findOne({ _id: saved.id });
    assert.equal((await retry(saved.id, { sourceCode: "tamper", language: "java" })).status, 200);
    assert.deepEqual(await Submission.collection.findOne({ _id: saved.id }), beforeRetry);
    assert.equal(await queue.getWaitingCount(), 1);
    assert.deepEqual((await queue.getJob(saved.id)).data, job.data);
    assert.equal((await request(`/api/v1/submissions/${saved.id}/queue`, "POST", {}, {})).status, 401);
    assert.equal((await retry("bad-id")).status, 400);
    assert.equal((await retry(randomUUID())).status, 404);

    // A known Redis outage rejects new creations before inserting, but reads still work.
    const beforeOffline = await Submission.countDocuments();
    await closeQueue();
    assert.equal(isQueueReady(), false);
    assert.equal((await request("/ready")).status, 503);
    assert.equal((await request("/health")).status, 200);
    assert.equal((await request(`/api/v1/submissions/${saved.id}`)).status, 200);
    assert.equal((await retry(saved.id)).status, 200);
    const unavailable = await submit();
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).data, null);
    assert.equal(await Submission.countDocuments(), beforeOffline);
    queue = await connectQueue();

    // Inject connection loss immediately after a real MongoDB insert.
    const originalInsert = Submission.collection.insertOne;
    Submission.collection.insertOne = async function (...args) {
      const result = await originalInsert.apply(this, args);
      await closeQueue();
      return result;
    };
    let pending;
    try {
      const interrupted = await submit();
      assert.equal(interrupted.status, 503);
      const body = await interrupted.json();
      pending = body.data;
      assert.equal(pending.status, "PENDING");
      assert.ok(!Object.hasOwn(pending, "sourceCode"));
      assert.equal((await Submission.findById(pending.id)).status, "PENDING");
    } finally {
      Submission.collection.insertOne = originalInsert;
    }
    queue = await connectQueue();
    assert.equal(await queue.getJob(pending.id), undefined);
    upstream.state.allowedLanguages = ["java"];
    assert.equal((await retry(pending.id)).status, 400);
    upstream.state.allowedLanguages = ["python", "cpp", "java"];
    upstream.state.exists = false;
    assert.equal((await retry(pending.id)).status, 404);
    upstream.state.exists = true;
    assert.equal((await Submission.findById(pending.id)).status, "PENDING");
    const recovered = await Promise.all([
      retry(pending.id, { sourceCode: "tamper", language: "java" }), retry(pending.id)
    ]);
    for (const item of recovered) {
      assert.equal(item.status, 200);
      assert.equal((await item.json()).data.status, "QUEUED");
    }
    assert.equal(await queue.getWaitingCount(), 2);
    assert.deepEqual((await queue.getJob(pending.id)).data, { submissionId: pending.id, ...input });

    // Redis accepts the job, but MongoDB rejects the QUEUED status update.
    await mongoose.connection.db.command({ collMod: Submission.collection.name, validator: { status: "PENDING" } });
    let unconfirmed;
    try {
      const result = await submit();
      assert.equal(result.status, 503);
      unconfirmed = (await result.json()).data;
      assert.equal(unconfirmed.status, "PENDING");
      assert.ok(await queue.getJob(unconfirmed.id));
      assert.equal((await Submission.findById(unconfirmed.id)).status, "PENDING");
    } finally {
      await mongoose.connection.db.command({ collMod: Submission.collection.name, validator: {} });
    }
    assert.equal(await queue.getWaitingCount(), 3);
    assert.equal((await retry(unconfirmed.id)).status, 200);
    assert.equal(await queue.getWaitingCount(), 3);
    assert.equal((await Submission.findById(unconfirmed.id)).status, "QUEUED");
    assert.equal((await request("/ready")).status, 200);
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    upstream.server.close(); upstream.server.closeAllConnections();
    try {
      if (mongoose.connection.readyState === 1) {
        assert.equal(mongoose.connection.name, dbName);
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      if (oldAdmin === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = oldAdmin;
      if (oldUrl === undefined) delete process.env.PROBLEM_SERVICE_URL; else process.env.PROBLEM_SERVICE_URL = oldUrl;
    }
  }
});

test("submission startup closes MongoDB and exits 1 when Redis cannot connect", {
  skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL
}, async () => {
  const dbName = "codearena_queue_startup_" + randomUUID().replaceAll("-", "");
  const uri = new URL(process.env.TEST_MONGODB_URI);
  uri.pathname = "/" + dbName;
  const child = spawn(process.execPath, [path.join(__dirname, "../services/submission-service/src/server.js")], {
    cwd: path.join(__dirname, ".."), env: { ...process.env, SUBMISSION_MONGODB_URI: uri.toString(), REDIS_URL: "redis://127.0.0.1:1/2", SUBMISSION_PORT: "49202" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  let timer;
  try {
    const [code] = await Promise.race([once(child, "exit"), new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Redis startup failure did not exit")), 30000);
    })]);
    assert.equal(code, 1, output);
    assert.match(output, /Submission queue Redis connection failed/);
    assert.ok(!output.includes("running on port"));
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) child.kill();
    try {
      await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    } finally { await mongoose.disconnect(); }
  }
});
