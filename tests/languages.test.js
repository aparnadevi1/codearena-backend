const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const Problem = require("../services/problem-service/src/models/problem.model");
const { isValidLanguageConfigs } = require("../services/problem-service/src/validators/languages.validator");
const { defaultLanguageConfigs } = require("../services/problem-service/src/config/languages.config");

test("language validation enforces supported unique names and exact starter-code limits", () => {
  assert.equal(isValidLanguageConfigs(defaultLanguageConfigs()), true);
  assert.equal(isValidLanguageConfigs([{ language: "python", starterCode: "  print(1)\n" }]), true);
  assert.equal(isValidLanguageConfigs([{ language: "cpp", starterCode: "a".repeat(20000) }]), true);
  for (const value of [undefined, null, {}, [], [null], [[]], [{}],
    [{ language: "Python", starterCode: "" }], [{ language: "ruby", starterCode: "" }],
    [{ language: "java" }], [{ language: "java", starterCode: null }],
    [{ language: "java", starterCode: 42 }], [{ language: "cpp", starterCode: "a".repeat(20001) }],
    [{ language: "python", starterCode: "" }, { language: "python", starterCode: "different" }],
    [...defaultLanguageConfigs(), { language: "java", starterCode: "" }]]) {
    assert.equal(isValidLanguageConfigs(value), false);
  }
});

test("language schema supplies independent defaults and rejects invalid lists", async () => {
  const first = new Problem({ title: "First" });
  const second = new Problem({ title: "Second" });
  await first.validate();
  assert.deepEqual(first.languageConfigs.toObject(), defaultLanguageConfigs());
  first.languageConfigs[0].starterCode = "changed";
  assert.equal(second.languageConfigs[0].starterCode, "");
  const doc = new Problem({ title: "Code", languageConfigs: [{ language: "python", starterCode: "\n  print(1)\n " }] });
  await doc.validate();
  assert.equal(doc.languageConfigs[0].starterCode, "\n  print(1)\n ");
  assert.equal(doc.languageConfigs[0]._id, undefined);
  for (const languageConfigs of [[], null, [{ language: "ruby", starterCode: "" }],
    [{ language: "python", starterCode: "" }, { language: "python", starterCode: "" }],
    [{ language: "java", starterCode: "a".repeat(20001) }]]) {
    await assert.rejects(new Problem({ title: "Invalid", languageConfigs }).validate());
  }
});

test("MongoDB integration: language creation/replacement, auth, isolation and persistence", {
  skip: !process.env.TEST_MONGODB_URI
}, async () => {
  const dbName = "codearena_languages_check_" + randomUUID().replaceAll("-", "");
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
    const defaults = await request("/api/v1/problems", "POST", { title: "Defaults" }, admin);
    assert.equal(defaults.status, 201);
    assert.deepEqual((await defaults.json()).data.languageConfigs, defaultLanguageConfigs());
    const originalConfigs = [{ language: "python", starterCode: "\nif True:\n    print(1)\n " },
      { language: "cpp", starterCode: "int main() { return 0; }\n" }];
    const created = await request("/api/v1/problems", "POST", { title: "Preserve fields", difficulty: "Hard",
      description: "Description", inputFormat: "Input", outputFormat: "Output", constraints: "Rules",
      examples: [{ input: "2", output: "2" }], timeLimitMs: 3000, memoryLimitMb: 128,
      languageConfigs: originalConfigs.map((item) => ({ ...item, unwanted: "discard" })) }, admin);
    assert.equal(created.status, 201);
    const problem = (await created.json()).data;
    assert.deepEqual(problem.languageConfigs, originalConfigs);
    assert.deepEqual((await Problem.collection.findOne({ _id: problem.id })).languageConfigs, originalConfigs);
    const cases = [{ input: "SECRET", expectedOutput: "SECRET", hidden: true }];
    assert.equal((await request(`/api/v1/admin/problems/${problem.id}/test-cases`, "PUT", { testCases: cases }, admin)).status, 200);
    const path = `/api/v1/problems/${problem.id}/languages`;
    const replacement = [{ language: "java", starterCode: "\npublic class Main {\n}\n " }];
    assert.equal((await request(path, "PUT", { languageConfigs: replacement })).status, 401);
    assert.equal((await request(path, "PUT", { languageConfigs: replacement }, evaluator)).status, 401);
    for (const languageConfigs of [null, [], [{}], [{ language: "ruby", starterCode: "" }],
      [{ language: "python", starterCode: null }], [{ language: "java", starterCode: "a".repeat(20001) }],
      [{ language: "cpp", starterCode: "" }, { language: "cpp", starterCode: "" }]]) {
      const before = await Problem.collection.find({}).sort({ _id: 1 }).toArray();
      assert.equal((await request(path, "PUT", { languageConfigs }, admin)).status, 400);
      assert.equal((await request("/api/v1/problems", "POST", { title: "Invalid", languageConfigs }, admin)).status, 400);
      assert.deepEqual(await Problem.collection.find({}).sort({ _id: 1 }).toArray(), before);
    }
    assert.equal((await request(path, "PUT", {}, admin)).status, 400);
    const edited = await request(path, "PUT", { languageConfigs: replacement, title: "Ignored", testCases: [] }, admin);
    assert.equal(edited.status, 200);
    const updated = (await edited.json()).data;
    assert.deepEqual(updated, { ...problem, languageConfigs: replacement });
    assert.deepEqual((await Problem.findById(problem.id).select("+testCases")).testCases.toObject(), cases);
    assert.ok(!Object.hasOwn(updated, "testCases"));
    const boundary = await request(path, "PUT", { languageConfigs: [{ language: "python", starterCode: "a".repeat(20000) }] }, admin);
    assert.equal(boundary.status, 200);
    assert.equal((await request(path, "PUT", { languageConfigs: replacement }, admin)).status, 200);
    const { editProblemLanguages } = require("../services/problem-service/src/services/problem.service");
    await assert.rejects(editProblemLanguages(problem.id, []));
    assert.equal((await request("/api/v1/problems/missing/languages", "PUT", { languageConfigs: replacement }, admin)).status, 404);
    await Problem.collection.insertOne({ _id: "legacy-check", title: "Legacy", difficulty: "Easy" });
    assert.deepEqual((await (await request("/api/v1/problems/legacy-check")).json()).data.languageConfigs, defaultLanguageConfigs());
    await mongoose.disconnect();
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    assert.deepEqual((await (await request(`/api/v1/problems/${problem.id}`)).json()).data, updated);
    const judging = await request(`/internal/v1/problems/${problem.id}/judging`, "GET", undefined, evaluator);
    assert.equal(judging.status, 200);
    const judgingData = (await judging.json()).data;
    assert.deepEqual(judgingData.languageConfigs, replacement);
    assert.deepEqual(judgingData.testCases, cases);
    const listing = await request("/api/v1/problems");
    const listed = (await listing.json()).data.find((item) => item.id === problem.id);
    assert.deepEqual(listed, updated);
    assert.ok(!JSON.stringify(listed).includes("SECRET"));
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
