const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { isValidTestCases } = require("../services/problem-service/src/validators/test-case.validator");
const { requireAdmin, requireEvaluator } = require("../services/problem-service/src/middleware/access.middleware");
const Problem = require("../services/problem-service/src/models/problem.model");

test("test-case validation preserves exact data and rejects invalid input", () => {
  const valid = { input: " 2 3\n", expectedOutput: " 5 \n", hidden: true };
  const before = structuredClone(valid);
  assert.equal(isValidTestCases([]), true);
  assert.equal(isValidTestCases([valid]), true);
  assert.deepEqual(valid, before);
  assert.equal(isValidTestCases(Array.from({ length: 100 }, () => valid)), true);
  assert.equal(isValidTestCases(Array.from({ length: 101 }, () => valid)), false);
  assert.equal(isValidTestCases([{ input: "", expectedOutput: "", hidden: false }]), true);
  for (const value of [null, {}, "text", [null], [[]], [{}], [{ ...valid, input: 1 }],
    [{ ...valid, expectedOutput: null }], [{ ...valid, hidden: "true" }],
    [{ ...valid, hidden: undefined }], [{ ...valid, input: "a".repeat(10001) }]]) {
    assert.equal(isValidTestCases(value), false);
  }
  assert.equal(isValidTestCases([{ ...valid, input: "a".repeat(10000), expectedOutput: "b".repeat(10000) }]), true);
});

test("access checks fail closed and isolate admin/evaluator keys", () => {
  const oldAdmin = process.env.ADMIN_API_KEY;
  const oldEvaluator = process.env.EVALUATOR_API_KEY;
  function invoke(middleware, headers = {}) {
    const result = {};
    const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
    middleware({ get: (name) => headers[name] }, res, () => { result.allowed = true; });
    return result;
  }
  try {
    delete process.env.ADMIN_API_KEY;
    assert.equal(invoke(requireAdmin).status, 503);
    process.env.ADMIN_API_KEY = randomUUID();
    process.env.EVALUATOR_API_KEY = randomUUID();
    assert.equal(invoke(requireAdmin).status, 401);
    assert.equal(invoke(requireAdmin, { "x-admin-key": "wrong" }).status, 401);
    assert.equal(invoke(requireAdmin, { "x-admin-key": process.env.ADMIN_API_KEY }).allowed, true);
    assert.equal(invoke(requireEvaluator, { "x-service-key": process.env.ADMIN_API_KEY }).status, 401);
    assert.equal(invoke(requireEvaluator, { "x-service-key": process.env.EVALUATOR_API_KEY }).allowed, true);
  } finally {
    if (oldAdmin === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = oldAdmin;
    if (oldEvaluator === undefined) delete process.env.EVALUATOR_API_KEY; else process.env.EVALUATOR_API_KEY = oldEvaluator;
  }
});

test("schema hides cases by default and enforces count/field limits", async () => {
  assert.equal(Problem.schema.path("testCases").options.select, false);
  const doc = new Problem({ title: "Schema check", testCases: [{ input: " \n", expectedOutput: "\t\n", hidden: true }] });
  await doc.validate();
  assert.equal(doc.testCases[0].input, " \n");
  assert.equal(doc.testCases[0].expectedOutput, "\t\n");
  assert.equal(doc.testCases[0]._id, undefined);
  await assert.rejects(new Problem({ title: "Too many", testCases: Array.from({ length: 101 }, () => ({ hidden: true })) }).validate());
  await assert.rejects(new Problem({ title: "Too large", testCases: [{ hidden: true, input: "a".repeat(10001) }] }).validate());
});

test("MongoDB integration: protected cases, public isolation and persistence", {
  skip: !process.env.TEST_MONGODB_URI
}, async () => {
  const databaseName = "codearena_judging_check_" + randomUUID().replaceAll("-", "");
  const adminKey = randomUUID();
  const evaluatorKey = randomUUID();
  const oldAdmin = process.env.ADMIN_API_KEY;
  const oldEvaluator = process.env.EVALUATOR_API_KEY;
  process.env.ADMIN_API_KEY = adminKey;
  process.env.EVALUATOR_API_KEY = evaluatorKey;
  const app = require("../services/problem-service/src/app");
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = (path, method = "GET", body, headers = {}) => fetch(base + path, {
      method, headers: { "Content-Type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const admin = { "x-admin-key": adminKey };
    const evaluator = { "x-service-key": evaluatorKey };
    assert.equal((await request("/api/v1/problems", "POST", { title: "Unauthorized" })).status, 401);
    const created = await request("/api/v1/problems", "POST", { title: "Judge me", examples: [{ input: "2 3\n", output: "5\n" }] }, admin);
    assert.equal(created.status, 201);
    const problem = (await created.json()).data;
    for (const suffix of ["", "/description", "/input-format", "/output-format", "/constraints", "/examples"]) {
      assert.equal((await request(`/api/v1/problems/${problem.id}${suffix}`, "PATCH", {})).status, 401);
    }
    assert.equal((await request("/api/v1/problems/unknown/route")).status, 404);
    const casesPath = `/api/v1/admin/problems/${problem.id}/test-cases`;
    const internalPath = `/internal/v1/problems/${problem.id}/judging`;
    const cases = [{ input: " 2 3\n", expectedOutput: "5\n ", hidden: false }, { input: "SECRET INPUT", expectedOutput: "SECRET OUTPUT", hidden: true }];
    assert.equal((await request(casesPath)).status, 401);
    assert.equal((await request(internalPath)).status, 401);
    assert.equal((await request(internalPath, "GET", undefined, { "x-service-key": adminKey })).status, 401);
    const updated = await request(casesPath, "PUT", { testCases: cases.map((item) => ({ ...item, unwanted: "discard" })) }, admin);
    assert.equal(updated.status, 200);
    assert.deepEqual((await updated.json()).data, {
      problemId: problem.id, timeLimitMs: 2000, memoryLimitMb: 256,
      languageConfigs: problem.languageConfigs, testCases: cases
    });
    const adminRead = await request(casesPath, "GET", undefined, admin);
    assert.equal(adminRead.status, 200);
    assert.deepEqual((await adminRead.json()).data.testCases, cases);
    assert.deepEqual((await Problem.findById(problem.id).select("+testCases")).testCases.toObject(), cases);
    assert.equal((await Problem.findById(problem.id)).testCases, undefined);
    for (const path of ["/api/v1/problems", `/api/v1/problems/${problem.id}`, "/api/v1/problems?difficulty=Easy"]) {
      const res = await request(path);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(!text.includes("testCases") && !text.includes("SECRET"));
    }
    const publicEdit = await request(`/api/v1/problems/${problem.id}`, "PATCH", { title: "Changed", testCases: [] }, admin);
    assert.equal(publicEdit.status, 200);
    assert.ok(!(await publicEdit.text()).includes("testCases"));
    assert.deepEqual((await Problem.findById(problem.id).select("+testCases")).testCases.toObject(), cases);
    for (const body of [{}, { testCases: null }, { testCases: [{}] }, { testCases: [{ ...cases[0], hidden: "false" }] }]) {
      assert.equal((await request(casesPath, "PUT", body, admin)).status, 400);
      assert.deepEqual((await Problem.findById(problem.id).select("+testCases")).testCases.toObject(), cases);
    }
    assert.equal((await request("/api/v1/admin/problems/missing/test-cases", "PUT", { testCases: [] }, admin)).status, 404);
    assert.equal((await request("/internal/v1/problems/missing/judging", "GET", undefined, evaluator)).status, 404);
    await mongoose.disconnect();
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
    const internal = await request(internalPath, "GET", undefined, evaluator);
    assert.equal(internal.status, 200);
    assert.equal(internal.headers.get("cache-control"), "no-store");
    assert.deepEqual((await internal.json()).data.testCases, cases);
    // A supplied testCases field on public creation is never trusted or saved.
    const injected = await request("/api/v1/problems", "POST", { title: "No case injection", testCases: cases }, admin);
    assert.equal(injected.status, 201);
    const injectedProblem = (await injected.json()).data;
    assert.ok(!Object.hasOwn(injectedProblem, "testCases"));
    assert.deepEqual((await Problem.findById(injectedProblem.id).select("+testCases")).testCases.toObject(), []);
    assert.equal((await request(casesPath, "PUT", { testCases: [cases[1]] }, admin)).status, 200);
    assert.equal((await Problem.findById(problem.id).select("+testCases")).testCases.length, 1);
    assert.equal((await request(casesPath, "PUT", { testCases: [] }, admin)).status, 200);
    assert.deepEqual((await Problem.findById(problem.id).select("+testCases")).testCases.toObject(), []);
    // Real database regression check for parser rejection: raw records cannot change.
    const before = await Problem.collection.find({}).toArray();
    const oversized = await request("/api/v1/problems", "POST", { title: "Oversized", padding: "a".repeat(2097152) }, admin);
    assert.equal(oversized.status, 413);
    assert.deepEqual(await Problem.collection.find({}).toArray(), before);
    assert.equal((await request(`/api/v1/problems/${problem.id}`, "DELETE")).status, 401);
    assert.equal((await request(`/api/v1/problems/${problem.id}`, "DELETE", undefined, admin)).status, 204);
    assert.equal((await request(internalPath, "GET", undefined, evaluator)).status, 404);
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    if (mongoose.connection.readyState === 1) {
      assert.equal(mongoose.connection.name, databaseName);
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
    if (oldAdmin === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = oldAdmin;
    if (oldEvaluator === undefined) delete process.env.EVALUATOR_API_KEY; else process.env.EVALUATOR_API_KEY = oldEvaluator;
  }
});
