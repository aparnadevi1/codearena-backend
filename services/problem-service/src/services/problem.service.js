const {
  findProblemById,
  findProblems,
  insertProblem,
  updateProblemTitle,
  updateProblemDescription,
  updateProblemInputFormat,
  updateProblemOutputFormat,
  updateProblemConstraints,
  updateProblemExamples,
  removeProblemById,
  updateProblemLimits,
  updateProblemLanguages
} = require("../repositories/problem.repository");

async function getProblemById(id) {
  return await findProblemById(id);
}

async function listProblems(difficulty) {
  return await findProblems(difficulty);
}

async function addProblem(problemData) {
  return await insertProblem(problemData);
}

async function editProblemTitle(id, title) {
  return await updateProblemTitle(id, title);
}

async function editProblemDescription(id, description) {
  return await updateProblemDescription(id, description);
}

async function editProblemInputFormat(id, inputFormat) {
  return await updateProblemInputFormat(id, inputFormat);
}

async function editProblemOutputFormat(id, outputFormat) {
  return await updateProblemOutputFormat(id, outputFormat);
}

async function editProblemConstraints(id, constraints) {
  return await updateProblemConstraints(id, constraints);
}

async function editProblemExamples(id, examples) {
  return await updateProblemExamples(id, examples);
}

async function editProblemLimits(id, limits) {
  return await updateProblemLimits(id, limits);
}

async function editProblemLanguages(id, languageConfigs) {
  return await updateProblemLanguages(id, languageConfigs);
}

async function deleteProblemById(id) {
  return await removeProblemById(id);
}

module.exports = {
  getProblemById,
  listProblems,
  addProblem,
  editProblemTitle,
  editProblemDescription,
  editProblemInputFormat,
  editProblemOutputFormat,
  editProblemConstraints,
  editProblemExamples,
  deleteProblemById,
  editProblemLimits,
  editProblemLanguages
};
