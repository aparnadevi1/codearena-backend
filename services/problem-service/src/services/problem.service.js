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

async function listProblems(difficulty) {
  return await findProblems(difficulty);
}

async function addProblem(title, difficulty) {
  return await insertProblem(title, difficulty);
}

async function editProblemTitle(id, title) {
  return await updateProblemTitle(id, title);
}

async function deleteProblemById(id) {
  return await removeProblemById(id);
}

module.exports = {
  getProblemById,
  listProblems,
  addProblem,
  editProblemTitle,
  deleteProblemById
};
