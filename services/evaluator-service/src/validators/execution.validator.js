const { parseSubmissionInput, isValidUuid } = require("../../../../shared/validators/submission-input.validator");
const { isValidTestCases } = require("../../../../shared/validators/test-cases.validator");
const { isValidTimeLimit, isValidMemoryLimit } = require("../../../../shared/validators/execution-limits.validator");
const { EXECUTION_JOB_NAME } = require("../../../../shared/config/submission-queue");
function parseExecutionJob(job) {
  const input = parseSubmissionInput(job?.data);
  if (job?.name !== EXECUTION_JOB_NAME || !input || !isValidUuid(job.data.submissionId) || job.id !== job.data.submissionId ||
      !isValidTimeLimit(job.data.timeLimitMs) || !isValidMemoryLimit(job.data.memoryLimitMb) ||
      !isValidTestCases(job.data.testCases) || !job.data.testCases.length) return undefined;
  return { submissionId: job.id, ...input, timeLimitMs: job.data.timeLimitMs, memoryLimitMb: job.data.memoryLimitMb,
    testCases: job.data.testCases.map(({ input, expectedOutput, hidden }) => ({ input, expectedOutput, hidden })) };
}
module.exports = { parseExecutionJob };
