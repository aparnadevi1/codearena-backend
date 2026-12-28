const { insertSubmission, findSubmissionById } = require("../repositories/submission.repository");
const { fetchProblem } = require("../clients/problem.client");
const { SubmissionValidationError } = require("../errors/submission-validation.error");

async function addSubmission(input) {
  const problem = await fetchProblem(input.problemId);
  if (!problem.allowedLanguages.includes(input.language)) {
    throw new SubmissionValidationError("Selected language is not allowed for this problem");
  }
  return await insertSubmission(input);
}

async function getSubmissionById(id) {
  return await findSubmissionById(id);
}

module.exports = { addSubmission, getSubmissionById };
