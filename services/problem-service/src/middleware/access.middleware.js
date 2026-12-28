const { requireKey } = require("../../../../shared/middleware/api-key.middleware");

const requireAdmin = requireKey("ADMIN_API_KEY", "x-admin-key");
const requireEvaluator = requireKey("EVALUATOR_API_KEY", "x-service-key");

module.exports = { requireAdmin, requireEvaluator };
