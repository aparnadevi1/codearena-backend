const { SUPPORTED_LANGUAGES } = require("../../../../shared/config/languages");

const MAX_SOURCE_CODE_LENGTH = 50000;

function isValidUuid(value) {
  return typeof value === "string" && value.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function isValidSourceCode(value) {
  return typeof value === "string" && value.length <= MAX_SOURCE_CODE_LENGTH && value.trim().length > 0;
}

function parseSubmissionInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const { problemId, language, sourceCode } = body;
  if (!isValidUuid(problemId) || !SUPPORTED_LANGUAGES.includes(language) || !isValidSourceCode(sourceCode)) {
    return undefined;
  }
  return { problemId, language, sourceCode };
}

module.exports = { isValidUuid, isValidSourceCode, parseSubmissionInput, MAX_SOURCE_CODE_LENGTH };
