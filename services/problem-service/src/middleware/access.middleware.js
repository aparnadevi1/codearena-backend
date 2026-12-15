const { createHash, timingSafeEqual } = require("node:crypto");

function requireKey(environmentName, headerName) {
  return (req, res, next) => {
    const expected = process.env[environmentName];

    if (!expected) {
      return res.status(503).json({
        success: false,
        message: "Protected access is not configured",
        data: null
      });
    }

    const supplied = req.get(headerName);
    const digest = (value) => createHash("sha256").update(value).digest();

    if (!supplied || !timingSafeEqual(digest(supplied), digest(expected))) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
        data: null
      });
    }

    return next();
  };
}

const requireAdmin = requireKey("ADMIN_API_KEY", "x-admin-key");
const requireEvaluator = requireKey("EVALUATOR_API_KEY", "x-service-key");

module.exports = { requireAdmin, requireEvaluator };
