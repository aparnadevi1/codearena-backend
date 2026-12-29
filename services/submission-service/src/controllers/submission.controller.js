const { parseSubmissionInput, isValidUuid } = require("../validators/submission.validator");
const { addSubmission, getSubmissionById, queueSubmissionById } = require("../services/submission.service");

async function createSubmission(req, res) {
  const input = parseSubmissionInput(req.body);
  if (!input) {
    return res.status(400).json({
      success: false,
      message: "Provide a lowercase UUID v4 problemId, a supported python/cpp/java language and non-blank sourceCode of at most 50000 characters",
      data: null
    });
  }

  const submission = await addSubmission({ ...input, ...(req.authUserId ? { userId: req.authUserId } : {}) });
  return res.status(201).json({ success: true, message: "Submission queued successfully", data: submission });
}

async function getSubmission(req, res) {
  if (!isValidUuid(req.params.id)) {
    return res.status(400).json({ success: false, message: "Submission ID must be a lowercase UUID v4", data: null });
  }

  const submission = await getSubmissionById(req.params.id);
  if (!submission) {
    return res.status(404).json({ success: false, message: "Submission not found", data: null });
  }

  return res.status(200).json({ success: true, message: "Submission fetched successfully", data: submission });
}

async function queueSubmission(req, res) {
  if (!isValidUuid(req.params.id)) {
    return res.status(400).json({ success: false, message: "Submission ID must be a lowercase UUID v4", data: null });
  }
  const submission = await queueSubmissionById(req.params.id);
  if (!submission) return res.status(404).json({ success: false, message: "Submission not found", data: null });
  return res.status(200).json({ success: true, message: "Submission queued successfully", data: submission });
}

module.exports = { createSubmission, getSubmission, queueSubmission };
