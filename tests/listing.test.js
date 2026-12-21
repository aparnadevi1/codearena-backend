const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const Problem = require("../services/problem-service/src/models/problem.model");
const { parseListQuery, escapeSearchText } = require("../services/problem-service/src/validators/list-query.validator");

test("listing query parser validates bounds/types and escapes literal search text", () => {
  assert.deepEqual(parseListQuery({}), { page: 1, limit: 20, search: "" });
  assert.deepEqual(parseListQuery({ page: "10000", limit: "100", search: "  Sum  " }), {
    page: 10000, limit: 100, search: "Sum"
  });
  assert.equal(parseListQuery({ search: "a".repeat(100) }).search.length, 100);
  for (const page of ["", "0", "-1", "1.5", "1e2", "01", "10001", "9007199254740993", " 1", ["1", "2"], {}, 1, null]) {
    assert.equal(parseListQuery({ page }), undefined);
  }
  for (const limit of ["", "0", "101", "2.5", ["1", "2"], {}, 1, null]) {
    assert.equal(parseListQuery({ limit }), undefined);
  }
  for (const search of [["a", "b"], {}, null, 42, "a".repeat(101)]) {
    assert.equal(parseListQuery({ search }), undefined);
  }
  const special = ".*+?^${}()|[]\\";
  assert.equal(new RegExp("^" + escapeSearchText(special) + "$", "i").test(special), true);
  assert.equal(new RegExp(escapeSearchText("a+b"), "i").test("aaab"), false);
});

test("invalid HTTP queries return JSON 400 before database access", async () => {
  const app = require("../services/problem-service/src/app");
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/v1/problems`;
    for (const query of ["?page=0", "?page=1.5", "?page=1&page=2", "?limit=101", "?limit=",
      "?search=a&search=b", "?search=" + "a".repeat(101), "?difficulty=invalid", "?difficulty=Easy&difficulty=Hard"]) {
      const response = await fetch(base + query);
      assert.equal(response.status, 400, query);
      const body = await response.json();
      assert.equal(body.success, false);
      assert.equal(body.data, null);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test("MongoDB integration: page boundaries, literal search, combined filters and public isolation", {
  skip: !process.env.TEST_MONGODB_URI
}, async () => {
  const dbName = "codearena_listing_check_" + randomUUID().replaceAll("-", "");
  const app = require("../services/problem-service/src/app");
  let server;
  try {
    await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 5000 });
    const records = Array.from({ length: 25 }, (_, index) => ({
      _id: "problem-" + String(index).padStart(2, "0"), title: "Sum example " + index,
      difficulty: index % 2 === 0 ? "Easy" : "Hard",
      testCases: [{ input: "SECRET INPUT", expectedOutput: "SECRET OUTPUT", hidden: true }]
    }));
    records.push(
      { _id: "special-1", title: "Literal a+b", difficulty: "Easy" },
      { _id: "special-2", title: "Literal (value)", difficulty: "Medium" },
      { _id: "special-3", title: "Literal .* marker", difficulty: "Hard" },
      { _id: "special-4", title: "తెలుగు problem", difficulty: "Easy" }
    );
    await Problem.insertMany(records);
    const before = await Problem.collection.find({}).sort({ _id: 1 }).toArray();
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/v1/problems`;
    const get = async (query = "") => {
      const response = await fetch(base + query);
      assert.equal(response.status, 200, query);
      const body = await response.json();
      assert.equal(body.success, true);
      assert.equal(body.message, "Problems fetched successfully");
      assert.ok(!JSON.stringify(body).includes("SECRET"));
      for (const item of body.data) assert.ok(!Object.hasOwn(item, "testCases"));
      return body;
    };
    const first = await get();
    assert.equal(first.data.length, 20);
    assert.deepEqual(first.data.map((item) => item.id), records.slice(0, 20).map((item) => item._id));
    assert.deepEqual(first.pagination, { page: 1, limit: 20, total: 29, totalPages: 2 });
    const second = await get("?page=2");
    assert.equal(second.data.length, 9);
    assert.equal(new Set([...first.data, ...second.data].map((item) => item.id)).size, 29);
    assert.deepEqual((await get()).data, first.data);
    const small = await get("?page=2&limit=5");
    assert.deepEqual(small.data.map((item) => item.id), records.slice(5, 10).map((item) => item._id));
    assert.deepEqual(small.pagination, { page: 2, limit: 5, total: 29, totalPages: 6 });
    assert.equal((await get("?limit=100")).data.length, 29);
    assert.equal((await get("?page=10000&limit=100")).data.length, 0);
    const beyond = await get("?page=30&limit=1");
    assert.deepEqual(beyond.data, []);
    assert.deepEqual(beyond.pagination, { page: 30, limit: 1, total: 29, totalPages: 29 });
    const combined = await get("?search=%20sUM%20&difficulty=Easy&page=2&limit=5");
    const matching = records.filter((item) => item.title.startsWith("Sum") && item.difficulty === "Easy");
    assert.deepEqual(combined.data.map((item) => item.id), matching.slice(5, 10).map((item) => item._id));
    assert.deepEqual(combined.pagination, { page: 2, limit: 5, total: 13, totalPages: 3 });
    for (const [search, id] of [["a+b", "special-1"], ["(value)", "special-2"], [".*", "special-3"], ["తెలుగు", "special-4"]]) {
      const result = await get("?search=" + encodeURIComponent(search));
      assert.deepEqual(result.data.map((item) => item.id), [id]);
      assert.equal(result.pagination.total, 1);
    }
    const none = await get("?search=does-not-exist");
    assert.deepEqual(none.data, []);
    assert.deepEqual(none.pagination, { page: 1, limit: 20, total: 0, totalPages: 0 });
    assert.equal((await get("?search=Sum&difficulty=Medium")).pagination.total, 0);
    assert.deepEqual((await get("?search=%20%20")).data, first.data);
    // Only title is searched, never descriptions or hidden case contents.
    assert.equal((await get("?search=SECRET")).pagination.total, 0);
    assert.deepEqual(await Problem.collection.find({}).sort({ _id: 1 }).toArray(), before);
  } finally {
    if (server) { server.close(); server.closeAllConnections(); }
    if (mongoose.connection.readyState === 1) {
      assert.equal(mongoose.connection.name, dbName);
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
  }
});
