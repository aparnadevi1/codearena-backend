const { requireKey } = require("../../../../shared/middleware/api-key.middleware");

module.exports = { requireAdmin: requireKey("ADMIN_API_KEY", "x-admin-key") };
