const { io } = require("socket.io-client");
const { getSocketConfig } = require("../services/socket-service/src/config/socket.config");
const { isValidUuid } = require("../shared/validators/submission-input.validator");

async function watch() {
  const id = process.argv[2];
  if (!isValidUuid(id) || !process.env.ADMIN_API_KEY) throw new Error("Provide a submission UUID and configure ADMIN_API_KEY locally");
  const config = getSocketConfig();
  const response = await fetch(`${config.submissionUrl}/api/v1/submissions/${id}/socket-ticket`, {
    method: "POST", headers: { "x-admin-key": process.env.ADMIN_API_KEY }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(3000)
  });
  if (response.status !== 201) { await response.body?.cancel(); throw new Error("Could not obtain a socket ticket; check the submission and local service access"); }
  const body = await response.json();
  if (!body.success || !/^[A-Za-z0-9_-]{43}$/.test(body.data?.ticket)) throw new Error("Invalid socket ticket response");
  const socket = io(`http://127.0.0.1:${config.port}`, { transports: ["websocket"], reconnection: false, auth: { ticket: body.data.ticket }, timeout: 3000 });
  socket.on("submission:status", (snapshot) => console.log(JSON.stringify(snapshot)));
  socket.on("submission:error", () => console.error("Submission status temporarily unavailable; waiting for refresh"));
  socket.on("connect_error", () => { console.error("Socket connection failed; rerun to request a fresh ticket"); process.exitCode = 1; socket.close(); });
  socket.on("disconnect", () => console.log("Socket session ended. Rerun to request a fresh ticket."));
  const stop = () => { socket.close(); process.off("SIGINT", stop); process.off("SIGTERM", stop); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}
watch().catch(() => { console.error("Unable to watch submission; check its UUID, local configuration and running services"); process.exitCode = 1; });
