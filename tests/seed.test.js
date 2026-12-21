const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const mongoose = require("mongoose");
const Problem = require("../services/problem-service/src/models/problem.model");
const { getSampleProblems } = require("../services/problem-service/src/data/sample-problems");
const { seedSampleProblems } = require("../services/problem-service/src/services/seed.service");

test("sample fixtures validate and contain correct example and judging outputs", async () => {
  const samples = getSampleProblems();
  assert.equal(new Set(samples.map((sample) => sample._id)).size, 2);
  for (const [index, sample] of samples.entries()) {
    await new Problem(sample).validate();
    assert.equal(sample.languageConfigs.length, 3);
    for (const example of sample.examples) {
      assert.ok(sample.testCases.some((item) => !item.hidden && item.input === example.input && item.expectedOutput === example.output));
    }
    for (const item of sample.testCases) {
      const expected = index === 0
        ? String(item.input.trim().split(/\s+/).map(Number).reduce((sum, value) => sum + value, 0)) + "\n"
        : item.input.replace(/\r?\n$/, "").split("").reverse().join("") + "\n";
      assert.equal(item.expectedOutput, expected);
    }
  }
  samples[0].languageConfigs[0].starterCode = "changed";
  assert.notEqual(samples[1].languageConfigs[0].starterCode, "changed");
  assert.notEqual(getSampleProblems()[0].languageConfigs[0].starterCode, "changed");
});

test("MongoDB seed integration: repeatability, preservation, CLI, persistence and API isolation", {
  skip: !process.env.TEST_MONGODB_URI
}, async () => {
  const dbName = "codearena_seed_check_" + randomUUID().replaceAll("-", "");
  const previousKey = process.env.EVALUATOR_API_KEY;
  process.env.EVALUATOR_API_KEY = randomUUID();
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    const snapshot = () => Problem.collection.find({}).sort({ _id: 1 }).toArray();
    assert.deepEqual(await seedSampleProblems(), { inserted: 2, preserved: 0 });
    const first = await snapshot();
    assert.deepEqual(await seedSampleProblems(), { inserted: 0, preserved: 2 });
    assert.deepEqual(await snapshot(), first);
    const samples = getSampleProblems();
    await Problem.updateOne({ _id: samples[0]._id }, { $set: { title: "My edited title", description: "My text", testCases: [] } });
    await Problem.create({ _id: randomUUID(), title: samples[1].title });
    const edited = await snapshot();
    assert.deepEqual(await seedSampleProblems(), { inserted: 0, preserved: 2 });
    assert.deepEqual(await snapshot(), edited);
    await Problem.deleteOne({ _id: samples[1]._id });
    assert.deepEqual(await seedSampleProblems(), { inserted: 1, preserved: 1 });
    assert.deepEqual(await snapshot(), edited);
    const uri = new URL(process.env.TEST_MONGODB_URI);
    uri.pathname = "/" + dbName;
    const run = promisify(execFile);
    const result = await run(process.execPath, ["scripts/seed-problems.js"], {
      cwd: require("node:path").join(__dirname, ".."),
      env: { ...process.env, MONGODB_URI: uri.toString() }, timeout: 15000
    });
    assert.match(result.stdout, /0 inserted; 2 existing records preserved/);
    assert.deepEqual(await snapshot(), edited);
    await mongoose.disconnect();
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    assert.deepEqual(await snapshot(), edited);
    const app = require("../services/problem-service/src/app");
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const path of ["/api/v1/problems", `/api/v1/problems/${samples[1]._id}?select=+testCases`]) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      const body = await response.json();
      const records = Array.isArray(body.data) ? body.data : [body.data];
      for (const item of records) assert.ok(!Object.hasOwn(item, "testCases"));
    }
    const judging = base + `/internal/v1/problems/${samples[1]._id}/judging`;
    assert.equal((await fetch(judging)).status, 401);
    const response = await fetch(judging, { headers: { "x-service-key": process.env.EVALUATOR_API_KEY } });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data.testCases, samples[1].testCases);
    assert.equal(body.data.timeLimitMs, 2000);
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    if (mongoose.connection.readyState === 1) {
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
    if (previousKey === undefined) delete process.env.EVALUATOR_API_KEY;
    else process.env.EVALUATOR_API_KEY = previousKey;
  }
});
