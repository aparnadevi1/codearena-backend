const { getQueueConfig } = require("../../../../shared/config/redis-queue.config");
const { getProblemServiceConfig } = require("../../../../shared/config/problem-service.config");

function getEvaluatorConfig(environment = process.env) {
  const serviceKey = environment.EVALUATOR_API_KEY;
  if (typeof serviceKey !== "string" || !serviceKey.trim()) throw new Error("Set EVALUATOR_API_KEY before starting the evaluator");
  const concurrency = Number(environment.EVALUATOR_CONCURRENCY || 1);
  const shutdownTimeoutMs = Number(environment.EVALUATOR_SHUTDOWN_TIMEOUT_MS || 10000);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error("EVALUATOR_CONCURRENCY must be an integer from 1 to 4");
  if (!Number.isInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 100 || shutdownTimeoutMs > 60000) {
    throw new Error("EVALUATOR_SHUTDOWN_TIMEOUT_MS must be an integer from 100 to 60000");
  }
  return { ...getQueueConfig(environment), ...getProblemServiceConfig(environment), serviceKey, concurrency, shutdownTimeoutMs };
}

module.exports = { getEvaluatorConfig };
