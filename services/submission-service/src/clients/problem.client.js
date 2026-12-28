const { getProblemServiceConfig } = require("../config/problem-service.config");
const { ProblemServiceError } = require("../errors/problem-service.error");
const { isValidUuid } = require("../validators/submission.validator");
const { isValidLanguageConfigs } = require("../../../../shared/validators/language-configs.validator");

async function fetchProblem(problemId) {
  if (!isValidUuid(problemId)) throw new TypeError("Problem ID must be a lowercase UUID v4");
  const { baseUrl, timeoutMs } = getProblemServiceConfig();

  try {
    const response = await fetch(`${baseUrl}/api/v1/problems/${encodeURIComponent(problemId)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 404) throw new ProblemServiceError(404, "Problem not found");
      throw new ProblemServiceError(503, "Problem service is unavailable");
    }

    const body = await response.json();
    if (body?.success !== true || !body.data || Array.isArray(body.data) || body.data.id !== problemId ||
        !isValidLanguageConfigs(body.data.languageConfigs)) {
      throw new ProblemServiceError(503, "Problem service is unavailable");
    }

    return { id: body.data.id, allowedLanguages: body.data.languageConfigs.map((config) => config.language) };
  } catch (error) {
    if (error instanceof ProblemServiceError) throw error;
    throw new ProblemServiceError(503, "Problem service is unavailable");
  }
}

module.exports = { fetchProblem };
