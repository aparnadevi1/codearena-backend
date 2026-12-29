const express = require("express");
const { requireKey } = require("../../../../shared/middleware/api-key.middleware");
const { isValidUuid } = require("../validators/submission.validator");
const { requireDatabase } = require("../middleware/database.middleware");
const { findOwnedSubmission, listOwnedSubmissions } = require("../repositories/submission.repository");
const { createSubmission } = require("../controllers/submission.controller");
const { issueSocketTicket } = require("../services/socket-ticket.service");
const router = express.Router();
router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.use(requireKey("GATEWAY_SERVICE_KEY", "x-service-key"), requireDatabase, (req, res, next) => {
  const userId = req.get("x-user-id"), sessionId = req.get("x-session-id");
  if (!isValidUuid(userId) || !/^[0-9a-f]{64}$/.test(sessionId || "")) return res.status(401).json({ success: false, message: "Verified user context required", data: null });
  req.authUserId = userId; req.authSessionId = sessionId; next();
});
router.post("/", createSubmission);
router.get("/", async (req, res) => {
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) return res.status(400).json({ success: false, message: "Limit must be 1–50", data: null });
  res.json({ success: true, data: await listOwnedSubmissions(req.authUserId, limit) });
});
router.use("/:id", async (req, res, next) => {
  const submission = isValidUuid(req.params.id) ? await findOwnedSubmission(req.params.id, req.authUserId) : undefined;
  if (!submission) return res.status(404).json({ success: false, message: "Submission not found", data: null });
  req.ownedSubmission = submission; next();
});
router.get("/:id", (req, res) => res.json({ success: true, data: req.ownedSubmission }));
router.post("/:id/socket-ticket", async (req, res) => {
  try { res.status(201).json({ success: true, data: await issueSocketTicket(req.ownedSubmission.id, { userId: req.authUserId, sessionId: req.authSessionId }) }); }
  catch { res.status(503).json({ success: false, message: "Live connection temporarily unavailable", data: null }); }
});
module.exports = router;
