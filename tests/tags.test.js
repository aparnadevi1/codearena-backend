const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const Problem = require("../services/problem-service/src/models/problem.model");
const { isValidTag, isValidTags } = require("../services/problem-service/src/validators/tags.validator");

test("tag validation enforces slug syntax, exact boundaries, uniqueness and array types", () => {
  for (const value of ["arrays", "dynamic-programming", "2d-arrays", "a".repeat(30)]) {
    assert.equal(isValidTag(value), true);
  }
  const invalidTags = ["", "Arrays", " arrays", "arrays ", "arrays\n", "two words", "a_b", "-a", "a-", "a--b", "తెలుగు", "a".repeat(31), 42, null, {}, []];
  for (const value of invalidTags) {
    assert.equal(isValidTag(value), false);
    assert.equal(isValidTags([value]), false);
  }
  assert.equal(isValidTags([]), true);
  assert.equal(isValidTags(Array.from({ length: 10 }, (_, index) => "tag-" + index)), true);
  for (const value of [undefined, null, "arrays", 42, {}, ["arrays", "arrays"], Array(1), Array.from({ length: 11 }, (_, index) => "tag-" + index)]) {
    assert.equal(isValidTags(value), false);
  }
});

test("tag schema supplies independent defaults and rejects coercion and invalid lists", async () => {
  const first = new Problem({ title: "First" });
  const second = new Problem({ title: "Second" });
  assert.deepEqual(first.tags.toObject(), []);
  first.tags.push("arrays");
  assert.deepEqual(second.tags.toObject(), []);
  await first.validate();
  await new Problem({ title: "Boundary", tags: Array.from({ length: 10 }, (_, index) => "a".repeat(28) + index) }).validate();
  for (const tags of [null, "arrays", [42], [true], [null], ["Arrays"], ["arrays\n"], ["arrays", "arrays"], ["a".repeat(31)], Array.from({ length: 11 }, (_, index) => "tag-" + index)]) {
    await assert.rejects(new Problem({ title: "Invalid", tags }).validate());
  }
});

test("invalid tag query values return 400 without a database connection", async () => {
  const app = require("../services/problem-service/src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/v1/problems`;
    for (const query of ["?tag=", "?tag=Arrays", "?tag=a&tag=b", "?tag=%20arrays", "?tag=arrays%0A", "?tag=%24ne", "?tag=" + "a".repeat(31)]) {
      const response = await fetch(base + query);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).data, null);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test("MongoDB integration: tag creation, replacement, clearing, filtering, isolation and persistence", {
  skip: !process.env.TEST_MONGODB_URI
}, async () => {
  const dbName = "codearena_tags_check_" + randomUUID().replaceAll("-", "");
  const oldAdmin = process.env.ADMIN_API_KEY;
  const oldEvaluator = process.env.EVALUATOR_API_KEY;
  process.env.ADMIN_API_KEY = randomUUID();
  process.env.EVALUATOR_API_KEY = randomUUID();
  const admin = { "x-admin-key": process.env.ADMIN_API_KEY };
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    const app = require("../services/problem-service/src/app");
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (path, method = "GET", body, headers = admin) => fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const create = async (body) => {
      const response = await request("/api/v1/problems", "POST", body);
      assert.equal(response.status, 201);
      return (await response.json()).data;
    };
    assert.deepEqual((await create({ title: "Default tags" })).tags, []);
    const problem = await create({ title: "Sum arrays", difficulty: "Easy", tags: ["arrays", "math"] });
    assert.deepEqual(problem.tags, ["arrays", "math"]);
    await create({ title: "Sum strings", difficulty: "Hard", tags: ["strings", "math"] });
    const boundary = await create({ title: "Boundary", tags: Array.from({ length: 10 }, (_, index) => "a".repeat(29) + index) });
    assert.equal(boundary.tags.length, 10);
    await Problem.updateOne({ _id: problem.id }, { $set: { testCases: [{ input: "SECRET", expectedOutput: "SECRET", hidden: true }] } });
    const original = await Problem.collection.findOne({ _id: problem.id });
    const path = `/api/v1/problems/${problem.id}/tags`;
    for (const headers of [{}, { "x-admin-key": "wrong" }, { "x-service-key": process.env.EVALUATOR_API_KEY }]) {
      assert.equal((await request(path, "PATCH", { tags: ["strings"] }, headers)).status, 401);
    }
    const snapshot = () => Problem.collection.find({}).sort({ _id: 1 }).toArray();
    const beforeInvalid = await snapshot();
    for (const tags of [null, "arrays", [1], [true], [{}], [null], ["Arrays"], ["a", "a"], ["a".repeat(31)], Array.from({ length: 11 }, (_, index) => "tag-" + index)]) {
      assert.equal((await request(path, "PATCH", { tags })).status, 400);
      assert.equal((await request("/api/v1/problems", "POST", { title: "Invalid", tags })).status, 400);
      assert.deepEqual(await snapshot(), beforeInvalid);
    }
    assert.equal((await request(path, "PATCH", {})).status, 400);
    assert.deepEqual(await snapshot(), beforeInvalid);
    const list = async (query) => {
      const response = await request("/api/v1/problems" + query, "GET", undefined, {});
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.ok(!JSON.stringify(body).includes("SECRET"));
      return body;
    };
    assert.equal((await list("?tag=math")).pagination.total, 2);
    const combined = await list("?tag=math&search=sum&difficulty=Easy&limit=1");
    assert.deepEqual(combined.data.map((item) => item.id), [problem.id]);
    assert.deepEqual(combined.pagination, { page: 1, limit: 1, total: 1, totalPages: 1 });
    const mathFirst = await list("?tag=math&limit=1");
    const mathSecond = await list("?tag=math&limit=1&page=2");
    assert.equal(new Set([...mathFirst.data, ...mathSecond.data].map((item) => item.id)).size, 2);
    assert.equal(mathSecond.pagination.totalPages, 2);
    assert.deepEqual((await list("?tag=nonexistent")).pagination, { page: 1, limit: 20, total: 0, totalPages: 0 });
    assert.equal((await list("?tag=mat")).pagination.total, 0);
    const response = await request(path, "PATCH", { tags: ["strings"], title: "Ignored", difficulty: "Hard", testCases: [] });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { ...problem, tags: ["strings"] });
    assert.deepEqual(await Problem.collection.findOne({ _id: problem.id }), { ...original, tags: ["strings"] });
    assert.equal((await list("?tag=arrays")).pagination.total, 0);
    const cleared = await request(path, "PATCH", { tags: [] });
    assert.equal(cleared.status, 200);
    assert.deepEqual((await cleared.json()).data.tags, []);
    assert.equal((await request("/api/v1/problems/missing/tags", "PATCH", { tags: [] })).status, 404);
    assert.equal((await request("/api/v1/problems/missing/tags", "PATCH", {})).status, 400);
    const { editProblemTags } = require("../services/problem-service/src/services/problem.service");
    await assert.rejects(editProblemTags(problem.id, ["a", "a"]));
    await assert.rejects(editProblemTags(problem.id, [42]));
    assert.deepEqual(await Problem.collection.findOne({ _id: problem.id }), { ...original, tags: [] });
    await Problem.collection.insertOne({ _id: "legacy", title: "Legacy", difficulty: "Easy" });
    const legacy = await request("/api/v1/problems/legacy");
    assert.deepEqual((await legacy.json()).data.tags, []);
    await request(path, "PATCH", { tags: ["dynamic-programming", "strings"] });
    await mongoose.disconnect();
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    const persisted = await request(`/api/v1/problems/${problem.id}`);
    assert.deepEqual((await persisted.json()).data.tags, ["dynamic-programming", "strings"]);
    assert.deepEqual(await Problem.collection.findOne({ _id: problem.id }), { ...original, tags: ["dynamic-programming", "strings"] });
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
