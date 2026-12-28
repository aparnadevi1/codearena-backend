function getProblemServiceConfig(environment = process.env) {
  let url;
  try {
    url = new URL(environment.PROBLEM_SERVICE_URL || "http://127.0.0.1:4101");
  } catch {
    throw new Error("PROBLEM_SERVICE_URL must be a valid HTTP or HTTPS origin");
  }

  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("PROBLEM_SERVICE_URL must be an HTTP or HTTPS origin without credentials, path, query or fragment");
  }

  const timeoutMs = Number(environment.PROBLEM_SERVICE_TIMEOUT_MS || 5000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 10000) {
    throw new Error("PROBLEM_SERVICE_TIMEOUT_MS must be an integer from 100 to 10000");
  }

  return { baseUrl: url.origin, timeoutMs };
}

module.exports = { getProblemServiceConfig };
