const { createHash, timingSafeEqual } = require("node:crypto");
function matchesKey(supplied, expected) {
  if (typeof supplied !== "string" || !supplied || typeof expected !== "string" || !expected) return false;
  const digest = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(expected));
}

function requireKey(environmentName, headerName) {
  return (req, res, next) => {
    const expected = process.env[environmentName];
    if (!expected) {
      return res.status(503).json({ success: false, message: "Protected access is not configured", data: null });
    }

    const supplied = req.get(headerName);
    if (!matchesKey(supplied, expected)) {
      return res.status(401).json({ success: false, message: "Unauthorized", data: null });
    }

    return next();
  };
}

module.exports = { requireKey, matchesKey };
