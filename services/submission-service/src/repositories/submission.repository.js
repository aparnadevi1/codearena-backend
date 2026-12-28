const Submission = require("../models/submission.model");

function toSubmission(document) {
  return {
    id: document._id,
    problemId: document.problemId,
    language: document.language,
    status: document.status,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString()
  };
}

async function insertSubmission({ problemId, language, sourceCode }) {
  const document = await Submission.create({ problemId, language, sourceCode });
  return toSubmission(document);
}

async function findSubmissionById(id) {
  const document = await Submission.findById(id);
  return document ? toSubmission(document) : undefined;
}

async function findSubmissionForQueue(id) {
  const document = await Submission.findById(id).select("+sourceCode");
  if (!document) return undefined;
  return {
    metadata: toSubmission(document),
    payload: { submissionId: document._id, problemId: document.problemId, language: document.language, sourceCode: document.sourceCode }
  };
}

async function markSubmissionQueued(id) {
  const document = await Submission.findOneAndUpdate(
    { _id: id, status: "PENDING" }, { $set: { status: "QUEUED" } },
    { returnDocument: "after", runValidators: true }
  );
  return document ? toSubmission(document) : await findSubmissionById(id);
}

module.exports = { insertSubmission, findSubmissionById, findSubmissionForQueue, markSubmissionQueued };
