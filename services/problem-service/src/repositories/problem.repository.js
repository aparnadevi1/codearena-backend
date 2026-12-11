const { randomUUID } = require("node:crypto");
const problems = require("../data/problems");

async function findProblemById(id) {
  return problems.find((problem) => problem.id === id);
}

async function findProblems(difficulty) {
  if (difficulty === undefined) {
    return problems;
  }

  return problems.filter(
    (problem) => problem.difficulty === difficulty
  );
}

async function insertProblem(title, difficulty) {
  const problem = {
    id: randomUUID(),
    title,
    difficulty
  };

  problems.push(problem);

  return problem;
}

async function updateProblemTitle(id, title) {
  const problem = await findProblemById(id);

  if (!problem) {
    return undefined;
  }

  problem.title = title;

  return problem;
}

async function removeProblemById(id) {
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
