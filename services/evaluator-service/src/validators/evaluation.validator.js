const { parseSubmissionInput, isValidUuid } = require("../../../../shared/validators/submission-input.validator");
const { isValidLanguageConfigs } = require("../../../../shared/validators/language-configs.validator");
const { isValidTestCases } = require("../../../../shared/validators/test-cases.validator");
const { isValidTimeLimit, isValidMemoryLimit } = require("../../../../shared/validators/execution-limits.validator");
const { EVALUATION_JOB_NAME } = require("../../../../shared/config/submission-queue");

function parseEvaluationJob(job) {
  if (job?.name !== EVALUATION_JOB_NAME) return undefined;
  const input = parseSubmissionInput(job.data);
  if (!input || !isValidUuid(job.data.submissionId) || job.id !== job.data.submissionId) return undefined;
  return { submissionId: job.data.submissionId, ...input };
}

function isValidJudgingData(data, problemId) {
  return Boolean(data && !Array.isArray(data) && data.problemId === problemId &&
    isValidTimeLimit(data.timeLimitMs) && isValidMemoryLimit(data.memoryLimitMb) &&
    isValidLanguageConfigs(data.languageConfigs) && isValidTestCases(data.testCases) && data.testCases.length > 0);
}

module.exports = { parseEvaluationJob, isValidJudgingData };
