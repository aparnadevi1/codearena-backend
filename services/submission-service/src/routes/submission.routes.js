const express = require("express");
const { requireAdmin } = require("../middleware/access.middleware");
const { requireDatabase } = require("../middleware/database.middleware");
const { createSubmission, getSubmission, queueSubmission } = require("../controllers/submission.controller");
const { createSocketTicket } = require("../controllers/socket-ticket.controller");

const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  return next();
});
router.use(requireAdmin, requireDatabase);
router.post("/", createSubmission);
router.post("/:id/queue", queueSubmission);
router.post("/:id/socket-ticket", createSocketTicket);
router.get("/:id", getSubmission);

module.exports = router;
