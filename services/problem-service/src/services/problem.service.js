const {
  findProblemById,
  findProblems,
  insertProblem,
  updateProblemTitle,
  removeProblemById
} = require("../repositories/problem.repository");

async function getProblemById(id) {
  return await findProblemById(id);
}

function listProblems(difficulty) {
  return findProblems(difficulty);
}

function addProblem(title, difficulty) {
  return insertProblem(title, difficulty);
}

function editProblemTitle(id, title) {
  return updateProblemTitle(id, title);
}

function deleteProblemById(id) {
  return removeProblemById(id);
}

module.exports = {
  getProblemById,
  listProblems,
  addProblem,
  editProblemTitle,
  deleteProblemById
};
