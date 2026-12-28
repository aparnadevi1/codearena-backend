const { UnrecoverableError } = require("bullmq");
const { getEvaluatorConfig } = require("../config/evaluator.config");
const { isValidJudgingData } = require("../validators/evaluation.validator");
const { isValidUuid } = require("../../../../shared/validators/submission-input.validator");

async function fetchJudgingData(problemId, config = getEvaluatorConfig()) {
  if (!isValidUuid(problemId)) throw new UnrecoverableError("Invalid problem ID for evaluation");
  try {
    const response = await fetch(`${config.baseUrl}/internal/v1/problems/${problemId}/judging`, {
      headers: { Accept: "application/json", "x-service-key": config.serviceKey },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(config.timeoutMs)
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 404) throw new UnrecoverableError("Problem no longer exists for evaluation");
      throw new Error("Judging service is unavailable");
    }
    const body = await response.json();
    if (body?.success !== true || !isValidJudgingData(body.data, problemId)) throw new Error("Invalid judging data");
    const data = body.data;
    return {
      problemId, timeLimitMs: data.timeLimitMs, memoryLimitMb: data.memoryLimitMb,
      allowedLanguages: data.languageConfigs.map((item) => item.language),
      testCases: data.testCases.map(({ input, expectedOutput, hidden }) => ({ input, expectedOutput, hidden }))
    };
  } catch (error) {
    if (error instanceof UnrecoverableError) throw error;
    throw new Error("Judging service is unavailable");
  }
}

module.exports = { fetchJudgingData };
