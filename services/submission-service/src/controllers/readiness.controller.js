const mongoose = require("mongoose");

function readinessCheck(req, res) {
  const ready = mongoose.connection.readyState === 1;
  return res.status(ready ? 200 : 503).json({
    success: ready,
    message: ready ? "Submission service is ready" : "Submission database is unavailable"
  });
}

module.exports = { readinessCheck };
