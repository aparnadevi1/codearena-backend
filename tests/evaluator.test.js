const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { UnrecoverableError } = require("bullmq");
const { getEvaluatorConfig } = require("../services/evaluator-service/src/config/evaluator.config");
const { parseEvaluationJob, isValidJudgingData } = require("../services/evaluator-service/src/validators/evaluation.validator");
const { fetchJudgingData } = require("../services/evaluator-service/src/clients/judging.client");
const { startJudgingStub } = require("./fixtures/judging-http-server");

const problemId = "11111111-1111-4111-8111-111111111111";
const submissionId = "22222222-2222-4222-8222-222222222222";
const payload = { submissionId, problemId, language: "python", sourceCode: "  # SOURCE_PRIVATE\nprint(5)\n" };

test("evaluator configuration requires a service key and bounded concurrency/shutdown settings", () => {
  assert.throws(() => getEvaluatorConfig({}), /EVALUATOR_API_KEY/);
  assert.throws(() => getEvaluatorConfig({ EVALUATOR_API_KEY: " " }), /EVALUATOR_API_KEY/);
  const defaults = getEvaluatorConfig({ EVALUATOR_API_KEY: "test-key" });
  assert.equal(defaults.concurrency, 1);
  assert.equal(defaults.shutdownTimeoutMs, 10000);
  for (const value of ["0", "5", "1.5", "text"]) assert.throws(() => getEvaluatorConfig({ EVALUATOR_API_KEY: "test-key", EVALUATOR_CONCURRENCY: value }), /EVALUATOR_CONCURRENCY/);
  for (const value of ["99", "60001", "1.5", "text"]) assert.throws(() => getEvaluatorConfig({ EVALUATOR_API_KEY: "test-key", EVALUATOR_SHUTDOWN_TIMEOUT_MS: value }), /SHUTDOWN_TIMEOUT/);
});

test("evaluation-job validation binds name and ID and preserves only accepted payload fields", () => {
  const job = { id: submissionId, name: "evaluate-submission", data: { ...payload, secret: "discard" } };
  assert.deepEqual(parseEvaluationJob(job), payload);
  for (const changes of [{ id: randomUUID() }, { name: "other" }, { data: null },
    { data: { ...payload, language: "ruby" } }, { data: { ...payload, sourceCode: " " } },
    { data: { ...payload, submissionId: "bad" } }, { data: { ...payload, sourceCode: "a".repeat(50001) } }]) {
    assert.equal(parseEvaluationJob({ ...job, ...changes }), undefined);
  }
  assert.equal(parseEvaluationJob(undefined), undefined);
});

test("judging metadata requires valid limits, approved languages and at least one exact test case", () => {
  const valid = { problemId, timeLimitMs: 100, memoryLimitMb: 16,
    languageConfigs: [{ language: "python", starterCode: "" }], testCases: [{ input: " \n", expectedOutput: "\t\n", hidden: true }] };
  assert.equal(isValidJudgingData(valid, problemId), true);
  assert.equal(isValidJudgingData({ ...valid, timeLimitMs: 10000, memoryLimitMb: 1024 }, problemId), true);
  for (const changes of [{ problemId: randomUUID() }, { timeLimitMs: "2000" }, { memoryLimitMb: 1 },
    { languageConfigs: [] }, { testCases: [] }, { testCases: Array(1) },
    { testCases: [{ input: 1, expectedOutput: "", hidden: false }] },
    { testCases: [{ input: "", expectedOutput: "", hidden: "true" }] }]) {
    assert.equal(isValidJudgingData({ ...valid, ...changes }, problemId), false);
  }
});

test("judging client uses the protected endpoint and safely classifies errors", async () => {
  const key = randomUUID();
  const upstream = await startJudgingStub(problemId, key);
  const config = { ...getEvaluatorConfig({ EVALUATOR_API_KEY: key }), baseUrl: upstream.url };
  try {
    const data = await fetchJudgingData(problemId, config);
    assert.equal(data.problemId, problemId);
    assert.deepEqual(data.allowedLanguages, ["python"]);
    assert.deepEqual(data.testCases, upstream.state.data.testCases);
    assert.equal(data.languageConfigs, undefined);
    assert.equal(upstream.state.requests[0].headers["x-service-key"], key);
    assert.equal(upstream.state.requests[0].headers["x-admin-key"], undefined);
    assert.equal(upstream.state.requests[0].method, "GET");
    assert.equal(upstream.state.requests[0].headers["content-length"], undefined);
    await assert.rejects(fetchJudgingData(problemId, { ...config, serviceKey: "wrong" }), (error) => !(error instanceof UnrecoverableError) && error.message === "Judging service is unavailable");
    upstream.state.status = 404;
    await assert.rejects(fetchJudgingData(problemId, config), UnrecoverableError);
    upstream.state.status = 200;
    upstream.state.invalidJson = true;
    await assert.rejects(fetchJudgingData(problemId, config), /Judging service is unavailable/);
    upstream.state.invalidJson = false;
    upstream.state.data.testCases = [];
    await assert.rejects(fetchJudgingData(problemId, config), /Judging service is unavailable/);
  } finally {
    await new Promise((resolve) => { upstream.server.close(resolve); upstream.server.closeAllConnections(); });
  }
});

test("judging-client deadline also aborts unfinished response bodies", async () => {
  const key = randomUUID();
  const upstream = await startJudgingStub(problemId, key);
  const config = { ...getEvaluatorConfig({ EVALUATOR_API_KEY: key }), baseUrl: upstream.url, timeoutMs: 100 };
  try {
    for (const sendBody of [false, true]) {
      upstream.state.hold = !sendBody;
      upstream.state.holdBody = sendBody;
      await assert.rejects(fetchJudgingData(problemId, config), /Judging service is unavailable/);
    }
  } finally {
    await new Promise((resolve) => { upstream.server.close(resolve); upstream.server.closeAllConnections(); });
  }
});
