const { isValidUuid } = require("../../../../shared/validators/submission-input.validator");
const { SUPPORTED_LANGUAGES } = require("../../../../shared/config/languages");
const { TERMINAL_STATUSES, parseResult } = require("../../../../shared/validators/execution-result.validator");

function parseSnapshot(value, id) {
  const date = (text) => typeof text === "string" && Number.isFinite(Date.parse(text));
  if (!value || value.id !== id || !isValidUuid(id) || !isValidUuid(value.problemId) || !SUPPORTED_LANGUAGES.includes(value.language) ||
      !["PENDING", "QUEUED", ...TERMINAL_STATUSES].includes(value.status) || !date(value.createdAt) || !date(value.updatedAt)) return undefined;
  const snapshot = { id, problemId: value.problemId, language: value.language, status: value.status, createdAt: value.createdAt, updatedAt: value.updatedAt };
  if (TERMINAL_STATUSES.includes(value.status)) {
    const result = parseResult(value.result);
    if (!result || result.verdict !== value.status || !date(value.completedAt)) return undefined;
    snapshot.result = result; snapshot.completedAt = value.completedAt;
  }
  return snapshot;
}
async function fetchSnapshot(id, config, signal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, config.timeoutMs);
  try {
    if (signal.aborted) controller.abort();
    const response = await fetch(`${config.submissionUrl}/internal/v1/submissions/${id}/status`, {
      headers: { "x-service-key": config.serviceKey }, redirect: "error", cache: "no-store",
      signal: controller.signal
    });
    if (response.status !== 200) { await response.body?.cancel(); throw new Error("Dependency unavailable"); }
    const body = await response.json();
    const snapshot = body.success === true ? parseSnapshot(body.data, id) : undefined;
    if (!snapshot) throw new Error("Invalid snapshot");
    return snapshot;
  } catch { throw new Error("Submission status temporarily unavailable"); }
  finally { clearTimeout(timer); signal.removeEventListener("abort", cancel); }
}
module.exports = { parseSnapshot, fetchSnapshot };
