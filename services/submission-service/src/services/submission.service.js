const { insertSubmission, findSubmissionById } = require("../repositories/submission.repository");

async function addSubmission(input) {
  return await insertSubmission(input);
}

async function getSubmissionById(id) {
  return await findSubmissionById(id);
}

module.exports = { addSubmission, getSubmissionById };
