const { requireServiceKey } = require("../../../shared/config/auth.config");
function origin(value, label) {
  let url;
  try { url = new URL(value); } catch { throw Error(`Invalid ${label}`); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw Error(`Invalid ${label}`);
  return url.origin;
}
function getWebConfig(environment = process.env) {
  const port = Number(environment.WEB_PORT || 4100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("WEB_PORT must be an integer from 1 to 65535");
  const origins = (environment.WEB_ALLOWED_ORIGINS || "http://127.0.0.1:5173,http://localhost:5173").split(",").map((v) => origin(v.trim(), "WEB_ALLOWED_ORIGINS"));
  return { port, origins, adminKey: typeof environment.ADMIN_API_KEY === "string" ? environment.ADMIN_API_KEY.trim() : "", authKey: requireServiceKey(environment.AUTH_SERVICE_KEY, "AUTH_SERVICE_KEY"),
    gatewayKey: requireServiceKey(environment.GATEWAY_SERVICE_KEY, "GATEWAY_SERVICE_KEY"),
    authUrl: origin(environment.AUTH_SERVICE_URL || "http://127.0.0.1:4105", "AUTH_SERVICE_URL"),
    problemUrl: origin(environment.PROBLEM_SERVICE_URL || "http://127.0.0.1:4101", "PROBLEM_SERVICE_URL"),
    submissionUrl: origin(environment.SUBMISSION_SERVICE_URL || "http://127.0.0.1:4102", "SUBMISSION_SERVICE_URL"),
    socketUrl: origin(environment.SOCKET_PUBLIC_URL || "http://127.0.0.1:4104", "SOCKET_PUBLIC_URL"), timeoutMs: 10000 };
}
module.exports = { getWebConfig };
