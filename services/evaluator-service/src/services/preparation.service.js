const { UnrecoverableError } = require("bullmq");
const { parseEvaluationJob } = require("../validators/evaluation.validator");
const { fetchJudgingData } = require("../clients/judging.client");
const { EXECUTION_JOB_NAME } = require("../../../../shared/config/submission-queue");

async function prepareSubmission(job, executionQueue) {
  const input = parseEvaluationJob(job);
  if (!input) throw new UnrecoverableError("Invalid evaluation job");
  const judging = await fetchJudgingData(input.problemId);
  if (!judging.allowedLanguages.includes(input.language)) throw new UnrecoverableError("Language is no longer allowed for this problem");
  const prepared = { ...input, timeLimitMs: judging.timeLimitMs, memoryLimitMb: judging.memoryLimitMb, testCases: judging.testCases };
  try {
    await executionQueue.add(EXECUTION_JOB_NAME, prepared, { jobId: input.submissionId });
  } catch {
    throw new Error("Execution handoff is unavailable");
  }
  return { submissionId: input.submissionId, stage: "PREPARED", testCaseCount: prepared.testCases.length };
}

module.exports = { prepareSubmission };
