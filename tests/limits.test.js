const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const Problem = require("../services/problem-service/src/models/problem.model");
const { isValidTimeLimit, isValidMemoryLimit } = require("../services/problem-service/src/validators/limits.validator");

test("limit validators accept integer boundaries and reject coercion", () => {
  for (const value of [100, 2000, 10000]) assert.equal(isValidTimeLimit(value), true);
  for (const value of [16, 256, 1024]) assert.equal(isValidMemoryLimit(value), true);
  for (const value of [undefined, null, "2000", true, [], {}, NaN, Infinity, 99, 10001, 100.5]) {
    assert.equal(isValidTimeLimit(value), false);
  }
  for (const value of [undefined, null, "256", false, [], {}, NaN, Infinity, 15, 1025, 16.5]) {
    assert.equal(isValidMemoryLimit(value), false);
  }
});

test("limit schema supplies defaults and rejects out-of-range/decimal/null values", async () => {
  const doc = new Problem({ title: "Defaults" });
  await doc.validate();
  assert.equal(doc.timeLimitMs, 2000);
  assert.equal(doc.memoryLimitMb, 256);
  for (const values of [{ timeLimitMs: 100, memoryLimitMb: 16 }, { timeLimitMs: 10000, memoryLimitMb: 1024 }]) {
    await new Problem({ title: "Boundary", ...values }).validate();
  }
  for (const values of [{ timeLimitMs: 99 }, { timeLimitMs: 10001 }, { timeLimitMs: 100.5 },
    { timeLimitMs: null }, { memoryLimitMb: 15 }, { memoryLimitMb: 1025 },
    { memoryLimitMb: 16.5 }, { memoryLimitMb: null }]) {
    await assert.rejects(new Problem({ title: "Invalid", ...values }).validate());
  }
});

test("MongoDB integration: limit creation, protected editing, judging data and persistence", {
  skip: !process.env.TEST_MONGODB_URI
}, async () => {
  const dbName = "codearena_limits_check_" + randomUUID().replaceAll("-", "");
  const oldAdmin = process.env.ADMIN_API_KEY;
  const oldEvaluator = process.env.EVALUATOR_API_KEY;
  process.env.ADMIN_API_KEY = randomUUID();
  process.env.EVALUATOR_API_KEY = randomUUID();
  const admin = { "x-admin-key": process.env.ADMIN_API_KEY };
  const evaluator = { "x-service-key": process.env.EVALUATOR_API_KEY };
  const app = require("../services/problem-service/src/app");
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (path, method = "GET", body, headers = {}) => fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const create = async (body) => {
      const response = await request("/api/v1/problems", "POST", body, admin);
      assert.equal(response.status, 201);
      return (await response.json()).data;
    };
    const defaults = await create({ title: "Defaults" });
    assert.equal(defaults.timeLimitMs, 2000);
    assert.equal(defaults.memoryLimitMb, 256);
    for (const limits of [{ timeLimitMs: 100, memoryLimitMb: 16 }, { timeLimitMs: 10000, memoryLimitMb: 1024 }]) {
      const created = await create({ title: "Boundary", ...limits });
      assert.equal(created.timeLimitMs, limits.timeLimitMs);
      assert.equal(created.memoryLimitMb, limits.memoryLimitMb);
    }
    const problem = await create({ title: "Preserve me", difficulty: "Hard", description: "Description",
      inputFormat: "Input", outputFormat: "Output", constraints: "Rules", examples: [{ input: "2 3\n", output: "5\n" }],
      timeLimitMs: 3000, memoryLimitMb: 128 });
    const path = `/api/v1/problems/${problem.id}/limits`;
    const cases = [{ input: "SECRET", expectedOutput: "SECRET", hidden: true }];
    assert.equal((await request(`/api/v1/admin/problems/${problem.id}/test-cases`, "PUT", { testCases: cases }, admin)).status, 200);
    assert.equal((await request(path, "PATCH", { timeLimitMs: 1000, memoryLimitMb: 64 })).status, 401);
    assert.equal((await request(path, "PATCH", { timeLimitMs: 1000, memoryLimitMb: 64 }, evaluator)).status, 401);
    const invalid = [{}, { timeLimitMs: 1000 }, { memoryLimitMb: 64 }, { timeLimitMs: "2000", memoryLimitMb: 256 },
      { timeLimitMs: null, memoryLimitMb: 256 }, { timeLimitMs: 99, memoryLimitMb: 256 },
      { timeLimitMs: 10001, memoryLimitMb: 256 }, { timeLimitMs: 100.5, memoryLimitMb: 256 },
      { timeLimitMs: 1000, memoryLimitMb: null }, { timeLimitMs: 1000, memoryLimitMb: "256" },
      { timeLimitMs: 1000, memoryLimitMb: 15 }, { timeLimitMs: 1000, memoryLimitMb: 1025 },
      { timeLimitMs: 1000, memoryLimitMb: 16.5 }];
    for (const body of invalid) {
      const before = await Problem.collection.find({}).sort({ _id: 1 }).toArray();
      const response = await request(path, "PATCH", body, admin);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).success, false);
      assert.deepEqual(await Problem.collection.find({}).sort({ _id: 1 }).toArray(), before);
    }
    for (const limits of invalid.filter((item) => Object.hasOwn(item, "timeLimitMs") && Object.hasOwn(item, "memoryLimitMb"))) {
      const before = await Problem.collection.find({}).sort({ _id: 1 }).toArray();
      assert.equal((await request("/api/v1/problems", "POST", { title: "Invalid", ...limits }, admin)).status, 400);
      assert.deepEqual(await Problem.collection.find({}).sort({ _id: 1 }).toArray(), before);
    }
    const response = await request(path, "PATCH", { timeLimitMs: 4000, memoryLimitMb: 512,
      title: "Ignored", difficulty: "Easy", testCases: [] }, admin);
    assert.equal(response.status, 200);
    const updated = (await response.json()).data;
    assert.deepEqual(updated, { ...problem, timeLimitMs: 4000, memoryLimitMb: 512 });
    assert.ok(!Object.hasOwn(updated, "testCases"));
    assert.deepEqual((await Problem.findById(problem.id).select("+testCases")).testCases.toObject(), cases);
    // Update validators also protect the repository against bypassing the controller.
    const { editProblemLimits } = require("../services/problem-service/src/services/problem.service");
    await assert.rejects(editProblemLimits(problem.id, { timeLimitMs: 100.5, memoryLimitMb: 256 }));
    assert.equal((await Problem.findById(problem.id)).timeLimitMs, 4000);
    assert.equal((await request("/api/v1/problems/missing/limits", "PATCH", { timeLimitMs: 1000, memoryLimitMb: 64 }, admin)).status, 404);
    await Problem.collection.insertOne({ _id: "legacy-check", title: "Legacy", difficulty: "Easy" });
    const legacy = (await (await request("/api/v1/problems/legacy-check")).json()).data;
    assert.equal(legacy.timeLimitMs, 2000);
    assert.equal(legacy.memoryLimitMb, 256);
    await mongoose.disconnect();
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    const persisted = (await (await request(`/api/v1/problems/${problem.id}`)).json()).data;
    assert.deepEqual(persisted, updated);
    const judging = await request(`/internal/v1/problems/${problem.id}/judging`, "GET", undefined, evaluator);
    assert.equal(judging.status, 200);
    assert.deepEqual((await judging.json()).data, {
      problemId: problem.id, timeLimitMs: 4000, memoryLimitMb: 512,
      languageConfigs: problem.languageConfigs, testCases: cases
    });
    const listing = (await (await request("/api/v1/problems")).json()).data;
    assert.deepEqual(listing.find((item) => item.id === problem.id), updated);
    const titleEdit = await request(`/api/v1/problems/${problem.id}`, "PATCH", { title: "New title" }, admin);
    assert.equal(titleEdit.status, 200);
    const titleData = (await titleEdit.json()).data;
    assert.equal(titleData.timeLimitMs, 4000);
    assert.equal(titleData.memoryLimitMb, 512);
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    if (mongoose.connection.readyState === 1) {
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
    if (oldAdmin === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = oldAdmin;
    if (oldEvaluator === undefined) delete process.env.EVALUATOR_API_KEY; else process.env.EVALUATOR_API_KEY = oldEvaluator;
  }
});
