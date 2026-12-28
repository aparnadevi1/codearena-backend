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

module.exports = { insertSubmission, findSubmissionById };
