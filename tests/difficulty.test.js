const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const Problem = require("../services/problem-service/src/models/problem.model");
const { isValidDifficulty } = require("../services/problem-service/src/validators/problem.validator");

test("difficulty validation accepts only the exact supported values", () => {
  for (const value of ["Easy", "Medium", "Hard"]) assert.equal(isValidDifficulty(value), true);
  for (const value of [undefined, null, "", "easy", "Hard ", "Expert", 1, true, [], {}, { $ne: "Easy" }]) {
    assert.equal(isValidDifficulty(value), false);
  }
});

test("MongoDB integration: difficulty editing, authorization, field preservation, filtering and persistence", {
  skip: !process.env.TEST_MONGODB_URI
}, async () => {
  const dbName = "codearena_difficulty_check_" + randomUUID().replaceAll("-", "");
  const oldAdmin = process.env.ADMIN_API_KEY;
  const oldEvaluator = process.env.EVALUATOR_API_KEY;
  process.env.ADMIN_API_KEY = randomUUID();
  process.env.EVALUATOR_API_KEY = randomUUID();
  const admin = { "x-admin-key": process.env.ADMIN_API_KEY };
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    const { getSampleProblems } = require("../services/problem-service/src/data/sample-problems");
    const sample = getSampleProblems()[0];
    await Problem.create(sample);
    const original = await Problem.collection.findOne({ _id: sample._id });
    const app = require("../services/problem-service/src/app");
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/v1/problems`;
    const path = base + `/${sample._id}/difficulty`;
    const patch = (url, body, headers = admin) => fetch(url, {
      method: "PATCH", headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body)
    });
    for (const headers of [{}, { "x-admin-key": "wrong" }, { "x-service-key": process.env.EVALUATOR_API_KEY }]) {
      assert.equal((await patch(path, { difficulty: "Hard" }, headers)).status, 401);
    }
    for (const body of [{}, null, [], { difficulty: null }, { difficulty: 42 }, { difficulty: true },
      { difficulty: [] }, { difficulty: {} }, { difficulty: "easy" }, { difficulty: "Hard " },
      { difficulty: "" }, { difficulty: "Expert" }, { difficulty: { $ne: "Easy" } }]) {
      const response = await patch(path, body);
      assert.equal(response.status, 400);
      assert.deepEqual((await response.json()).data, null);
      assert.deepEqual(await Problem.collection.findOne({ _id: sample._id }), original);
    }
    for (const difficulty of ["Hard", "Medium", "Easy", "Easy"]) {
      const response = await patch(path, { difficulty, title: "Ignored", testCases: [], timeLimitMs: 100 });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.success, true);
      assert.equal(body.data.difficulty, difficulty);
      assert.equal(body.data.id, sample._id);
      assert.ok(!Object.hasOwn(body.data, "testCases"));
      assert.deepEqual(await Problem.collection.findOne({ _id: sample._id }), { ...original, difficulty });
      const matching = await (await fetch(base + "?difficulty=" + difficulty)).json();
      assert.deepEqual(matching.data.map((item) => item.id), [sample._id]);
      const other = difficulty === "Hard" ? "Easy" : "Hard";
      assert.equal((await (await fetch(base + "?difficulty=" + other)).json()).pagination.total, 0);
    }
    assert.equal((await patch(base + "/missing/difficulty", { difficulty: "Hard" })).status, 404);
    assert.equal((await patch(base + "/missing/difficulty", {})).status, 400);
    const { editProblemDifficulty } = require("../services/problem-service/src/services/problem.service");
    await assert.rejects(editProblemDifficulty(sample._id, "Expert"));
    assert.deepEqual(await Problem.collection.findOne({ _id: sample._id }), original);
    await patch(path, { difficulty: "Hard" });
    await mongoose.disconnect();
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    const persisted = await (await fetch(base + "/" + sample._id)).json();
    assert.equal(persisted.data.difficulty, "Hard");
    assert.deepEqual(await Problem.collection.findOne({ _id: sample._id }), { ...original, difficulty: "Hard" });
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
