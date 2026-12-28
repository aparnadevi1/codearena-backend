const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { fork, spawn } = require("node:child_process");
const path = require("node:path");
const mongoose = require("mongoose");
const { startProblemStub } = require("./fixtures/problem-http-server");
require("./fixtures/queue-test-env").configureQueueTests();
const { connectQueue } = require("../services/submission-service/src/queues/submission.queue");
const Submission = require("../services/submission-service/src/models/submission.model");
const { parseSubmissionInput, isValidUuid, isValidSourceCode } = require("../services/submission-service/src/validators/submission.validator");

const input = { problemId: "11111111-1111-4111-8111-111111111111", language: "python", sourceCode: "  # private source\nprint(2 + 3)\n\t\n" };
const root = path.join(__dirname, "..");

test("submission validation preserves exact source and copies only accepted fields", () => {
  assert.deepEqual(parseSubmissionInput({ ...input, status: "ACCEPTED", userId: "forged", _id: randomUUID() }), input);
  for (const language of ["python", "cpp", "java"]) assert.equal(parseSubmissionInput({ ...input, language }).language, language);
  assert.equal(isValidSourceCode("a".repeat(50000)), true);
  assert.equal(isValidSourceCode("a".repeat(50001)), false);
  assert.equal(isValidUuid(randomUUID()), true);
  for (const body of [null, undefined, [], "text", 42, {}, { ...input, problemId: "missing" },
    { ...input, problemId: input.problemId + "\n" }, { ...input, problemId: 42 },
    { ...input, problemId: { $ne: null } }, { ...input, language: "Python" }, { ...input, language: "javascript" },
    { ...input, language: ["python"] }, { ...input, sourceCode: " \n\t" },
    { ...input, sourceCode: null }, { ...input, sourceCode: 42 }, { ...input, sourceCode: [] },
    { ...input, sourceCode: "a".repeat(50001) }]) assert.equal(parseSubmissionInput(body), undefined);
});

test("submission schema generates independent IDs and validates types, status and source", async () => {
  const first = new Submission(input);
  const second = new Submission(input);
  await first.validate();
  assert.ok(isValidUuid(first._id));
  assert.notEqual(first._id, second._id);
  assert.equal(first.status, "PENDING");
  assert.equal(first.sourceCode, input.sourceCode);
  assert.equal(Submission.schema.path("sourceCode").options.select, false);
  assert.equal(Submission.schema.options.bufferCommands, false);
  await new Submission({ ...input, sourceCode: "a".repeat(50000) }).validate();
  for (const changes of [{ problemId: "bad" }, { problemId: 1 }, { language: 1 }, { language: "ruby" },
    { sourceCode: 1 }, { sourceCode: " \n" }, { sourceCode: "a".repeat(50001) }, { status: "ACCEPTED" }]) {
    await assert.rejects(new Submission({ ...input, ...changes }).validate());
  }
});

test("submission routes fail closed without an admin key or connected database", async () => {
  const previous = process.env.ADMIN_API_KEY;
  const app = require("../services/submission-service/src/app");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    delete process.env.ADMIN_API_KEY;
    assert.equal((await fetch(base + "/api/v1/submissions/" + randomUUID())).status, 503);
    process.env.ADMIN_API_KEY = randomUUID();
    assert.equal((await fetch(base + "/api/v1/submissions/" + randomUUID())).status, 401);
    const response = await fetch(base + "/api/v1/submissions", {
      method: "POST", headers: { "Content-Type": "application/json", "x-admin-key": process.env.ADMIN_API_KEY }, body: JSON.stringify(input)
    });
    assert.equal(response.status, 503);
    assert.equal((await fetch(base + "/ready")).status, 503);
    assert.equal((await fetch(base + "/health")).status, 200);
  } finally {
    server.close(); server.closeAllConnections();
    if (previous === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = previous;
  }
});

test("MongoDB submissions: creation, validation non-mutation, protected metadata and reconnect persistence", {
  skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL
}, async () => {
  const dbName = "codearena_submission_check_" + randomUUID().replaceAll("-", "");
  const oldProblemUrl = process.env.PROBLEM_SERVICE_URL;
  const upstream = await startProblemStub(input.problemId);
  process.env.PROBLEM_SERVICE_URL = upstream.url;
  const previous = process.env.ADMIN_API_KEY;
  process.env.ADMIN_API_KEY = randomUUID();
  const admin = { "x-admin-key": process.env.ADMIN_API_KEY };
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    await connectQueue();
    const app = require("../services/submission-service/src/app");
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (url, method = "GET", body, headers = admin) => fetch(base + url, {
      method, headers: { "Content-Type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    assert.equal((await request("/ready")).status, 200);
    const created = [];
    for (const language of ["python", "cpp", "java"]) {
      const response = await request("/api/v1/submissions", "POST", { ...input, language,
        _id: "forged-id", status: "ACCEPTED", userId: "forged", createdAt: "2000-01-01" });
      assert.equal(response.status, 201);
      const body = await response.json();
      assert.equal(body.success, true);
      const data = body.data;
      created.push(data);
      assert.ok(isValidUuid(data.id));
      assert.equal(data.status, "QUEUED");
      assert.equal(data.language, language);
      assert.equal(data.problemId, input.problemId);
      assert.ok(Number.isFinite(Date.parse(data.createdAt)));
      assert.ok(Date.parse(data.createdAt) <= Date.parse(data.updatedAt));
      assert.ok(!Object.hasOwn(data, "sourceCode"));
      assert.ok(!Object.hasOwn(data, "userId"));
      const stored = await Submission.findById(data.id).select("+sourceCode");
      assert.equal(stored.sourceCode, input.sourceCode);
      assert.equal((await Submission.findById(data.id)).sourceCode, undefined);
      const fetched = await request(`/api/v1/submissions/${data.id}?select=+sourceCode`);
      assert.equal(fetched.status, 200);
      assert.equal(fetched.headers.get("cache-control"), "no-store");
      assert.deepEqual((await fetched.json()).data, data);
    }
    assert.equal(new Set(created.map((item) => item.id)).size, 3);
    const boundary = await request("/api/v1/submissions", "POST", { ...input, sourceCode: "a".repeat(50000) });
    assert.equal(boundary.status, 201);
    const snapshot = () => Submission.collection.find({}).sort({ _id: 1 }).toArray();
    const before = await snapshot();
    const lookupsBeforeInvalidRequests = upstream.requests.length;
    for (const body of [{}, [], null, { ...input, problemId: "bad" }, { ...input, problemId: null },
      { ...input, language: "Python" }, { ...input, language: null }, { ...input, sourceCode: 42 },
      { ...input, sourceCode: " \n" }, { ...input, sourceCode: "a".repeat(50001) }]) {
      assert.equal((await request("/api/v1/submissions", "POST", body)).status, 400);
      assert.deepEqual(await snapshot(), before);
    }
    for (const headers of [{}, { "x-admin-key": "wrong" }, { "x-service-key": randomUUID() }]) {
      assert.equal((await request("/api/v1/submissions", "POST", input, headers)).status, 401);
      assert.equal((await request("/api/v1/submissions/" + created[0].id, "GET", undefined, headers)).status, 401);
    }
    assert.deepEqual(await snapshot(), before);
    assert.equal(upstream.requests.length, lookupsBeforeInvalidRequests);
    assert.equal((await request("/api/v1/submissions/" + randomUUID())).status, 404);
    assert.equal((await request("/api/v1/submissions/bad-id")).status, 400);
    const malformed = await fetch(base + "/api/v1/submissions", { method: "POST", headers: { ...admin, "Content-Type": "application/json" }, body: "{" });
    assert.equal(malformed.status, 400);
    const oversized = await request("/api/v1/submissions", "POST", { ...input, sourceCode: "a".repeat(2 * 1024 * 1024) });
    assert.equal(oversized.status, 413);
    assert.deepEqual(await snapshot(), before);
    const { insertSubmission } = require("../services/submission-service/src/repositories/submission.repository");
    await assert.rejects(insertSubmission({ ...input, language: "ruby" }));
    assert.deepEqual(await snapshot(), before);
    // Force a real database write rejection to exercise the generic HTTP error handler.
    await mongoose.connection.db.command({ collMod: Submission.collection.name, validator: { status: "BLOCKED" } });
    const originalLog = console.error;
    const logged = [];
    console.error = (error) => { logged.push(error); };
    try {
      const failure = await request("/api/v1/submissions", "POST", input);
      assert.equal(failure.status, 500);
      assert.deepEqual(await failure.json(), { success: false, message: "Internal server error", data: null });
      assert.equal(logged.length, 1);
    } finally {
      console.error = originalLog;
      await mongoose.connection.db.command({ collMod: Submission.collection.name, validator: {} });
    }
    assert.deepEqual(await snapshot(), before);
    await mongoose.disconnect();
    assert.equal((await request("/ready")).status, 503);
    assert.equal((await request("/health")).status, 200);
    assert.equal((await request("/api/v1/submissions", "POST", input)).status, 503);
    assert.equal((await request("/api/v1/submissions/" + created[0].id)).status, 503);
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual((await (await request("/api/v1/submissions/" + created[0].id)).json()).data, created[0]);
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    upstream.server.close(); upstream.server.closeAllConnections();
    if (oldProblemUrl === undefined) delete process.env.PROBLEM_SERVICE_URL; else process.env.PROBLEM_SERVICE_URL = oldProblemUrl;
    if (mongoose.connection.readyState === 1) {
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
    if (previous === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = previous;
  }
});

function deadline(promise, ms = 30000) {
  let timer;
  return Promise.race([promise, new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Child process timed out")), ms);
  })]).finally(() => clearTimeout(timer));
}

async function startChild(uri, key) {
  const child = fork(path.join(__dirname, "fixtures/submission-server-child.js"), [], {
    cwd: root, env: { ...process.env, SUBMISSION_MONGODB_URI: uri, ADMIN_API_KEY: key },
    stdio: ["ignore", "pipe", "pipe", "ipc"]
  });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  const exit = once(child, "exit");
  try {
    const ready = await deadline(new Promise((resolve, reject) => {
      child.on("message", (message) => { if (message.type === "ready") resolve(message); });
      child.once("exit", () => reject(new Error("Child startup failed: " + output)));
      child.once("error", reject);
    }));
    return { child, exit, port: ready.port, output: () => output };
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function stopChild(runtime) {
  if (runtime.child.exitCode === null && runtime.child.signalCode === null) {
    runtime.child.send("SIGTERM");
    try {
      const [code] = await deadline(runtime.exit);
      assert.equal(code, 0, runtime.output());
    } finally {
      if (runtime.child.exitCode === null && runtime.child.signalCode === null) runtime.child.kill();
    }
  }
}

test("MongoDB submission survives a complete HTTP process restart", { skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL }, async () => {
  const oldProblemUrl = process.env.PROBLEM_SERVICE_URL;
  const upstream = await startProblemStub(input.problemId);
  process.env.PROBLEM_SERVICE_URL = upstream.url;
  const dbName = "codearena_sub_restart_" + randomUUID().replaceAll("-", "");
  const uri = new URL(process.env.TEST_MONGODB_URI);
  uri.pathname = "/" + dbName;
  const key = randomUUID();
  let runtime;
  try {
    runtime = await startChild(uri.toString(), key);
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/v1/submissions`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-admin-key": key }, body: JSON.stringify(input)
    });
    assert.equal(response.status, 201);
    const saved = (await response.json()).data;
    await stopChild(runtime);
    const queue = await connectQueue();
    const queuedJob = await queue.getJob(saved.id);
    assert.equal(await queuedJob.getState(), "waiting");
    assert.deepEqual(queuedJob.data, { submissionId: saved.id, ...input });
    const jobsBeforeRestart = await queue.getWaitingCount();
    runtime = await startChild(uri.toString(), key);
    const fetched = await fetch(`http://127.0.0.1:${runtime.port}/api/v1/submissions/${saved.id}`, { headers: { "x-admin-key": key } });
    assert.equal(fetched.status, 200);
    assert.deepEqual((await fetched.json()).data, saved);
    assert.equal(await queue.getWaitingCount(), jobsBeforeRestart);
    assert.equal(await (await queue.getJob(saved.id)).getState(), "waiting");
  } finally {
    try {
      if (runtime) await stopChild(runtime);
    } finally {
      upstream.server.close(); upstream.server.closeAllConnections();
      if (oldProblemUrl === undefined) delete process.env.PROBLEM_SERVICE_URL; else process.env.PROBLEM_SERVICE_URL = oldProblemUrl;
      try {
        await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
        assert.equal(mongoose.connection.name, dbName);
        await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    }
  }
});

test("submission CLI stays stopped and exits 1 when MongoDB cannot connect", async () => {
  const child = spawn(process.execPath, [path.join(root, "services/submission-service/src/server.js")], {
    cwd: root, env: { ...process.env, SUBMISSION_PORT: "49199", SUBMISSION_MONGODB_URI: "mongodb://127.0.0.1:1/unreachable" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  try {
    const [code] = await deadline(once(child, "exit"));
    assert.equal(code, 1, output);
    assert.match(output, /Failed to start submission service/);
    assert.ok(!output.includes("running on port"));
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
});
