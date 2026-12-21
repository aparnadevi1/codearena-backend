const { isValidTags } = require("../validators/tags.validator");
const { editProblemTags } = require("../services/problem.service");

async function updateTags(req, res) {
  const { tags } = req.body || {};

  if (!isValidTags(tags)) {
    return res.status(400).json({
      success: false,
      message: "Provide at most 10 unique lowercase alphanumeric tags, separated internally by single hyphens, up to 30 characters each",
      data: null
    });
  }

  const problem = await editProblemTags(req.params.id, [...tags]);

  if (!problem) {
    return res.status(404).json({ success: false, message: "Problem not found", data: null });
  }

  return res.status(200).json({ success: true, message: "Problem tags updated successfully", data: problem });
}

module.exports = { updateTags };
