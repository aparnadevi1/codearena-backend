const { isValidTimeLimit, isValidMemoryLimit } = require("../validators/limits.validator");
const { editProblemLimits } = require("../services/problem.service");

async function updateLimits(req, res) {
  const { timeLimitMs, memoryLimitMb } = req.body || {};

  if (!isValidTimeLimit(timeLimitMs) || !isValidMemoryLimit(memoryLimitMb)) {
    return res.status(400).json({
      success: false,
      message: "Time limit must be an integer from 100 to 10000 ms; memory limit must be an integer from 16 to 1024 MB",
      data: null
    });
  }

  const problem = await editProblemLimits(req.params.id, { timeLimitMs, memoryLimitMb });

  if (!problem) {
    return res.status(404).json({ success: false, message: "Problem not found", data: null });
  }

  return res.status(200).json({ success: true, message: "Problem limits updated successfully", data: problem });
}

module.exports = { updateLimits };
