const {
  findProblemById,
  findProblems,
  insertProblem,
  updateProblemTitle,
  updateProblemDescription,
  updateProblemInputFormat,
  removeProblemById
} = require("../repositories/problem.repository");

async function getProblemById(id) {
  return await findProblemById(id);
}

async function listProblems(difficulty) {
  return await findProblems(difficulty);
}

async function addProblem(title, difficulty, description, inputFormat) {
  return await insertProblem(title, difficulty, description, inputFormat);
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
  deleteProblemById
};
