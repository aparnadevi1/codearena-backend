const { randomBytes, createHash } = require("node:crypto");
const { getQueueConnection, isQueueReady } = require("../queues/submission.queue");
const { getQueueConfig } = require("../config/queue.config");
const { ticketKey } = require("../../../../shared/config/socket-events");

async function issueSocketTicket(submissionId, identity) {
  if (!isQueueReady()) throw new Error("Ticket service unavailable");
  const ticket = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(ticket).digest("hex");
  const { prefix } = getQueueConfig();
  const value = identity ? JSON.stringify({ submissionId, userId: identity.userId, sessionId: identity.sessionId }) : submissionId;
  const stored = await getQueueConnection().set(ticketKey(prefix, digest), value, "EX", 60, "NX");
  if (stored !== "OK") throw new Error("Ticket service unavailable");
  return { ticket, expiresInSeconds: 60, submissionId };
}
module.exports = { issueSocketTicket };
