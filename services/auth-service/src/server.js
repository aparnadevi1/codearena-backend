const { once } = require("node:events");
const Redis = require("ioredis");
const { getAuthConfig } = require("./config");
const { connectAuthStore } = require("./store");
const { createAuthApp } = require("./app");
async function startAuthService({ config = getAuthConfig(), port = config.port } = {}) {
  let store, server, closing;
  const redis = new Redis(config.redisUrl, { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 2000, commandTimeout: 3000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000) });
  redis.on("error", () => {});
  function close() {
    if (!closing) closing = (async () => {
      try { if (server?.listening) await new Promise((resolve) => server.close(resolve)); }
      finally { redis.disconnect(); if (store) await store.close(); }
    })();
    return closing;
  }
  try {
    store = await connectAuthStore(config.mongoUri); await redis.connect();
    const app = createAuthApp({ config, store, redis }); server = app.listen(port, "127.0.0.1"); await once(server, "listening");
    return { app, server, store, redis, port: server.address().port, close };
  } catch { await close(); throw Error("Auth Service failed to start; check MongoDB, Redis, configuration and port"); }
}
if (require.main === module) startAuthService().then((runtime) => {
  console.log(`Auth Service listening on ${runtime.port}`); let stopping = false;
  const stop = async () => {
    if (stopping) return; stopping = true;
    const timer = setTimeout(() => process.exit(1), 10000); timer.unref();
    try { await runtime.close(); } catch { process.exitCode = 1; }
    finally { clearTimeout(timer); process.off("SIGINT", stop); process.off("SIGTERM", stop); }
  };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}).catch(() => { console.error("Auth Service startup failed"); process.exitCode = 1; });
module.exports = { startAuthService };
