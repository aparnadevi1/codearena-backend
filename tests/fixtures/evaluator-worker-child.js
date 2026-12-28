const { runEvaluator } = require("../../services/evaluator-service/src/index");

const options = process.env.TEST_EVALUATOR_HANG === "1" ? { processor: () => new Promise(() => {}) } : {};
runEvaluator(options).then(() => {
  process.on("message", (message) => {
    if (message === "SIGINT" || message === "SIGTERM") {
      process.emit(message);
      process.send({ type: "signal-handled" });
    }
  });
  process.send({ type: "ready" });
  process.channel.unref();
}).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
