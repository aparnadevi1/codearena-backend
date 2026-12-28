const { PORT } = require("./config/server.config");
const app = require("./app");

function startServer({ port = PORT, shutdownTimeoutMs = 10000 } = {}) {
  const server = app.listen(port, "127.0.0.1", (error) => {
    if (!error) {
      console.log(`Submission service running on port ${server.address().port}`);
    }
  });

  let shuttingDown = false;

  function shutdown(signal) {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    console.log(`${signal} received. Shutting down submission service.`);

    const timer = setTimeout(() => {
      console.error("Submission service shutdown timed out.");
      process.exit(1);
    }, shutdownTimeoutMs);
    timer.unref();

    server.close((error) => {
      clearTimeout(timer);
      if (error) {
        console.error("Submission HTTP shutdown failed:", error.message);
        process.exitCode = 1;
        return;
      }
      console.log("Submission service shutdown complete.");
    });
  }

  const onInterrupt = () => shutdown("SIGINT");
  const onTerminate = () => shutdown("SIGTERM");
  const removeSignalHandlers = () => {
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
  };

  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);
  server.once("close", removeSignalHandlers);
  server.once("error", (error) => {
    removeSignalHandlers();
    console.error("Submission HTTP server failed:", error.message);
    process.exitCode = 1;
  });

  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
