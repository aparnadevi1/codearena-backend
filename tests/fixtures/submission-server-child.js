const { startServer } = require("../../services/submission-service/src/server");

startServer({ port: 0, shutdownTimeoutMs: Number(process.env.TEST_SHUTDOWN_TIMEOUT_MS || 10000) }).then((server) => {
  server.once("listening", () => process.send({ type: "ready", port: server.address().port }));
  server.on("request", () => process.send({ type: "request-started" }));
  server.once("close", () => process.disconnect());

  // IPC belongs to this test driver only; the production server has no message handler.
  process.on("message", (message) => {
    if (message === "SIGINT" || message === "SIGTERM") {
      process.emit(message);
      process.send({ type: "signal-handled" });
    }
  });
}).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
  if (process.connected) process.disconnect();
});
