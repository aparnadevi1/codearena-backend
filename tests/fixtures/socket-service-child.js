const { runSocketService } = require("../../services/socket-service/src/index");
runSocketService({ port: 0 }).then((runtime) => {
  process.send({ type: "ready", port: runtime.port });
  runtime.server.once("close", () => { if (process.connected) process.disconnect(); });
  process.on("message", (message) => {
    if (message === "SIGINT" || message === "SIGTERM") process.emit(message);
  });
}).catch(() => { process.exitCode = 1; if (process.connected) process.disconnect(); });
