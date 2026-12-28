const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const http = require("node:http");
const path = require("node:path");
const mongoose = require("mongoose");
const Submission = require("../services/submission-service/src/models/submission.model");
require("./fixtures/queue-test-env").configureQueueTests();
const { connectQueue } = require("../services/submission-service/src/queues/submission.queue");

function deadline(promise) {
  let timer;
  return Promise.race([promise, new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Problem-service test process timed out")), 30000);
  })]).finally(() => clearTimeout(timer));
}

async function startProblemService(uri, key) {
  const child = fork(path.join(__dirname, "fixtures/problem-service-child.js"), [], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, TEST_PROBLEM_MONGODB_URI: uri, ADMIN_API_KEY: key },
    stdio: ["ignore", "pipe", "pipe", "ipc"]
  });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  const exit = once(child, "exit");
  try {
    const ready = await deadline(new Promise((resolve, reject) => {
      child.on("message", (message) => { if (message.type === "ready") resolve(message); });
      child.once("exit", () => reject(new Error("Problem service exited: " + output)));
      child.once("error", reject);
    }));
    return { child, exit, url: `http://127.0.0.1:${ready.port}`, output: () => output };
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function stopProblemService(runtime) {
  if (runtime.child.exitCode === null && runtime.child.signalCode === null) {
    runtime.child.send("stop");
    try {
      const [code] = await deadline(runtime.exit);
      assert.equal(code, 0, runtime.output());
    } finally {
      if (runtime.child.exitCode === null && runtime.child.signalCode === null) runtime.child.kill();
    }
  }
}

test("MongoDB/HTTP integration checks a real problem before saving and preserves data on every lookup failure", {
  skip: !process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL
}, async () => {
  const problemDb = "codearena_lookup_problem_" + randomUUID().replaceAll("-", "");
  const submissionDb = "codearena_lookup_sub_" + randomUUID().replaceAll("-", "");
  const problemUri = new URL(process.env.TEST_MONGODB_URI);
  problemUri.pathname = "/" + problemDb;
  const old = { ADMIN_API_KEY: process.env.ADMIN_API_KEY, PROBLEM_SERVICE_URL: process.env.PROBLEM_SERVICE_URL,
    PROBLEM_SERVICE_TIMEOUT_MS: process.env.PROBLEM_SERVICE_TIMEOUT_MS };
  const key = randomUUID();
  process.env.ADMIN_API_KEY = key;
  process.env.PROBLEM_SERVICE_TIMEOUT_MS = "5000";
  let runtime;
  let server;
  let faultServer;
  try {
    runtime = await startProblemService(problemUri.toString(), key);
    process.env.PROBLEM_SERVICE_URL = runtime.url;
    const problemResponse = await fetch(runtime.url + "/api/v1/problems", {
      method: "POST", headers: { "Content-Type": "application/json", "x-admin-key": key },
      body: JSON.stringify({ title: "Lookup integration problem", languageConfigs: [{ language: "python", starterCode: "" }] })
    });
    assert.equal(problemResponse.status, 201);
    const problem = (await problemResponse.json()).data;
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: submissionDb, serverSelectionTimeoutMS: 5000 });
    await connectQueue();
    const app = require("../services/submission-service/src/app");
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api/v1/submissions`;
    const input = { problemId: problem.id, language: "python", sourceCode: "# source stays in submission service\nprint(5)\n" };
    const submit = (body = input) => fetch(base, {
      method: "POST", headers: { "Content-Type": "application/json", "x-admin-key": key }, body: JSON.stringify(body)
    });
    const created = await submit();
    assert.equal(created.status, 201);
    const saved = (await created.json()).data;
    assert.equal(saved.status, "QUEUED");
    assert.equal(saved.problemId, problem.id);
    const initial = await Submission.collection.find({}).toArray();
    assert.equal(initial.length, 1);
    for (const language of ["cpp", "java"]) {
      const rejected = await submit({ ...input, language,
        allowedLanguages: [language], languageConfigs: [{ language, starterCode: "" }] });
      assert.equal(rejected.status, 400);
      assert.deepEqual(await rejected.json(), {
        success: false, message: "Selected language is not allowed for this problem", data: null
      });
      assert.deepEqual(await Submission.collection.find({}).toArray(), initial);
    }
    const changed = await fetch(runtime.url + `/api/v1/problems/${problem.id}/languages`, {
      method: "PUT", headers: { "Content-Type": "application/json", "x-admin-key": key },
      body: JSON.stringify({ languageConfigs: ["cpp", "java"].map((language) => ({ language, starterCode: "" })) })
    });
    assert.equal(changed.status, 200);
    assert.equal((await submit()).status, 400);
    assert.deepEqual(await Submission.collection.find({}).toArray(), initial);
    for (const language of ["cpp", "java"]) {
      const allowed = await submit({ ...input, language });
      assert.equal(allowed.status, 201);
      const metadata = (await allowed.json()).data;
      assert.equal(metadata.language, language);
      assert.equal(metadata.status, "QUEUED");
    }
    const before = await Submission.collection.find({}).toArray();
    assert.equal(before.length, 3);
    assert.deepEqual(await mongoose.connection.db.listCollections({ name: "problems" }).toArray(), []);
    const missing = await submit({ ...input, problemId: randomUUID() });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { success: false, message: "Problem not found", data: null });
    assert.deepEqual(await Submission.collection.find({}).toArray(), before);
    const deleted = await fetch(runtime.url + `/api/v1/problems/${problem.id}`, {
      method: "DELETE", headers: { "x-admin-key": key }
    });
    assert.equal(deleted.status, 204);
    assert.equal((await submit()).status, 404);
    assert.deepEqual(await Submission.collection.find({}).toArray(), before);
    await stopProblemService(runtime);
    assert.equal((await submit()).status, 503);
    assert.deepEqual(await Submission.collection.find({}).toArray(), before);
    // Existing submissions remain readable even if the problem service is offline.
    const fetched = await fetch(base + "/" + saved.id, { headers: { "x-admin-key": key } });
    assert.equal(fetched.status, 200);
    assert.deepEqual((await fetched.json()).data, saved);

    let mode = "error";
    let lookups = 0;
    faultServer = http.createServer((req, res) => {
      lookups += 1;
      if (mode === "timeout") return;
      if (mode === "error") { res.statusCode = 500; res.end("private upstream error"); return; }
      if (mode === "invalid-languages") {
        res.end(JSON.stringify({ success: true, data: { id: problem.id, languageConfigs: [] } }));
        return;
      }
      res.end(JSON.stringify({ success: true, data: { id: randomUUID() } }));
    });
    faultServer.listen(0, "127.0.0.1");
    await once(faultServer, "listening");
    process.env.PROBLEM_SERVICE_URL = `http://127.0.0.1:${faultServer.address().port}`;
    for (mode of ["error", "invalid", "invalid-languages", "timeout"]) {
      process.env.PROBLEM_SERVICE_TIMEOUT_MS = mode === "timeout" ? "100" : "5000";
      const response = await submit();
      assert.equal(response.status, 503, mode);
      assert.deepEqual(await response.json(), { success: false, message: "Problem service is unavailable", data: null });
      assert.deepEqual(await Submission.collection.find({}).toArray(), before);
    }
    const previousLookups = lookups;
    assert.equal((await submit({ ...input, sourceCode: " " })).status, 400);
    assert.equal((await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) })).status, 401);
    assert.equal(lookups, previousLookups);
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    if (faultServer) { faultServer.close(); faultServer.closeAllConnections(); }
    try {
      if (runtime) await stopProblemService(runtime);
    } finally {
      await mongoose.disconnect();
      try {
        for (const dbName of [submissionDb, problemDb]) {
          await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
          assert.equal(mongoose.connection.name, dbName);
          await mongoose.connection.dropDatabase();
          await mongoose.disconnect();
        }
      } finally {
        await mongoose.disconnect();
        for (const [name, value] of Object.entries(old)) {
          if (value === undefined) delete process.env[name]; else process.env[name] = value;
        }
      }
    }
  }
});
