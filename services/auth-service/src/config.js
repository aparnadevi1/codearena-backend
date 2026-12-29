const { getQueueConfig } = require("../../../shared/config/redis-queue.config");
const { requireServiceKey } = require("../../../shared/config/auth.config");
function getAuthConfig(environment = process.env) {
  const port = Number(environment.AUTH_PORT || 4105);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("AUTH_PORT must be an integer from 1 to 65535");
  const mongoUri = environment.AUTH_MONGODB_URI || "mongodb://127.0.0.1:27018/codearena_auth_learning";
  if (!/^mongodb(?:\+srv)?:\/\//.test(mongoUri)) throw Error("Configure a MongoDB AUTH_MONGODB_URI");
  return { ...getQueueConfig(environment), port, mongoUri, serviceKey: requireServiceKey(environment.AUTH_SERVICE_KEY, "AUTH_SERVICE_KEY"), sessionMs: 7 * 24 * 60 * 60 * 1000 };
}
module.exports = { getAuthConfig };
