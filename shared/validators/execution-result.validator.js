const { isValidUuid } = require("./submission-input.validator");
const { SUPPORTED_LANGUAGES } = require("../config/languages");
const TERMINAL_STATUSES = Object.freeze(["ACCEPTED", "WRONG_ANSWER", "COMPILATION_ERROR", "RUNTIME_ERROR", "TIME_LIMIT_EXCEEDED", "MEMORY_LIMIT_EXCEEDED", "OUTPUT_LIMIT_EXCEEDED", "SYSTEM_ERROR"]);

function parseResult(value) {
  if (!value || !TERMINAL_STATUSES.includes(value.verdict) || !Number.isInteger(value.total) || value.total < 1 || value.total > 100 ||
      !Number.isInteger(value.passed) || value.passed < 0 || value.passed > value.total || !Array.isArray(value.cases)) return undefined;
  if (!value.cases.length) {
    if (value.passed !== 0 || !["COMPILATION_ERROR", "MEMORY_LIMIT_EXCEEDED", "SYSTEM_ERROR"].includes(value.verdict)) return undefined;
    return { verdict: value.verdict, passed: 0, total: value.total, cases: [],
      ...(value.verdict === "SYSTEM_ERROR" ? { message: "Execution infrastructure failed after retries" } :
        value.verdict === "COMPILATION_ERROR" ? { message: "Compilation failed" } : {}) };
  }
  if (value.cases.length !== value.total || ["COMPILATION_ERROR", "SYSTEM_ERROR"].includes(value.verdict)) return undefined;
  const cases = [];
  for (const [index, item] of value.cases.entries()) {
    if (!item || item.index !== index + 1 || !TERMINAL_STATUSES.includes(item.verdict) ||
        ["COMPILATION_ERROR", "SYSTEM_ERROR"].includes(item.verdict) || typeof item.hidden !== "boolean" ||
        !Number.isFinite(item.timeMs) || item.timeMs < 0 || item.timeMs > 120000) return undefined;
    if (!item.hidden && (typeof item.stdout !== "string" || item.stdout.length > 4096 || typeof item.stderr !== "string" || item.stderr.length > 4096)) return undefined;
    cases.push({ index: item.index, verdict: item.verdict, timeMs: item.timeMs, hidden: item.hidden,
      ...(item.hidden ? {} : { stdout: item.stdout, stderr: item.stderr }) });
  }
  const passed = cases.filter((item) => item.verdict === "ACCEPTED").length;
  const verdict = cases.find((item) => item.verdict !== "ACCEPTED")?.verdict || "ACCEPTED";
  if (value.passed !== passed || value.verdict !== verdict) return undefined;
  return { verdict, passed, total: value.total, cases };
}

function parseResultEnvelope(value) {
  if (!value || !isValidUuid(value.submissionId) || !isValidUuid(value.problemId) || !SUPPORTED_LANGUAGES.includes(value.language)) return undefined;
  const result = parseResult(value.result);
  return result ? { submissionId: value.submissionId, problemId: value.problemId, language: value.language, result } : undefined;
}
module.exports = { TERMINAL_STATUSES, parseResult, parseResultEnvelope };
