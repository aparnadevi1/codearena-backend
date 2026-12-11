const { randomUUID } = require("node:crypto");
const problems = require("../data/problems");

async function findProblemById(id) {
  return problems.find((problem) => problem.id === id);
}

function findProblems(difficulty) {
  if (difficulty === undefined) {
    return problems;
  }

  return problems.filter(
    (problem) => problem.difficulty === difficulty
  );
}

function insertProblem(title, difficulty) {
  const problem = {
    id: randomUUID(),
    title,
    difficulty
  };

  problems.push(problem);

  return problem;
}

function updateProblemTitle(id, title) {
  const problem = problems.find((problem) => problem.id === id);

  if (!problem) {
    return undefined;
  }

  problem.title = title;

  return problem;
}

function removeProblemById(id) {
  const index = problems.findIndex(
    (problem) => problem.id === id
  );

  if (index === -1) {
    return false;
  }

  problems.splice(index, 1);

  return true;
}

module.exports = {
  findProblemById,
  findProblems,
  insertProblem,
  updateProblemTitle,
  removeProblemById
};
