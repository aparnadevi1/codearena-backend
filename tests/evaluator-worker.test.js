const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { fork, spawn } = require("node:child_process");
const path = require("node:path");
const mongoose = require("mongoose");
const { connectQueue } = require("../services/submission-service/src/queues/submission.queue");
const { startEvaluatorWorker } = require("../services/evaluator-service/src/workers/submission.worker");
const { prepareSubmission } = require("../services/evaluator-service/src/services/preparation.service");
const { startJudgingStub } = require("./fixtures/judging-http-server");
require("./fixtures/queue-test-env").configureQueueTests();

const root = path.join(__dirname, "..");
const redisOnly = { skip: !process.env.TEST_REDIS_URL };
const both = { skip: !process.env.TEST_REDIS_URL || !process.env.TEST_MONGODB_URI };

function evaluatorEnvironment(key, url) {
  const old = { EVALUATOR_API_KEY: process.env.EVALUATOR_API_KEY, PROBLEM_SERVICE_URL: process.env.PROBLEM_SERVICE_URL,
    EVALUATOR_CONCURRENCY: process.env.EVALUATOR_CONCURRENCY, PROBLEM_SERVICE_TIMEOUT_MS: process.env.PROBLEM_SERVICE_TIMEOUT_MS };
  Object.assign(process.env, { EVALUATOR_API_KEY: key, PROBLEM_SERVICE_URL: url, EVALUATOR_CONCURRENCY: "1", PROBLEM_SERVICE_TIMEOUT_MS: "5000" });
  return () => { for (const [name, value] of Object.entries(old)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } };
}

async function waitFor(check, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await check(); if (value) return value; await delay(20); }
  throw new Error("Evaluator test condition timed out");
}

async function jobAt(queue, id, state) {
  return await waitFor(async () => {
    const job = await queue.getJob(id);
    if (!job || await job.getState() !== state) return undefined;
    // State can change after the first hash read; reload terminal metadata after observing it.
    const latest = await queue.getJob(id);
    if ((state === "completed" || state === "failed") && !latest?.finishedOn) return undefined;
    return latest;
  });
}

function deadline(promise, timeout = 30000) {
  let timer;
  return Promise.race([promise, new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Evaluator child timed out")), timeout);
  })]).finally(() => clearTimeout(timer));
}

async function startChild(file, environment, ipc = true) {
  const options = { cwd: root, env: { ...process.env, ...environment }, stdio: ipc ? ["ignore", "pipe", "pipe", "ipc"] : ["ignore", "pipe", "pipe"] };
  const child = ipc ? fork(path.join(__dirname, "fixtures", file), [], options) : spawn(process.execPath, [path.join(root, "services/evaluator-service/src/index.js")], options);
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  const exit = once(child, "exit");
  if (!ipc) return { child, exit, output: () => output };
  try {
    const ready = await deadline(new Promise((resolve, reject) => {
      child.on("message", (message) => { if (message.type === "ready") resolve(message); });
      child.once("exit", () => reject(new Error("Child startup failed: " + output)));
      child.once("error", reject);
    }));
    return { child, exit, output: () => output, ...ready };
  } catch (error) { child.kill(); throw error; }
}

async function killIfRunning(runtime) {
  if (runtime?.child.exitCode === null && runtime.child.signalCode === null) {
    runtime.child.kill();
    await deadline(runtime.exit);
  }
}

test("Evaluator consumes a real submission, fetches protected judging data and durably stages execution", both, async () => {
  const problemDb = "codearena_eval_problem_" + randomUUID().replaceAll("-", "");
  const submissionDb = "codearena_eval_sub_" + randomUUID().replaceAll("-", "");
  const uri = new URL(process.env.TEST_MONGODB_URI); uri.pathname = "/" + problemDb;
  const admin = "admin-private-" + randomUUID();
  const key = "service-private-" + randomUUID();
  const oldAdmin = process.env.ADMIN_API_KEY;
  process.env.ADMIN_API_KEY = admin;
  let child;
  let runtime;
  let server;
  let restore = () => {};
  try {
    child = await startChild("problem-service-child.js", { TEST_PROBLEM_MONGODB_URI: uri.toString(), ADMIN_API_KEY: admin, EVALUATOR_API_KEY: key });
    const problemUrl = `http://127.0.0.1:${child.port}`;
    restore = evaluatorEnvironment(key, problemUrl);
    const adminRequest = (url, method, body) => fetch(problemUrl + url, {
      method, headers: { "Content-Type": "application/json", "x-admin-key": admin }, body: JSON.stringify(body)
    });
    const created = await adminRequest("/api/v1/problems", "POST", { title: "Worker preparation", timeLimitMs: 1000, memoryLimitMb: 64 });
    assert.equal(created.status, 201);
    const problem = (await created.json()).data;
    const cases = [{ input: "2 3\n", expectedOutput: "5\n", hidden: false }, { input: " \n", expectedOutput: "HIDDEN_EXPECTED\n", hidden: true }];
    assert.equal((await adminRequest(`/api/v1/admin/problems/${problem.id}/test-cases`, "PUT", { testCases: cases })).status, 200);
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: submissionDb, serverSelectionTimeoutMS: 5000 });
    const queue = await connectQueue();
    const logs = [];
    runtime = await startEvaluatorWorker({ logger: (message) => logs.push(message) });
    const app = require("../services/submission-service/src/app");
    server = app.listen(0, "127.0.0.1"); await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api/v1/submissions`;
    const sourceCode = "raise RuntimeError('SOURCE_PRIVATE')\n";
    const response = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "x-admin-key": admin },
      body: JSON.stringify({ problemId: problem.id, language: "python", sourceCode, testCases: [], serviceKey: "forged" }) });
    assert.equal(response.status, 201);
    const saved = (await response.json()).data;
    const completed = await jobAt(queue, saved.id, "completed");
    assert.deepEqual(completed.returnvalue, { submissionId: saved.id, stage: "PREPARED", testCaseCount: 2 });
    const execution = await runtime.executionQueue.getJob(saved.id);
    assert.equal(await execution.getState(), "waiting");
    assert.equal(execution.name, "execute-submission");
    assert.deepEqual(execution.data, { submissionId: saved.id, problemId: problem.id, language: "python", sourceCode,
      timeLimitMs: 1000, memoryLimitMb: 64, testCases: cases });
    const count = await runtime.executionQueue.getWaitingCount();
    await prepareSubmission(completed, runtime.executionQueue);
    assert.equal(await runtime.executionQueue.getWaitingCount(), count);
    const metadata = await fetch(base + "/" + saved.id, { headers: { "x-admin-key": admin } });
    assert.equal((await metadata.json()).data.status, "QUEUED");
    assert.ok(!JSON.stringify(completed.returnvalue).includes("HIDDEN_EXPECTED"));
    for (const secret of [sourceCode, "HIDDEN_EXPECTED", key, admin]) assert.ok(!logs.join("\n").includes(secret));
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    try { if (runtime) await runtime.close(); }
    finally {
      if (child?.child.connected) { child.child.send("stop"); await deadline(child.exit); }
      await killIfRunning(child);
      restore();
      if (oldAdmin === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = oldAdmin;
      await mongoose.disconnect();
      try {
        for (const dbName of [problemDb, submissionDb]) {
          await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
          assert.equal(mongoose.connection.name, dbName); await mongoose.connection.dropDatabase(); await mongoose.disconnect();
        }
      } finally { await mongoose.disconnect(); }
    }
  }
});

test("Evaluator rejects poison jobs, retries transient failures and deduplicates an ambiguous handoff", redisOnly, async () => {
  const problemId = randomUUID(); const key = "service-private-" + randomUUID();
  const upstream = await startJudgingStub(problemId, key);
  const restore = evaluatorEnvironment(key, upstream.url);
  let runtime;
  try {
    const queue = await connectQueue();
    const logs = [];
    runtime = await startEvaluatorWorker({ logger: (message) => logs.push(message) });
    assert.equal(runtime.isReady(), true);
    const data = (id, language = "python") => ({ submissionId: id, problemId, language, sourceCode: "print('SOURCE_PRIVATE')\n" });
    const options = (id, attempts = 3) => ({ jobId: id, attempts, backoff: { type: "fixed", delay: 10 } });
    const badId = randomUUID();
    await queue.add("wrong-name", data(badId), options(badId));
    const bad = await jobAt(queue, badId, "failed");
    assert.equal(bad.attemptsStarted, 1);
    assert.equal(bad.failedReason, "Invalid evaluation job");
    assert.equal(upstream.state.requests.length, 0);
    upstream.state.failures = 1;
    const transientId = randomUUID(); await queue.add("evaluate-submission", data(transientId), options(transientId));
    const completed = await jobAt(queue, transientId, "completed");
    assert.ok(completed.attemptsStarted >= 2);
    assert.equal(completed.returnvalue.stage, "PREPARED");
    const forbiddenId = randomUUID(); await queue.add("evaluate-submission", data(forbiddenId, "cpp"), options(forbiddenId));
    const forbidden = await jobAt(queue, forbiddenId, "failed");
    assert.equal(forbidden.attemptsStarted, 1);
    assert.equal(await runtime.executionQueue.getJob(forbiddenId), undefined);
    const originalCases = upstream.state.data.testCases;
    upstream.state.data.testCases = [];
    const emptyId = randomUUID(); await queue.add("evaluate-submission", data(emptyId), options(emptyId, 2));
    const empty = await jobAt(queue, emptyId, "failed");
    assert.equal(empty.attemptsStarted, 2);
    assert.equal(await runtime.executionQueue.getJob(emptyId), undefined);
    upstream.state.data.testCases = originalCases;
    const before = await runtime.executionQueue.getWaitingCount();
    const originalAdd = runtime.executionQueue.add;
    let injected = false;
    runtime.executionQueue.add = async function (...args) {
      const result = await originalAdd.apply(this, args);
      if (!injected) { injected = true; throw new Error("SOURCE_PRIVATE ambiguous acknowledgement"); }
      return result;
    };
    try {
      const handoffId = randomUUID(); await queue.add("evaluate-submission", data(handoffId), options(handoffId));
      const handoff = await jobAt(queue, handoffId, "completed");
      assert.ok(handoff.attemptsStarted >= 2);
      assert.equal(await runtime.executionQueue.getWaitingCount(), before + 1);
      assert.equal((await runtime.executionQueue.getJob(handoffId)).data.sourceCode, data(handoffId).sourceCode);
      assert.ok(!handoff.failedReason?.includes("SOURCE_PRIVATE"));
    } finally { runtime.executionQueue.add = originalAdd; }
    for (const secret of ["SOURCE_PRIVATE", "HIDDEN_EXPECTED", key]) assert.ok(!logs.join("\n").includes(secret));
  } finally {
    try { if (runtime) await runtime.close(); }
    finally { upstream.server.close(); upstream.server.closeAllConnections(); restore(); }
  }
});

test("Evaluator graceful close finishes its active handoff and leaves the next job waiting", redisOnly, async () => {
  const problemId = randomUUID(); const key = randomUUID();
  const upstream = await startJudgingStub(problemId, key); upstream.state.hold = true;
  const restore = evaluatorEnvironment(key, upstream.url);
  let runtime;
  let secondId;
  try {
    const queue = await connectQueue();
    const firstId = randomUUID(); secondId = randomUUID();
    const payload = (id) => ({ submissionId: id, problemId, language: "python", sourceCode: "print(5)\n" });
    await queue.add("evaluate-submission", payload(firstId), { jobId: firstId });
    await queue.add("evaluate-submission", payload(secondId), { jobId: secondId });
    runtime = await startEvaluatorWorker({ logger: () => {} });
    await waitFor(() => upstream.state.pending.length === 1);
    const closing = runtime.close();
    assert.strictEqual(runtime.close(), closing);
    assert.equal(runtime.isReady(), false);
    assert.equal(await (await queue.getJob(firstId)).getState(), "active");
    upstream.state.hold = false; upstream.state.release();
    await deadline(closing);
    assert.equal(await (await queue.getJob(firstId)).getState(), "completed");
    assert.equal(await (await queue.getJob(secondId)).getState(), "waiting");
    await (await queue.getJob(secondId)).remove(); secondId = undefined;
  } finally {
    upstream.state.hold = false; upstream.state.release();
    if (runtime) await runtime.close();
    if (secondId) { const queue = await connectQueue(); const job = await queue.getJob(secondId); if (job) await job.remove(); }
    upstream.server.close(); upstream.server.closeAllConnections(); restore();
  }
});

test("Evaluator CLI fails cleanly for missing credentials and unavailable Redis", redisOnly, async () => {
  for (const environment of [{ EVALUATOR_API_KEY: "" }, { EVALUATOR_API_KEY: "test-key", REDIS_URL: "redis://127.0.0.1:1/2" }]) {
    const child = await startChild("", environment, false);
    try {
      const [code] = await deadline(child.exit);
      assert.equal(code, 1, child.output());
      assert.match(child.output(), /Failed to start evaluator/);
      assert.ok(!child.output().includes("intake worker ready"));
    } finally { await killIfRunning(child); }
  }
});

test("Evaluator CLI drains on duplicate signals and enforces a shutdown deadline for a hung processor", redisOnly, async () => {
  const problemId = randomUUID(); const key = randomUUID();
  const upstream = await startJudgingStub(problemId, key);
  const restore = evaluatorEnvironment(key, upstream.url);
  let runtime;
  try {
    const queue = await connectQueue();
    upstream.state.hold = true;
    runtime = await startChild("evaluator-worker-child.js", { TEST_EVALUATOR_HANG: "", EVALUATOR_SHUTDOWN_TIMEOUT_MS: "10000" });
    const id = randomUUID();
    await queue.add("evaluate-submission", { submissionId: id, problemId, language: "python", sourceCode: "print(5)\n" }, { jobId: id });
    await waitFor(() => upstream.state.pending.length === 1);
    const signal = once(runtime.child, "message");
    runtime.child.send("SIGTERM"); runtime.child.send("SIGINT"); await deadline(signal);
    upstream.state.hold = false; upstream.state.release();
    assert.equal((await deadline(runtime.exit))[0], 0, runtime.output());
    assert.equal((runtime.output().match(/received\. Shutting down evaluator/g) || []).length, 1);
    assert.match(runtime.output(), /Evaluator shutdown complete/);
    runtime = await startChild("evaluator-worker-child.js", { TEST_EVALUATOR_HANG: "1", EVALUATOR_SHUTDOWN_TIMEOUT_MS: "150" });
    const hungId = randomUUID();
    await queue.add("evaluate-submission", { submissionId: hungId, problemId, language: "python", sourceCode: "print(5)\n" }, { jobId: hungId });
    await jobAt(queue, hungId, "active"); runtime.child.send("SIGTERM");
    assert.equal((await deadline(runtime.exit))[0], 1, runtime.output());
    assert.match(runtime.output(), /Evaluator shutdown timed out/);
  } finally {
    upstream.state.hold = false; upstream.state.release();
    await killIfRunning(runtime);
    upstream.server.close(); upstream.server.closeAllConnections(); restore();
  }
});
