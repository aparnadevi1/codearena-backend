const mongoose = require("mongoose");

function requireDatabase(req, res, next) {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ success: false, message: "Submission database is unavailable", data: null });
  }
  return next();
}

module.exports = { requireDatabase };
