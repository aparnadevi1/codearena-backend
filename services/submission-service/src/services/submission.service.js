const { insertSubmission, findSubmissionById } = require("../repositories/submission.repository");
const { fetchProblem } = require("../clients/problem.client");

async function addSubmission(input) {
  await fetchProblem(input.problemId);
  return await insertSubmission(input);
}

async function getSubmissionById(id) {
  return await findSubmissionById(id);
}

module.exports = { addSubmission, getSubmissionById };
