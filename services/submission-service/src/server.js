const { PORT } = require("./config/server.config");
const app = require("./app");
const mongoose = require("mongoose");
const { connectDatabase } = require("./config/database");
const { getProblemServiceConfig } = require("./config/problem-service.config");
const { connectQueue, closeQueue } = require("./queues/submission.queue");
const { getQueueConfig } = require("./config/queue.config");
const { startResultWorker } = require("./workers/result.worker");
let resultRuntime;

async function closeDependencies() {
  const active = resultRuntime;
  resultRuntime = undefined;
  // Drain result writes before disconnecting MongoDB.
  let workerError;
  try { if (active) await active.close(); } catch (error) { workerError = error; }
  const results = await Promise.allSettled([closeQueue(), mongoose.disconnect()]);
  if (workerError || results.some((result) => result.status === "rejected")) throw new Error("Submission dependency cleanup failed");
}

async function startServer({ port = PORT, shutdownTimeoutMs = 10000 } = {}) {
  getProblemServiceConfig();
  getQueueConfig();
  await connectDatabase();
  try {
    await connectQueue();
    resultRuntime = await startResultWorker();
    app.locals.resultReady = resultRuntime.isReady;
  } catch (error) {
    await closeDependencies();
    throw error;
  }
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

    server.close(async (error) => {
      if (error) {
        console.error("Submission HTTP shutdown failed:", error.message);
        process.exitCode = 1;
      }
      try {
        await closeDependencies();
        clearTimeout(timer);
        console.log("Submission service shutdown complete.");
      } catch (cleanupError) {
        console.error("Submission dependency cleanup failed:", cleanupError.message);
        process.exitCode = 1;
      } finally {
        removeSignalHandlers();
      }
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
  resultRuntime.running.catch(() => { process.exitCode = 1; shutdown("Result worker failure"); });
  server.once("error", async (error) => {
    removeSignalHandlers();
    console.error("Submission HTTP server failed:", error.message);
    process.exitCode = 1;
    try {
      await closeDependencies();
    } catch (cleanupError) {
      console.error("Submission dependency cleanup failed:", cleanupError.message);
    }
  });

  return server;
}

if (require.main === module) {
  startServer().catch(async (error) => {
    console.error("Failed to start submission service:", error.message);
    process.exitCode = 1;
    try {
      await closeDependencies();
    } catch (cleanupError) {
      console.error("Submission dependency cleanup failed:", cleanupError.message);
    }
  });
}

module.exports = { startServer };
