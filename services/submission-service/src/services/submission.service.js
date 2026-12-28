const { insertSubmission, findSubmissionById, findSubmissionForQueue, markSubmissionQueued } = require("../repositories/submission.repository");
const { fetchProblem } = require("../clients/problem.client");
const { SubmissionValidationError } = require("../errors/submission-validation.error");
const { SubmissionQueueError } = require("../errors/submission-queue.error");
const { isQueueReady, publishSubmission } = require("../queues/submission.queue");
const { getQueueConnection } = require("../queues/submission.queue");
const { getQueueConfig } = require("../config/queue.config");
const { statusChannel } = require("../../../../shared/config/socket-events");

async function validateProblem(input) {
  const problem = await fetchProblem(input.problemId);
  if (!problem.allowedLanguages.includes(input.language)) {
    throw new SubmissionValidationError("Selected language is not allowed for this problem");
  }
}

async function dispatchStoredSubmission(stored) {
  try {
    await publishSubmission(stored.payload);
    const queued = await markSubmissionQueued(stored.metadata.id);
    if (!queued) throw new Error("Submission disappeared during dispatch");
    // Status hints are best-effort; the Socket Service reconciles from persisted snapshots.
    try { await getQueueConnection().publish(statusChannel(getQueueConfig().prefix), JSON.stringify({ submissionId: queued.id })); }
    catch { console.error("Submission status hint unavailable"); }
    return queued;
  } catch {
    throw new SubmissionQueueError(stored.metadata);
  }
}

async function addSubmission(input) {
  await validateProblem(input);
  if (!isQueueReady()) throw new SubmissionQueueError();
  const metadata = await insertSubmission(input);
  return await dispatchStoredSubmission({
    metadata,
    payload: { submissionId: metadata.id, problemId: input.problemId, language: input.language, sourceCode: input.sourceCode }
  });
}

async function queueSubmissionById(id) {
  const stored = await findSubmissionForQueue(id);
  if (!stored) return undefined;
  if (stored.metadata.status !== "PENDING") return stored.metadata;
  await validateProblem(stored.payload);
  return await dispatchStoredSubmission(stored);
}

async function getSubmissionById(id) {
  return await findSubmissionById(id);
}

module.exports = { addSubmission, getSubmissionById, queueSubmissionById };
