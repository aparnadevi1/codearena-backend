const mongoose = require("mongoose");
const app = require("../../services/problem-service/src/app");

async function main() {
  await mongoose.connect(process.env.TEST_PROBLEM_MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  const server = app.listen(0, "127.0.0.1", () => {
    process.send({ type: "ready", port: server.address().port });
  });
  process.on("message", (message) => {
    if (message === "stop") {
      server.close(async () => {
        await mongoose.disconnect();
        process.disconnect();
      });
    }
  });
}

main().catch(async (error) => {
  console.error(error.message);
  process.exitCode = 1;
  await mongoose.disconnect();
  if (process.connected) process.disconnect();
});
