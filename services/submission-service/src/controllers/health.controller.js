function healthCheck(req, res) {
  return res.status(200).json({
    success: true,
    message: "Submission service is running"
  });
}

module.exports = { healthCheck };
