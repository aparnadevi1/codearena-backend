const mongoose = require("mongoose");

function readinessCheck(req, res) {
  const connected = mongoose.connection.readyState === 1;

  return res.status(connected ? 200 : 503).json({
    success: connected,
    message: connected
      ? "Problem service is ready"
      : "Database is unavailable"
  });
}

module.exports = { readinessCheck };
