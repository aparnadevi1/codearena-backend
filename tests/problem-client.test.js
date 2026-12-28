const assert = require("node:assert/strict");
const { test } = require("node:test");
const http = require("node:http");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { getProblemServiceConfig } = require("../services/submission-service/src/config/problem-service.config");
const { fetchProblem } = require("../services/submission-service/src/clients/problem.client");
const { ProblemServiceError } = require("../services/submission-service/src/errors/problem-service.error");
const { startProblemStub } = require("./fixtures/problem-http-server");
const { isValidLanguageConfigs } = require("../shared/validators/language-configs.validator");

const problemId = "11111111-1111-4111-8111-111111111111";

async function withServer(handler, run, timeout = "5000") {
  const previousUrl = process.env.PROBLEM_SERVICE_URL;
  const previousTimeout = process.env.PROBLEM_SERVICE_TIMEOUT_MS;
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env.PROBLEM_SERVICE_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.PROBLEM_SERVICE_TIMEOUT_MS = timeout;
  try {
    await run(server);
  } finally {
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    if (previousUrl === undefined) delete process.env.PROBLEM_SERVICE_URL; else process.env.PROBLEM_SERVICE_URL = previousUrl;
    if (previousTimeout === undefined) delete process.env.PROBLEM_SERVICE_TIMEOUT_MS; else process.env.PROBLEM_SERVICE_TIMEOUT_MS = previousTimeout;
  }
}

function dependencyError(status) {
  return (error) => error instanceof ProblemServiceError && error.statusCode === status &&
    error.message === (status === 404 ? "Problem not found" : "Problem service is unavailable");
}

test("problem-client configuration validates origins and bounded timeouts", () => {
  assert.deepEqual(getProblemServiceConfig({}), { baseUrl: "http://127.0.0.1:4101", timeoutMs: 5000 });
  assert.deepEqual(getProblemServiceConfig({ PROBLEM_SERVICE_URL: "https://example.com/", PROBLEM_SERVICE_TIMEOUT_MS: "100" }), {
    baseUrl: "https://example.com", timeoutMs: 100
  });
  assert.equal(getProblemServiceConfig({ PROBLEM_SERVICE_TIMEOUT_MS: "10000" }).timeoutMs, 10000);
  for (const value of ["invalid", "ftp://example.com", "http://user:password@example.com", "http://example.com/path", "http://example.com/?x=1", "http://example.com/#fragment"]) {
    assert.throws(() => getProblemServiceConfig({ PROBLEM_SERVICE_URL: value }), /PROBLEM_SERVICE_URL/);
  }
  for (const value of ["99", "10001", "1.5", "text", "Infinity"]) {
    assert.throws(() => getProblemServiceConfig({ PROBLEM_SERVICE_TIMEOUT_MS: value }), /PROBLEM_SERVICE_TIMEOUT_MS/);
  }
});

test("problem client sends a public ID-only GET without forwarding admin credentials", async () => {
  const oldUrl = process.env.PROBLEM_SERVICE_URL;
  const oldTimeout = process.env.PROBLEM_SERVICE_TIMEOUT_MS;
  const oldAdmin = process.env.ADMIN_API_KEY;
  const upstream = await startProblemStub(problemId);
  try {
    process.env.PROBLEM_SERVICE_URL = upstream.url;
    process.env.PROBLEM_SERVICE_TIMEOUT_MS = "5000";
    process.env.ADMIN_API_KEY = randomUUID();
    assert.deepEqual(await fetchProblem(problemId), { id: problemId, allowedLanguages: ["python", "cpp", "java"] });
    assert.equal(upstream.requests.length, 1);
    assert.equal(upstream.requests[0].method, "GET");
    assert.equal(upstream.requests[0].url, `/api/v1/problems/${problemId}`);
    assert.equal(upstream.requests[0].headers["x-admin-key"], undefined);
    assert.equal(upstream.requests[0].headers.authorization, undefined);
    assert.equal(upstream.requests[0].headers["content-length"], undefined);
    await assert.rejects(fetchProblem("../other"), TypeError);
    assert.equal(upstream.requests.length, 1);
  } finally {
    await new Promise((resolve) => { upstream.server.close(resolve); upstream.server.closeAllConnections(); });
    if (oldUrl === undefined) delete process.env.PROBLEM_SERVICE_URL; else process.env.PROBLEM_SERVICE_URL = oldUrl;
    if (oldTimeout === undefined) delete process.env.PROBLEM_SERVICE_TIMEOUT_MS; else process.env.PROBLEM_SERVICE_TIMEOUT_MS = oldTimeout;
    if (oldAdmin === undefined) delete process.env.ADMIN_API_KEY; else process.env.ADMIN_API_KEY = oldAdmin;
  }
});

test("problem client maps missing problems and rejects upstream errors, redirects and invalid payloads", async () => {
  let status = 404;
  let body = "not found";
  let requests = 0;
  await withServer((req, res) => {
    requests += 1;
    res.statusCode = status;
    if (status === 302) res.setHeader("Location", "/redirect-target");
    res.end(body);
  }, async () => {
    await assert.rejects(fetchProblem(problemId), dependencyError(404));
    for (status of [401, 429, 500, 503, 302]) {
      const before = requests;
      await assert.rejects(fetchProblem(problemId), dependencyError(503));
      assert.equal(requests, before + 1);
    }
    status = 200;
    for (const value of ["invalid JSON", "null", "{}", JSON.stringify({ success: false, data: { id: problemId } }),
      JSON.stringify({ success: true, data: [] }), JSON.stringify({ success: true, data: { id: randomUUID() } })]) {
      body = value;
      await assert.rejects(fetchProblem(problemId), dependencyError(503));
    }
    body = JSON.stringify({ success: true, data: { id: problemId, languageConfigs: [{ language: "python", starterCode: "" }] } });
    for (status of [201, 202]) await assert.rejects(fetchProblem(problemId), dependencyError(503));
  });
});

test("problem-client deadline covers both response headers and unfinished JSON bodies", async () => {
  for (const sendHeaders of [false, true]) {
    await withServer((req, res) => {
      if (sendHeaders) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.write('{"success":true,');
      }
    }, async () => { await assert.rejects(fetchProblem(problemId), dependencyError(503)); }, "100");
  }
});

test("problem client validates authoritative language metadata and returns only allowed names", async () => {
  let languageConfigs;
  assert.equal(isValidLanguageConfigs(Array(1)), false);
  await withServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ success: true, data: { id: problemId, languageConfigs } }));
  }, async () => {
    for (const invalid of [undefined, null, [], "python", {}, [null], [[]], ["python"],
      [{ language: "python" }], [{ language: "python", starterCode: 1 }],
      [{ language: "Python", starterCode: "" }], [{ language: "rust", starterCode: "" }],
      [{ language: "python", starterCode: "a".repeat(20001) }],
      [{ language: "python", starterCode: "" }, { language: "python", starterCode: "" }],
      Array.from({ length: 4 }, () => ({ language: "python", starterCode: "" }))]) {
      languageConfigs = invalid;
      await assert.rejects(fetchProblem(problemId), dependencyError(503));
    }
    for (const names of [["python"], ["java", "cpp"], ["cpp", "python", "java"]]) {
      languageConfigs = names.map((language) => ({ language, starterCode: "private starter text", extra: "ignored" }));
      assert.deepEqual(await fetchProblem(problemId), { id: problemId, allowedLanguages: names });
    }
  });
});

test("problem client returns a safe dependency error after connection refusal", async () => {
  await withServer((req, res) => res.end(), async (server) => {
    await new Promise((resolve) => server.close(resolve));
    await assert.rejects(fetchProblem(problemId), dependencyError(503));
  });
});
