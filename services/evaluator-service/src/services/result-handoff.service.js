const { UnrecoverableError } = require("bullmq");
const { parseExecutionJob } = require("../validators/execution.validator");
const { parseResult } = require("../../../../shared/validators/execution-result.validator");
const { RESULT_JOB_NAME } = require("../../../../shared/config/submission-queue");

async function executeAndPublish(job, processor, options, resultQueue) {
  const payload = parseExecutionJob(job);
  if (!payload) throw new UnrecoverableError("Invalid prepared submission");
  let value;
  try { value = await processor(job, options); }
  catch (error) {
    if (error instanceof UnrecoverableError) throw error;
    // Cancellation must leave work retryable rather than invent a final verdict.
    if (options.signal.aborted || job.attemptsMade + 1 < (job.opts.attempts || 1)) throw new Error("Execution infrastructure unavailable");
    value = { verdict: "SYSTEM_ERROR", passed: 0, total: payload.testCases.length, cases: [] };
  }
  const result = parseResult(value);
  if (!result || (value.submissionId && value.submissionId !== payload.submissionId) || result.total !== payload.testCases.length ||
      result.cases.some((item, index) => item.hidden !== payload.testCases[index].hidden)) throw new Error("Invalid execution result");
  const envelope = { submissionId: payload.submissionId, problemId: payload.problemId, language: payload.language, result };
  try { await resultQueue.add(RESULT_JOB_NAME, envelope, { jobId: payload.submissionId }); }
  catch { throw new Error("Execution result handoff unavailable"); }
  return { submissionId: payload.submissionId, ...result };
}
module.exports = { executeAndPublish };
