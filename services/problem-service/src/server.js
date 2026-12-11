const app = require("./app");
const { PORT } = require("./config/server.config");
const { connectDatabase } = require("./config/database");

async function startServer() {
  await connectDatabase();

  app.listen(PORT, "127.0.0.1", () => {
    console.log(`Problem service running on port ${PORT}`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start problem service:", error.message);
  process.exitCode = 1;
});
