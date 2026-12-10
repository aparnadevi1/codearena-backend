function healthCheck(req, res) {
  res.status(200).json({
    success: true,
    message: "Problem service is running"
  });
}

module.exports = { healthCheck };
