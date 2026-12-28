const { isValidUuid } = require("../validators/submission.validator");
const { getSubmissionById } = require("../services/submission.service");
const { issueSocketTicket } = require("../services/socket-ticket.service");

async function createSocketTicket(req, res) {
  if (!isValidUuid(req.params.id)) return res.status(400).json({ success: false, message: "Invalid submission ID", data: null });
  if (!await getSubmissionById(req.params.id)) return res.status(404).json({ success: false, message: "Submission not found", data: null });
  try { return res.status(201).json({ success: true, data: await issueSocketTicket(req.params.id) }); }
  catch { return res.status(503).json({ success: false, message: "Socket ticket service unavailable", data: null }); }
}
module.exports = { createSocketTicket };
