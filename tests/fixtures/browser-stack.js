const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { fork } = require("node:child_process");
const path = require("node:path");
const mongoose = require("mongoose");
const { Queue } = require("bullmq");
const { setTimeout: delay } = require("node:timers/promises");
const { getSampleProblems } = require("../../services/problem-service/src/data/sample-problems");
const { connectQueue, closeQueue, getQueueConnection } = require("../../services/submission-service/src/queues/submission.queue");
const { startResultWorker } = require("../../services/submission-service/src/workers/result.worker");
const { startEvaluatorWorker } = require("../../services/evaluator-service/src/workers/submission.worker");
const { startExecutionWorker, processExecution } = require("../../services/evaluator-service/src/workers/execution.worker");
const { startSocketService } = require("../../services/socket-service/src/server");
const { getSocketConfig } = require("../../services/socket-service/src/config/socket.config");
const { startWebGateway } = require("../../services/gateway-service/src/server");
const { getWebConfig } = require("../../services/gateway-service/src/config");
const { startAuthService } = require("../../services/auth-service/src/server");
const { getAuthConfig } = require("../../services/auth-service/src/config");
const { SUBMISSION_QUEUE_NAME, EXECUTION_QUEUE_NAME, RESULT_QUEUE_NAME } = require("../../shared/config/submission-queue");

async function startBrowserStack() {
  const token = randomUUID().replaceAll("-", "");
  const db = "codearena_browser_" + token, problemDb = "codearena_browser_p_" + token;
  const prefix = "codearena-browser-test-" + randomUUID();
  const admin = "browser-admin-" + randomUUID(), serviceKey = "browser-service-" + randomUUID();
  const authDb = "codearena_browser_auth_" + token, gatewayKey = "browser-gateway-" + randomUUID();
  const names = ["ADMIN_API_KEY", "EVALUATOR_API_KEY", "SOCKET_SERVICE_KEY", "AUTH_SERVICE_KEY", "GATEWAY_SERVICE_KEY", "REDIS_URL", "SUBMISSION_QUEUE_PREFIX", "PROBLEM_SERVICE_URL", "EVALUATOR_CONCURRENCY"];
  const old = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { ADMIN_API_KEY: admin, EVALUATOR_API_KEY: serviceKey, SOCKET_SERVICE_KEY: serviceKey,
    AUTH_SERVICE_KEY: serviceKey, GATEWAY_SERVICE_KEY: gatewayKey, REDIS_URL: process.env.TEST_REDIS_URL, SUBMISSION_QUEUE_PREFIX: prefix, EVALUATOR_CONCURRENCY: "1" });
  let child, apiServer, results, intake, runner, sockets, web, gate, release, auth, webConfig;
  function resume() { release?.(); release = undefined; gate = undefined; }
  async function close() {
    resume();
    try {
      if (intake) await intake.close(); if (runner) await runner.close(); if (results) await results.close();
      if (sockets) await sockets.close(); if (web) await web.close();
      if (auth) { assert.equal(auth.store.connection.name, authDb); await auth.store.connection.dropDatabase(); await auth.close(); }
      if (apiServer) { apiServer.close(); apiServer.closeAllConnections(); }
      if (child && child.exitCode === null && child.signalCode === null) { const exited = once(child, "exit"); child.send("stop"); await exited; }
      const queue = await connectQueue();
      assert.match(prefix, /^codearena-browser-test-[0-9a-f-]{36}$/);
      for (const category of ["auth-rate", "socket-ticket"]) {
        const keys = await getQueueConnection().keys(`${prefix}:${category}:*`);
        if (keys.length) await getQueueConnection().del(...keys);
      }
      for (const name of [SUBMISSION_QUEUE_NAME, EXECUTION_QUEUE_NAME, RESULT_QUEUE_NAME]) {
        const cleanup = new Queue(name, { connection: await queue.getBackend().client, prefix }); cleanup.on("error", () => {});
        try { await cleanup.obliterate({ force: true }); } finally { await cleanup.close(); }
      }
      assert.equal(mongoose.connection.name, db); assert.match(problemDb, /^codearena_browser_p_[0-9a-f]{32}$/);
      await mongoose.connection.useDb(problemDb).dropDatabase(); await mongoose.connection.dropDatabase();
    } finally {
      await closeQueue(); await mongoose.disconnect();
      for (const [name, value] of Object.entries(old)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    }
  }
  try {
    const problemUri = new URL(process.env.TEST_MONGODB_URI); problemUri.pathname = "/" + problemDb;
    child = fork(path.join(__dirname, "problem-service-child.js"), [], { env: { ...process.env, TEST_PROBLEM_MONGODB_URI: problemUri.toString() }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
    child.stderr.resume();
    const ready = await Promise.race([once(child, "message"), once(child, "exit").then(() => { throw Error("Browser problem service failed startup"); })]);
    const problemUrl = `http://127.0.0.1:${ready[0].port}`; process.env.PROBLEM_SERVICE_URL = problemUrl;
    for (const sample of getSampleProblems()) {
      const response = await fetch(problemUrl + "/api/v1/problems", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-key": admin }, body: JSON.stringify(sample) });
      assert.equal(response.status, 201); const problem = (await response.json()).data;
      const configured = await fetch(problemUrl + `/api/v1/admin/problems/${problem.id}/test-cases`, { method: "PUT", headers: { "Content-Type": "application/json", "x-admin-key": admin }, body: JSON.stringify({ testCases: sample.testCases }) });
      assert.equal(configured.status, 200);
    }
    const uri = new URL(process.env.TEST_MONGODB_URI); uri.pathname = "/" + db;
    await mongoose.connect(uri.toString(), { serverSelectionTimeoutMS: 3000 }); await connectQueue();
    const app = require("../../services/submission-service/src/app"); apiServer = app.listen(0, "127.0.0.1"); await once(apiServer, "listening");
    const submissionUrl = `http://127.0.0.1:${apiServer.address().port}`;
    const authUri = new URL(process.env.TEST_MONGODB_URI); authUri.pathname = "/" + authDb;
    auth = await startAuthService({ config: getAuthConfig({ AUTH_SERVICE_KEY: serviceKey, AUTH_MONGODB_URI: authUri.toString(), REDIS_URL: process.env.TEST_REDIS_URL, SUBMISSION_QUEUE_PREFIX: prefix }), port: 0 });
    const authUrl = `http://127.0.0.1:${auth.port}`;
    const config = { ...getWebConfig({ AUTH_SERVICE_KEY: serviceKey, GATEWAY_SERVICE_KEY: gatewayKey }), problemUrl, submissionUrl, authUrl }; webConfig = config;
    web = await startWebGateway({ config, port: 0 }); const url = `http://127.0.0.1:${web.port}`;
    const socketConfig = getSocketConfig({ SOCKET_SERVICE_KEY: serviceKey, SUBMISSION_SERVICE_URL: submissionUrl, REDIS_URL: process.env.TEST_REDIS_URL,
      SUBMISSION_QUEUE_PREFIX: prefix, SOCKET_ALLOWED_ORIGINS: url, SOCKET_REFRESH_INTERVAL_MS: "250", AUTH_SERVICE_KEY: serviceKey, AUTH_SERVICE_URL: authUrl });
    sockets = await startSocketService({ config: socketConfig, port: 0, logger: () => {} }); config.socketUrl = `http://127.0.0.1:${sockets.port}`;
    results = await startResultWorker({ logger: () => {} }); intake = await startEvaluatorWorker({ logger: () => {} });
    const fakeDocker = { ping: async () => "OK", getImage: () => ({ inspect: async () => ({}) }) };
    runner = await startExecutionWorker({ logger: () => {}, ...(process.env.TEST_DOCKER === "1" ? {} : { docker: fakeDocker }),
      processor: async (job, options) => {
        if (gate) await gate;
        await delay(100);
        if (process.env.TEST_DOCKER === "1") return processExecution(job, options);
        // Local UI fixture only: never execute submitted source on the host.
        const verdict = job.data.sourceCode === "print(sum(map(int, input().split())))\n" ? "ACCEPTED" : "WRONG_ANSWER";
        const cases = job.data.testCases.map((item, index) => ({ index: index + 1, verdict, timeMs: 1, hidden: item.hidden,
          ...(item.hidden ? {} : { stdout: verdict === "ACCEPTED" ? item.expectedOutput : "999\n", stderr: "" }) }));
        return { submissionId: job.id, verdict, passed: verdict === "ACCEPTED" ? cases.length : 0, total: cases.length, cases };
      } });
    return { url, sockets, admin, serviceKey, close, pause() { if (!gate) gate = new Promise((resolve) => { release = resolve; }); }, resume,
      async restartGateway() { const port = web.port; await web.close(); web = await startWebGateway({ config: webConfig, port }); } };
  } catch (error) { try { await close(); } catch { /* Preserve startup error; test resources are isolated. */ } throw error; }
}
module.exports = { startBrowserStack };
