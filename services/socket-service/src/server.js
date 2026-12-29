const { createServer } = require("node:http");
const { once } = require("node:events");
const { createHash } = require("node:crypto");
const Redis = require("ioredis");
const { Server } = require("socket.io");
const { getSocketConfig } = require("./config/socket.config");
const { fetchSnapshot } = require("./clients/submission.client");
const { isValidUuid } = require("../../../shared/validators/submission-input.validator");
const { TERMINAL_STATUSES } = require("../../../shared/validators/execution-result.validator");
const { statusChannel, ticketKey, sessionRevocationChannel } = require("../../../shared/config/socket-events");
const { validateSocketSession } = require("../../../shared/clients/auth.client");

async function startSocketService({ port, config = getSocketConfig(), connectionLifetimeMs = 300000, logger = console.log } = {}) {
  const subscriber = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: null, connectTimeout: 2000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000) });
  const tickets = new Redis(config.redisUrl, { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1,
    connectTimeout: 2000, commandTimeout: 3000, retryStrategy: (attempt) => Math.min(attempt * 200, 2000) });
  let closing, refreshTimer, reported = false, subscribed = false;
  const abort = new AbortController();
  const inFlight = new Map();
  const report = () => { if (!reported) logger("Socket Service Redis connection error"); reported = true; };
  subscriber.on("error", report); tickets.on("error", report);
  subscriber.on("ready", () => { reported = false; });
  const isReady = () => subscriber.status === "ready" && tickets.status === "ready" && subscribed && !closing;
  const server = createServer((req, res) => {
    const healthy = req.method === "GET" && req.url === "/health";
    const readiness = req.method === "GET" && req.url === "/ready";
    res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store");
    res.statusCode = healthy ? 200 : readiness ? (isReady() ? 200 : 503) : 404;
    res.end(JSON.stringify({ success: healthy || (readiness && isReady()) }));
  });
  const io = new Server(server, {
    transports: ["websocket"], maxHttpBufferSize: 16384, serveClient: false,
    cors: { origin: config.origins, credentials: false },
    allowRequest: (req, done) => done(null, isReady() && io.engine.clientsCount < 100 &&
      (!req.headers.origin || config.origins.includes(req.headers.origin)))
  });
  const room = (id) => "submission:" + id;

  function refresh(id) {
    if (closing || !io.sockets.adapter.rooms.has(room(id))) return Promise.resolve();
    if (inFlight.has(id)) return inFlight.get(id);
    const pending = (async () => {
      try {
        const sessions = new Map();
        for (const socketId of io.sockets.adapter.rooms.get(room(id)) || []) {
          const socket = io.sockets.sockets.get(socketId);
          if (!socket?.data.sessionId) continue;
          if (!sessions.has(socket.data.sessionId)) sessions.set(socket.data.sessionId,
            validateSocketSession(config, socket.data.sessionId, socket.data.userId, abort.signal).catch(() => false));
          if (!await sessions.get(socket.data.sessionId)) socket.disconnect(true);
        }
        if (!io.sockets.adapter.rooms.has(room(id))) return;
        const snapshot = await fetchSnapshot(id, config, abort.signal);
        const serialized = JSON.stringify(snapshot);
        for (const socketId of io.sockets.adapter.rooms.get(room(id)) || []) {
          const socket = io.sockets.sockets.get(socketId);
          if (!socket || closing) continue;
          const previous = socket.data.lastSnapshot;
          if (previous && (Date.parse(previous.updatedAt) > Date.parse(snapshot.updatedAt) ||
              (TERMINAL_STATUSES.includes(previous.status) && !TERMINAL_STATUSES.includes(snapshot.status)))) continue;
          if (socket.data.serialized !== serialized) {
            socket.data.lastSnapshot = snapshot; socket.data.serialized = serialized;
            socket.emit("submission:status", snapshot);
          }
          socket.data.reportedUnavailable = false;
        }
      } catch {
        for (const socketId of io.sockets.adapter.rooms.get(room(id)) || []) {
          const socket = io.sockets.sockets.get(socketId);
          if (socket && !closing && !socket.data.reportedUnavailable) {
            socket.data.reportedUnavailable = true;
            socket.emit("submission:error", { message: "Submission status temporarily unavailable" });
          }
        }
      }
    })();
    inFlight.set(id, pending);
    void pending.finally(() => inFlight.delete(id));
    return pending;
  }

  io.use(async (socket, next) => {
    try {
      const ticket = socket.handshake.auth?.ticket;
      if (!isReady() || typeof ticket !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error("Invalid ticket");
      const digest = createHash("sha256").update(ticket).digest("hex");
      // Redis GETDEL makes the ticket single-use even across concurrent connections/instances.
      const value = await tickets.getdel(ticketKey(config.prefix, digest));
      let id = value;
      if (typeof value === "string" && value.startsWith("{")) {
        const identity = JSON.parse(value);
        if (!isValidUuid(identity.submissionId) || !isValidUuid(identity.userId) || !/^[0-9a-f]{64}$/.test(identity.sessionId) ||
            !await validateSocketSession(config, identity.sessionId, identity.userId, abort.signal)) throw Error("Session unavailable");
        id = identity.submissionId; socket.data.userId = identity.userId; socket.data.sessionId = identity.sessionId;
      }
      if (!isValidUuid(id)) throw new Error("Invalid ticket");
      socket.data.submissionId = id;
      next();
    } catch { next(new Error("Socket authorization failed; request a new ticket")); }
  });
  io.on("connection", (socket) => {
    const id = socket.data.submissionId;
    const expiry = setTimeout(() => socket.disconnect(true), connectionLifetimeMs);
    expiry.unref(); socket.on("disconnect", () => clearTimeout(expiry));
    // Clients cannot choose or change this room; it comes only from the server-issued ticket.
    Promise.resolve(socket.join(room(id))).then(() => refresh(id)).catch(() => socket.disconnect(true));
  });
  subscriber.on("message", (channel, text) => {
    if (channel === sessionRevocationChannel(config.prefix) && text.length <= 256) {
      try {
        const { sessionId } = JSON.parse(text);
        if (/^[0-9a-f]{64}$/.test(sessionId || "")) for (const socket of io.sockets.sockets.values()) {
          if (socket.data.sessionId === sessionId) socket.disconnect(true);
        }
      } catch { /* Session validation also runs during each periodic refresh. */ }
      return;
    }
    if (channel !== statusChannel(config.prefix) || text.length > 256) return;
    try {
      const { submissionId } = JSON.parse(text);
      if (isValidUuid(submissionId)) void refresh(submissionId);
    } catch { /* Ignore malformed private-channel hints; periodic snapshots still reconcile. */ }
  });
  function close() {
    if (!closing) closing = (async () => {
      clearInterval(refreshTimer); abort.abort();
      await new Promise((resolve) => io.close(resolve));
      await Promise.allSettled([...inFlight.values()]);
      subscriber.disconnect(); tickets.disconnect();
    })();
    return closing;
  }
  try {
    let timer;
    try {
      await Promise.race([(async () => {
        await Promise.all([subscriber.connect(), tickets.connect()]);
        if (abort.signal.aborted) throw new Error("Socket startup cancelled");
        await subscriber.subscribe(statusChannel(config.prefix), sessionRevocationChannel(config.prefix)); subscribed = true;
      })(), new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error("Socket startup timed out")), 5000); })]);
    } finally { clearTimeout(timer); }
    server.listen(port ?? config.port, "127.0.0.1");
    await once(server, "listening");
    refreshTimer = setInterval(() => {
      const ids = new Set([...io.sockets.sockets.values()].map((socket) => socket.data.submissionId));
      for (const id of ids) void refresh(id);
    }, config.refreshIntervalMs);
    refreshTimer.unref();
    return { io, server, isReady, close, port: server.address().port };
  } catch {
    await close();
    throw new Error("Socket Service startup failed; check configuration, Redis and port");
  }
}
module.exports = { startSocketService };
