const { randomUUID } = require("node:crypto");

// Temporary sample data. MongoDB will replace this list in a later lesson.
const problems = [
  {
    id: "1",
    title: "Sum Two Integers",
    difficulty: "Easy"
  },
  {
    id: "2",
    title: "Reverse a String",
    difficulty: "Easy"
  }
];

function getProblems(req, res) {
  const difficulty = req.query.difficulty;

  if (difficulty !== undefined && !["Easy", "Medium", "Hard"].includes(difficulty)) {
    return res.status(400).json({
      success: false,
      message: "Difficulty must be Easy, Medium or Hard",
      data: null
    });
  }

  let result = problems;

  if (difficulty !== undefined) {
    result = problems.filter(
      (problem) => problem.difficulty === difficulty
    );
  }

  return res.status(200).json({
    success: true,
    message: "Problems fetched successfully",
    data: result
  });
}

function getProblem(req, res) {
  const problemId = req.params.id;
  const problem = problems.find((item) => item.id === problemId);

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem fetched successfully",
    data: problem
  });
}

function createProblem(req, res) {
  const { title, difficulty = "Easy" } = req.body || {};

  if (typeof title !== "string" || !title.trim() || title.trim().length > 200) {
    return res.status(400).json({
      success: false,
      message: "Title must be a non-empty string of at most 200 characters",
      data: null
    });
  }

  if (!["Easy", "Medium", "Hard"].includes(difficulty)) {
    return res.status(400).json({
      success: false,
      message: "Difficulty must be Easy, Medium or Hard",
      data: null
    });
  }

  const problem = {
    id: randomUUID(),
    title: title.trim(),
    difficulty
  };

  problems.push(problem);

  return res.status(201).json({
    success: true,
    message: "Problem created successfully",
    data: problem
  });
}

function updateProblem(req, res) {
  const problem = problems.find(
    (item) => item.id === req.params.id
  );

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  const { title } = req.body || {};

  if (typeof title !== "string" || !title.trim() || title.trim().length > 200) {
    return res.status(400).json({
      success: false,
      message: "Title must be a non-empty string of at most 200 characters",
      data: null
    });
  }

  problem.title = title.trim();

  return res.status(200).json({
    success: true,
    message: "Problem updated successfully",
    data: problem
  });
}

function deleteProblem(req, res) {
  const index = problems.findIndex(
    (problem) => problem.id === req.params.id
  );

  if (index === -1) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  problems.splice(index, 1);
  return res.status(204).end();
}

module.exports = { getProblems, getProblem, createProblem, updateProblem, deleteProblem };
