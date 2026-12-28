const { getEvaluatorConfig } = require("./config/evaluator.config");
const { startEvaluatorWorker } = require("./workers/submission.worker");

async function runEvaluator(options = {}) {
  const { shutdownTimeoutMs } = getEvaluatorConfig();
  const runtime = await startEvaluatorWorker(options);
  let stopping = false;
  async function shutdown(signal, exitCode = 0) {
    if (stopping) return;
    stopping = true;
    process.exitCode = exitCode;
    console.log(`${signal} received. Shutting down evaluator.`);
    const timer = setTimeout(() => { console.error("Evaluator shutdown timed out."); process.exit(1); }, shutdownTimeoutMs);
    timer.unref();
    try {
      await runtime.close();
      clearTimeout(timer);
      console.log("Evaluator shutdown complete.");
    } catch {
      console.error("Evaluator cleanup failed.");
      process.exitCode = 1;
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    }
  }
  const interrupt = () => { void shutdown("SIGINT"); };
  const terminate = () => { void shutdown("SIGTERM"); };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  runtime.running.catch(() => { void shutdown("Worker failure", 1); });
  console.log("Evaluator intake worker ready");
  return runtime;
}

if (require.main === module) {
  runEvaluator().catch((error) => {
    console.error("Failed to start evaluator:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { runEvaluator };
