const mongoose = require("mongoose");
const app = require("./app");
const { PORT } = require("./config/server.config");
const { connectDatabase } = require("./config/database");

async function startServer() {
  await connectDatabase();

  const server = app.listen(PORT, "127.0.0.1", (error) => {
    if (error) {
      return;
    }

    console.log(`Problem service running on port ${PORT}`);
  });

  server.on("error", async (error) => {
    console.error("HTTP server failed:", error.message);
    process.exitCode = 1;

    try {
      await mongoose.disconnect();
    } catch (disconnectError) {
      console.error("Database cleanup failed:", disconnectError.message);
    }
  });

  let shuttingDown = false;

  function shutdown(signal) {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    console.log(`${signal} received. Shutting down.`);

    const shutdownTimer = setTimeout(() => {
      console.error("Shutdown timed out after 10 seconds.");
      process.exit(1);
    }, 10000);

    shutdownTimer.unref();

    server.close(async (error) => {
      if (error) {
        console.error("HTTP shutdown failed:", error.message);
        process.exitCode = 1;
      }

      try {
        await mongoose.disconnect();
        clearTimeout(shutdownTimer);
        console.log("MongoDB disconnected. Shutdown complete.");
      } catch (disconnectError) {
        console.error("Database cleanup failed:", disconnectError.message);
        process.exitCode = 1;
      }
    });
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

startServer().catch((error) => {
  console.error("Failed to start problem service:", error.message);
  process.exitCode = 1;
});
