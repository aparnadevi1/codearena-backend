const Submission = require("../models/submission.model");
const { parseResult } = require("../../../../shared/validators/execution-result.validator");

function toSubmission(document) {
  return {
    id: document._id,
    problemId: document.problemId,
    language: document.language,
    status: document.status,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    ...(document.result ? { result: parseResult(document.result.toObject()), completedAt: document.completedAt.toISOString() } : {})
  };
}

async function insertSubmission({ problemId, language, sourceCode, userId = null }) {
  const document = await Submission.create({ problemId, language, sourceCode, userId });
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

async function saveExecutionResult({ submissionId, problemId, language, result }) {
  result = parseResult(result);
  if (!result) throw new Error("Invalid submission result");
  const document = await Submission.findOneAndUpdate(
    { _id: submissionId, problemId, language, status: { $in: ["PENDING", "QUEUED"] } },
    { $set: { status: result.verdict, result, completedAt: new Date() } },
    { returnDocument: "after", runValidators: true }
  );
  if (document) return "SAVED";
  const existing = await Submission.findById(submissionId);
  if (!existing || existing.problemId !== problemId || existing.language !== language) return "MISMATCH";
  return JSON.stringify(parseResult(existing.result?.toObject())) === JSON.stringify(result) ? "DUPLICATE" : "CONFLICT";
}
async function findOwnedSubmission(id, userId) {
  const document = await Submission.findOne({ _id: id, userId });
  return document ? toSubmission(document) : undefined;
}
async function listOwnedSubmissions(userId, limit = 20) {
  return (await Submission.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(limit)).map(toSubmission);
}
module.exports = { insertSubmission, findSubmissionById, findSubmissionForQueue, markSubmissionQueued, saveExecutionResult, findOwnedSubmission, listOwnedSubmissions };
