const express = require("express");
const { requireKey } = require("../../../../shared/middleware/api-key.middleware");
const { requireDatabase } = require("../middleware/database.middleware");
const { getSubmission } = require("../controllers/submission.controller");
const router = express.Router();
router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.use(requireKey("SOCKET_SERVICE_KEY", "x-service-key"), requireDatabase);
router.get("/:id/status", getSubmission);
module.exports = router;
