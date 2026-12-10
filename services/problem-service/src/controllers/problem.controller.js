const {
  findProblemById,
  findProblems,
  insertProblem,
  updateProblemTitle,
  removeProblemById
} = require("../repositories/problem.repository");

function getProblems(req, res) {
  const difficulty = req.query.difficulty;

  if (difficulty !== undefined && !["Easy", "Medium", "Hard"].includes(difficulty)) {
    return res.status(400).json({
      success: false,
      message: "Difficulty must be Easy, Medium or Hard",
      data: null
    });
  }

  const result = findProblems(difficulty);

  return res.status(200).json({
    success: true,
    message: "Problems fetched successfully",
    data: result
  });
}

function getProblem(req, res) {
  const problemId = req.params.id;
  const problem = findProblemById(problemId);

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

  const problem = insertProblem(title.trim(), difficulty);

  return res.status(201).json({
    success: true,
    message: "Problem created successfully",
    data: problem
  });
}

function updateProblem(req, res) {
  const existingProblem = findProblemById(req.params.id);

  if (!existingProblem) {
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

  const problem = updateProblemTitle(
    req.params.id,
    title.trim()
  );

  return res.status(200).json({
    success: true,
    message: "Problem updated successfully",
    data: problem
  });
}

function deleteProblem(req, res) {
  const deleted = removeProblemById(req.params.id);

  if (!deleted) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(204).end();
}

module.exports = { getProblems, getProblem, createProblem, updateProblem, deleteProblem };
