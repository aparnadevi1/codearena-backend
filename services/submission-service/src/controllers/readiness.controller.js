const mongoose = require("mongoose");
const { isQueueReady } = require("../queues/submission.queue");

function readinessCheck(req, res) {
  const ready = mongoose.connection.readyState === 1 && isQueueReady() && (req.app.locals.resultReady?.() ?? true);
  return res.status(ready ? 200 : 503).json({
    success: ready,
    message: ready ? "Submission service is ready" : "Submission dependencies are unavailable"
  });
}

module.exports = { readinessCheck };
