const { getQueueConfig } = require("../../../../shared/config/redis-queue.config");
const { httpOrigin, requireServiceKey } = require("../../../../shared/config/auth.config");

function origin(value, label) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error(`${label} must be an HTTP/HTTPS origin`); }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error(`${label} must be an HTTP/HTTPS origin without credentials, path, query or fragment`);
  }
  return parsed.origin;
}
function getSocketConfig(environment = process.env) {
  const port = Number(environment.SOCKET_PORT || 4104);
  const refreshIntervalMs = Number(environment.SOCKET_REFRESH_INTERVAL_MS || 5000);
  const timeoutMs = Number(environment.SUBMISSION_SERVICE_TIMEOUT_MS || 3000);
  const serviceKey = environment.SOCKET_SERVICE_KEY;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SOCKET_PORT must be an integer from 1 to 65535");
  if (!Number.isInteger(refreshIntervalMs) || refreshIntervalMs < 250 || refreshIntervalMs > 30000) throw new Error("SOCKET_REFRESH_INTERVAL_MS must be an integer from 250 to 30000");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 10000) throw new Error("SUBMISSION_SERVICE_TIMEOUT_MS must be an integer from 100 to 10000");
  if (typeof serviceKey !== "string" || serviceKey.trim().length < 32) throw new Error("Set SOCKET_SERVICE_KEY to at least 32 characters in both services");
  const origins = (environment.SOCKET_ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4100,http://127.0.0.1:4100").split(",").map((item) => origin(item.trim(), "SOCKET_ALLOWED_ORIGINS"));
  if (origins.length > 10) throw new Error("Configure at most ten allowed origins");
  return { ...getQueueConfig(environment), port, refreshIntervalMs, timeoutMs, serviceKey, origins,
    authUrl: httpOrigin(environment.AUTH_SERVICE_URL || "http://127.0.0.1:4105", "AUTH_SERVICE_URL"),
    authKey: environment.AUTH_SERVICE_KEY ? requireServiceKey(environment.AUTH_SERVICE_KEY, "AUTH_SERVICE_KEY") : undefined,
    submissionUrl: origin(environment.SUBMISSION_SERVICE_URL || "http://127.0.0.1:4102", "SUBMISSION_SERVICE_URL") };
}
module.exports = { getSocketConfig };
