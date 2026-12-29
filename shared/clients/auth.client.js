const { isValidUuid } = require("../validators/submission-input.validator");
async function authRequest(config, route, { method = "GET", body, token, signal } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort(); signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, config.timeoutMs || 3000);
  try {
    if (signal?.aborted) controller.abort();
    const response = await fetch(config.authUrl + route, { method, signal: controller.signal, redirect: "error", cache: "no-store",
      headers: { "x-service-key": config.authKey, ...(token ? { Authorization: "Bearer " + token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, value: await response.json() };
  } catch { throw Error("Authentication service unavailable"); }
  finally { clearTimeout(timer); signal?.removeEventListener("abort", cancel); }
}
function parseIdentity(value) {
  const user = value?.user;
  if (!user || !isValidUuid(user.id) || typeof user.name !== "string" || typeof user.email !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.sessionId) || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= Date.now()) return undefined;
  return { user: { id: user.id, name: user.name, email: user.email }, sessionId: value.sessionId, expiresAt: value.expiresAt };
}
async function validateSocketSession(config, sessionId, userId, signal) {
  if (!config.authKey) return false;
  const result = await authRequest(config, `/v1/sessions/${sessionId}`, { signal });
  const identity = result.status === 200 && result.value.success === true ? parseIdentity(result.value.data) : undefined;
  return Boolean(identity && identity.sessionId === sessionId && identity.user.id === userId);
}
module.exports = { authRequest, parseIdentity, validateSocketSession };
