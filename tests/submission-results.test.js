const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { fork } = require("node:child_process");
const { io } = require("socket.io-client");
const { startSocketService } = require("../services/socket-service/src/server");
const { getSocketConfig } = require("../services/socket-service/src/config/socket.config");
const path = require("node:path");
const mongoose = require("mongoose");
const { Queue, UnrecoverableError } = require("bullmq");
const Redis = require("ioredis");
const { parseResult, parseResultEnvelope, TERMINAL_STATUSES } = require("../shared/validators/execution-result.validator");
const { RESULT_QUEUE_NAME, RESULT_JOB_NAME, EXECUTION_JOB_NAME } = require("../shared/config/submission-queue");
const { executeAndPublish } = require("../services/evaluator-service/src/services/result-handoff.service");
const { consumeResult, startResultWorker } = require("../services/submission-service/src/workers/result.worker");
const { startExecutionWorker } = require("../services/evaluator-service/src/workers/execution.worker");
const { startEvaluatorWorker } = require("../services/evaluator-service/src/workers/submission.worker");
const Submission = require("../services/submission-service/src/models/submission.model");
const { saveExecutionResult, markSubmissionQueued, findSubmissionById } = require("../services/submission-service/src/repositories/submission.repository");
const { connectQueue } = require("../services/submission-service/src/queues/submission.queue");
const { prefix } = require("./fixtures/queue-test-env").configureQueueTests();
const both = { skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL, timeout: 60000 };

function result(verdict = "ACCEPTED") {
  const cases = [{ index: 1, verdict, hidden: false, timeMs: 12, stdout: "5\n", stderr: "" },
    { index: 2, verdict: "ACCEPTED", hidden: true, timeMs: 10 }];
  return { verdict, passed: verdict === "ACCEPTED" ? 2 : 1, total: 2, cases };
}
function envelope(value = result()) {
  return { submissionId: randomUUID(), problemId: randomUUID(), language: "python", result: value };
}
function job(data) { return { id: data.submissionId, name: RESULT_JOB_NAME, data }; }
async function waitFor(check) {
  for (let i = 0; i < 1500; i++) { const value = await check(); if (value) return value; await delay(20); }
  throw new Error("Result test condition timed out");
}
async function terminal(queue, id, state) {
  return waitFor(async () => {
    const value = await queue.getJob(id);
    if (!value || await value.getState() !== state) return;
    const latest = await queue.getJob(id); return latest.finishedOn ? latest : undefined;
  });
}
async function database() {
  const name = "codearena_results_" + randomUUID().replaceAll("-", "");
  const uri = new URL(process.env.TEST_MONGODB_URI); uri.pathname = "/" + name;
  await mongoose.connect(uri.toString(), { serverSelectionTimeoutMS: 2000 });
  return async () => {
    try { if (mongoose.connection.readyState !== 1) await mongoose.connect(uri.toString());
      assert.equal(mongoose.connection.name, name); await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  };
}

test("Result validation enforces verdict consistency, bounds, context and a strict safe whitelist", () => {
  const data = envelope();
  data.result.cases[1].stdout = "HIDDEN_PRIVATE";
  data.result.sourceCode = "SOURCE_PRIVATE";
  data.result.cases[0].expectedOutput = "EXPECTED_PRIVATE";
  const parsed = parseResultEnvelope(data);
  assert.equal(JSON.stringify(parsed).includes("PRIVATE"), false);
  for (const value of [null, {}, { ...result(), passed: 0 }, { ...result(), total: 101 }, { ...result(), cases: [] },
    { ...result(), verdict: "PENDING" }, { ...result(), cases: [null, null] }]) assert.equal(parseResult(value), undefined);
  assert.equal(parseResultEnvelope({ ...data, problemId: "bad" }), undefined);
  assert.equal(parseResultEnvelope({ ...data, language: "sh" }), undefined);
  for (const verdict of TERMINAL_STATUSES) {
    const value = ["COMPILATION_ERROR", "MEMORY_LIMIT_EXCEEDED", "SYSTEM_ERROR"].includes(verdict) ?
      { verdict, passed: 0, total: 2, cases: [] } : result(verdict);
    assert.ok(parseResult(value), verdict);
  }
});

test("Durable handoff awaits Redis acknowledgement, uses a stable ID and classifies exhausted infrastructure failures", async () => {
  const data = envelope();
  const execution = { id: data.submissionId, name: EXECUTION_JOB_NAME, attemptsMade: 0, opts: { attempts: 3 }, data: {
    submissionId: data.submissionId, problemId: data.problemId, language: data.language, sourceCode: "print(5)", timeLimitMs: 1000, memoryLimitMb: 128,
    testCases: [{ input: "2 3", expectedOutput: "5", hidden: false }, { input: "10 20", expectedOutput: "30", hidden: true }] } };
  const options = { signal: new AbortController().signal };
  const calls = [];
  let release;
  const queue = { add: async (...args) => { calls.push(args); await new Promise((resolve) => { release = resolve; }); } };
  let finished = false;
  const pending = executeAndPublish(execution, async () => result(), options, queue).then(() => { finished = true; });
  await waitFor(() => release);
  assert.equal(finished, false); assert.equal(calls[0][0], RESULT_JOB_NAME);
  assert.equal(calls[0][2].jobId, data.submissionId); assert.equal(calls[0][1].sourceCode, undefined);
  release(); await pending;
  const unavailable = async () => { throw new Error("PRIVATE docker details"); };
  await assert.rejects(executeAndPublish(execution, unavailable, options, queue), /Execution infrastructure unavailable/);
  let failure;
  await executeAndPublish({ ...execution, attemptsMade: 2 }, unavailable, options, { add: async (name, value) => { failure = value; } });
  assert.equal(failure.result.verdict, "SYSTEM_ERROR"); assert.equal(JSON.stringify(failure).includes("PRIVATE"), false);
  await assert.rejects(executeAndPublish(execution, async () => result(), options, { add: async () => { throw Error("PRIVATE"); } }), /Execution result handoff unavailable/);
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(executeAndPublish({ ...execution, attemptsMade: 2 }, unavailable, { signal: aborted.signal }, queue));
});

test("Result consumer distinguishes invalid jobs, transient persistence failures and permanent conflicts", async () => {
  const data = envelope();
  await assert.rejects(consumeResult({ ...job(data), id: randomUUID() }), { name: "UnrecoverableError" });
  await assert.rejects(consumeResult(job(data), async () => { throw Error("PRIVATE database URI"); }), /Submission result persistence unavailable/);
  for (const outcome of ["MISMATCH", "CONFLICT"]) await assert.rejects(consumeResult(job(data), async () => outcome), UnrecoverableError);
  assert.equal((await consumeResult(job(data), async () => "DUPLICATE")).outcome, "DUPLICATE");
});

test("MongoDB final writes are atomic, identity-bound, idempotent and survive reconnect without regressing to QUEUED", both, async () => {
  const clean = await database();
  try {
    for (const status of ["PENDING", "QUEUED"]) {
      const data = envelope();
      await Submission.create({ _id: data.submissionId, problemId: data.problemId, language: data.language, sourceCode: "SOURCE_PRIVATE", status });
      assert.equal(await saveExecutionResult({ ...data, problemId: randomUUID() }), "MISMATCH");
      assert.equal((await findSubmissionById(data.submissionId)).status, status);
      const outcomes = await Promise.all([saveExecutionResult(data), saveExecutionResult(data)]);
      assert.deepEqual(outcomes.sort(), ["DUPLICATE", "SAVED"]);
      const saved = await findSubmissionById(data.submissionId);
      assert.equal(saved.status, "ACCEPTED"); assert.ok(saved.completedAt); assert.equal(saved.sourceCode, undefined);
      await delay(5);
      assert.equal(await saveExecutionResult({ ...data, result: result("WRONG_ANSWER") }), "CONFLICT");
      assert.deepEqual(await markSubmissionQueued(data.submissionId), saved);
      assert.deepEqual(await findSubmissionById(data.submissionId), saved);
      const source = await Submission.findById(data.submissionId).select("+sourceCode"); assert.equal(source.sourceCode, "SOURCE_PRIVATE");
    }
    for (const verdict of TERMINAL_STATUSES.filter((value) => value !== "ACCEPTED")) {
      const value = ["COMPILATION_ERROR", "MEMORY_LIMIT_EXCEEDED", "SYSTEM_ERROR"].includes(verdict) ?
        { verdict, passed: 0, total: 2, cases: [] } : result(verdict);
      const data = envelope(value);
      await Submission.create({ _id: data.submissionId, problemId: data.problemId, language: data.language, sourceCode: "print(5)", status: "QUEUED" });
      assert.equal((await consumeResult(job(data))).outcome, "SAVED");
      assert.equal((await findSubmissionById(data.submissionId)).status, verdict);
    }
    const uri = mongoose.connection.getClient().s.url;
    await mongoose.disconnect(); await mongoose.connect(uri);
    assert.equal(await Submission.countDocuments({ status: "ACCEPTED" }), 2);
  } finally { await clean(); }
});

test("Redis result backlog survives a stopped consumer, retries DB outages, rejects poison jobs and drains active writes", both, async () => {
  const clean = await database();
  const connection = new Redis(process.env.TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue(RESULT_QUEUE_NAME, { connection, prefix }); queue.on("error", () => {});
  let runtime;
  try {
    const data = envelope();
    await Submission.create({ _id: data.submissionId, problemId: data.problemId, language: data.language, sourceCode: "print(5)", status: "QUEUED" });
    await queue.add(RESULT_JOB_NAME, data, { jobId: data.submissionId, attempts: 3, backoff: { type: "fixed", delay: 20 } });
    assert.equal(await (await queue.getJob(data.submissionId)).getState(), "waiting");
    let attempts = 0;
    let release;
    const uri = mongoose.connection.getClient().s.url;
    runtime = await startResultWorker({ logger: () => {}, processor: async (value) => {
      attempts++;
      if (attempts === 1) {
        await mongoose.disconnect();
        try { return await consumeResult(value); }
        finally { await mongoose.connect(uri); }
      }
      await new Promise((resolve) => { release = resolve; });
      return consumeResult(value);
    } });
    await waitFor(() => release);
    let closed = false; const closing = runtime.close().then(() => { closed = true; });
    await delay(40); assert.equal(closed, false); assert.equal(mongoose.connection.readyState, 1);
    release(); await closing; runtime = undefined;
    const done = await terminal(queue, data.submissionId, "completed");
    assert.equal(done.attemptsStarted, 2); assert.equal((await findSubmissionById(data.submissionId)).status, "ACCEPTED");
    runtime = await startResultWorker({ logger: () => {} });
    const bad = envelope(); bad.result.passed = 99;
    await queue.add(RESULT_JOB_NAME, bad, { jobId: bad.submissionId, attempts: 3 });
    assert.equal((await terminal(queue, bad.submissionId, "failed")).attemptsStarted, 1);
  } finally {
    if (runtime) await runtime.close();
    await queue.close(); connection.disconnect(); await clean();
  }
});

test("HTTP submission flows through intake, execution, MongoDB and scoped live Socket.IO updates", both, async () => {
  const clean = await database();
  const old = { ADMIN_API_KEY: process.env.ADMIN_API_KEY, EVALUATOR_API_KEY: process.env.EVALUATOR_API_KEY, PROBLEM_SERVICE_URL: process.env.PROBLEM_SERVICE_URL, SOCKET_SERVICE_KEY: process.env.SOCKET_SERVICE_KEY };
  const admin = "test-admin-" + randomUUID(), key = "test-evaluator-" + randomUUID();
  let child, server, intake, execution, results, problemDbName, sockets, client;
  try {
    const problemUri = new URL(process.env.TEST_MONGODB_URI); problemDbName = "codearena_res_problem_" + randomUUID().replaceAll("-", ""); problemUri.pathname = "/" + problemDbName;
    child = fork(path.join(__dirname, "fixtures/problem-service-child.js"), [], {
      env: { ...process.env, TEST_PROBLEM_MONGODB_URI: problemUri.toString(), ADMIN_API_KEY: admin, EVALUATOR_API_KEY: key }, stdio: ["ignore", "ignore", "pipe", "ipc"]
    });
    child.stderr.resume();
    const ready = await Promise.race([once(child, "message"), once(child, "exit").then(() => { throw Error("Problem child exited"); })]);
    const url = `http://127.0.0.1:${ready[0].port}`;
    Object.assign(process.env, { ADMIN_API_KEY: admin, EVALUATOR_API_KEY: key, PROBLEM_SERVICE_URL: url, SOCKET_SERVICE_KEY: key });
    const create = await fetch(url + "/api/v1/problems", { method: "POST", headers: { "content-type": "application/json", "x-admin-key": admin }, body: JSON.stringify({ title: "Result pipeline" }) });
    assert.equal(create.status, 201); const problem = (await create.json()).data;
    const configured = await fetch(url + `/api/v1/admin/problems/${problem.id}/test-cases`, { method: "PUT", headers: { "content-type": "application/json", "x-admin-key": admin },
      body: JSON.stringify({ testCases: [{ input: "2 3\n", expectedOutput: "5\n", hidden: false }, { input: "10 20\n", expectedOutput: "30\n", hidden: true }] }) });
    assert.equal(configured.status, 200);
    await connectQueue(); results = await startResultWorker({ logger: () => {} });
    intake = await startEvaluatorWorker({ logger: () => {} });
    const options = process.env.TEST_DOCKER === "1" ? {} : {
      docker: { ping: async () => "OK", getImage: () => ({ inspect: async () => ({}) }) },
      processor: async (value) => ({ submissionId: value.id, ...result() })
    };
    const app = require("../services/submission-service/src/app"); server = app.listen(0, "127.0.0.1"); await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(base + "/api/v1/submissions", { method: "POST", headers: { "content-type": "application/json", "x-admin-key": admin },
      body: JSON.stringify({ problemId: problem.id, language: "python", sourceCode: "print(sum(map(int, input().split())))" }) });
    assert.equal(response.status, 201); const saved = (await response.json()).data;
    const config = getSocketConfig({ SOCKET_SERVICE_KEY: key, SUBMISSION_SERVICE_URL: base, REDIS_URL: process.env.TEST_REDIS_URL,
      SUBMISSION_QUEUE_PREFIX: prefix, SOCKET_REFRESH_INTERVAL_MS: "250" });
    sockets = await startSocketService({ config, port: 0, logger: () => {} });
    const issued = await fetch(base + `/api/v1/submissions/${saved.id}/socket-ticket`, { method: "POST", headers: { "x-admin-key": admin } });
    assert.equal(issued.status, 201); const ticket = (await issued.json()).data.ticket;
    client = io(`http://127.0.0.1:${sockets.port}`, { transports: ["websocket"], forceNew: true, reconnection: false, autoConnect: false, auth: { ticket } });
    const updates = []; client.on("submission:status", (value) => updates.push(value)); client.connect();
    await waitFor(() => updates.some((value) => value.status === "QUEUED"));
    execution = await startExecutionWorker({ ...options, logger: () => {} });
    const final = await waitFor(async () => { const found = await findSubmissionById(saved.id); if (found?.status === "SYSTEM_ERROR") throw Error("Unexpected SYSTEM_ERROR"); return found?.status === "ACCEPTED" ? found : undefined; });
    const api = await fetch(base + "/api/v1/submissions/" + saved.id, { headers: { "x-admin-key": admin } });
    assert.equal(api.status, 200); assert.deepEqual((await api.json()).data, final);
    assert.equal(final.result.passed, 2); assert.equal(final.result.cases[1].stdout, undefined);
    await waitFor(() => updates.some((value) => value.status === "ACCEPTED"));
    assert.deepEqual(updates.at(-1), final);
    assert.ok(updates.every((value) => value.id === saved.id));
    assert.equal(JSON.stringify(final).includes("sourceCode"), false);
    assert.equal((await fetch(base + "/api/v1/submissions/" + saved.id)).status, 401);
    const repeated = await fetch(base + `/api/v1/submissions/${saved.id}/queue`, { method: "POST", headers: { "x-admin-key": admin } });
    assert.equal(repeated.status, 200); assert.deepEqual((await repeated.json()).data, final);
  } finally {
    if (intake) await intake.close(); if (execution) await execution.close(); if (results) await results.close();
    client?.disconnect(); if (sockets) await sockets.close();
    if (server) { server.close(); server.closeAllConnections(); }
    if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, "exit"); child.send("stop"); await exited; }
    if (problemDbName) {
      assert.match(problemDbName, /^codearena_res_problem_[0-9a-f]{32}$/);
      await mongoose.connection.useDb(problemDbName).dropDatabase();
    }
    for (const [name, value] of Object.entries(old)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await clean();
  }
});

test("Production Submission Service consumes results automatically and exposes final results after an HTTP process restart", both, async () => {
  const clean = await database();
  const dbUri = mongoose.connection.getClient().s.url;
  const admin = "result-api-test-" + randomUUID();
  const connection = new Redis(process.env.TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue(RESULT_QUEUE_NAME, { connection, prefix }); queue.on("error", () => {});
  let runtime;
  async function start() {
    const child = fork(path.join(__dirname, "fixtures/submission-server-child.js"), [], {
      env: { ...process.env, SUBMISSION_MONGODB_URI: dbUri, ADMIN_API_KEY: admin }, stdio: ["ignore", "ignore", "pipe", "ipc"]
    });
    child.stderr.resume();
    const exit = once(child, "exit");
    const ready = await Promise.race([once(child, "message"), exit.then(() => { throw Error("Submission child startup failed"); })]);
    return { child, exit, port: ready[0].port };
  }
  async function stop(value) { value.child.send("SIGTERM"); const [code] = await value.exit; assert.equal(code, 0); }
  try {
    const data = envelope();
    await Submission.create({ _id: data.submissionId, problemId: data.problemId, language: data.language, sourceCode: "print(5)", status: "QUEUED" });
    await queue.add(RESULT_JOB_NAME, data, { jobId: data.submissionId, attempts: 3 });
    runtime = await start();
    await terminal(queue, data.submissionId, "completed");
    const saved = await findSubmissionById(data.submissionId); assert.equal(saved.status, "ACCEPTED");
    const ready = await fetch(`http://127.0.0.1:${runtime.port}/ready`); assert.equal(ready.status, 200);
    await stop(runtime); runtime = undefined;
    runtime = await start();
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/v1/submissions/${data.submissionId}`, { headers: { "x-admin-key": admin } });
    assert.equal(response.status, 200); assert.deepEqual((await response.json()).data, saved);
    await stop(runtime); runtime = undefined;
  } finally {
    if (runtime && runtime.child.exitCode === null && runtime.child.signalCode === null) { runtime.child.kill(); await runtime.exit; }
    await queue.close(); connection.disconnect(); await clean();
  }
});
