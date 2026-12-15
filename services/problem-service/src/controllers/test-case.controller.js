const { getJudgingData, editTestCases } = require("../services/test-case.service");
const { isValidTestCases } = require("../validators/test-case.validator");

async function getTestCases(req, res) {
  const data = await getJudgingData(req.params.id);

  if (!data) {
    return res.status(404).json({ success: false, message: "Problem not found", data: null });
  }

  res.set("Cache-Control", "no-store");
  return res.status(200).json({ success: true, message: "Judging data fetched successfully", data });
}

async function updateTestCases(req, res) {
  const { testCases } = req.body || {};

  if (!isValidTestCases(testCases)) {
    return res.status(400).json({
      success: false,
      message: "Provide at most 100 test cases with string input/expectedOutput (10000 characters each) and boolean hidden",
      data: null
    });
  }

  const data = await editTestCases(req.params.id, testCases);

  if (!data) {
    return res.status(404).json({ success: false, message: "Problem not found", data: null });
  }

  res.set("Cache-Control", "no-store");
  return res.status(200).json({ success: true, message: "Test cases replaced successfully", data });
}

module.exports = { getTestCases, updateTestCases };
