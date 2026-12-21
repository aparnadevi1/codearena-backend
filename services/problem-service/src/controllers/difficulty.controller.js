const { isValidDifficulty } = require("../validators/problem.validator");
const { editProblemDifficulty } = require("../services/problem.service");

async function updateDifficulty(req, res) {
  const { difficulty } = req.body || {};

  if (!isValidDifficulty(difficulty)) {
    return res.status(400).json({
      success: false,
      message: "Difficulty must be Easy, Medium or Hard",
      data: null
    });
  }

  const problem = await editProblemDifficulty(req.params.id, difficulty);

  if (!problem) {
    return res.status(404).json({ success: false, message: "Problem not found", data: null });
  }

  return res.status(200).json({ success: true, message: "Problem difficulty updated successfully", data: problem });
}

module.exports = { updateDifficulty };
