const { isValidUuid } = require("./submission-input.validator");
const { SUPPORTED_LANGUAGES } = require("../config/languages");
const { TERMINAL_STATUSES, parseResult } = require("./execution-result.validator");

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
module.exports = { parseSnapshot };
