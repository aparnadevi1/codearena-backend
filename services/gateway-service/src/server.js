const { once } = require("node:events");
const { createGatewayApp } = require("./app");
const { getWebConfig } = require("./config");
async function startWebGateway({ config = getWebConfig(), port = config.port } = {}) {
  const app = createGatewayApp(config);
  const server = app.listen(port, "127.0.0.1");
  await once(server, "listening");
  let closing;
  return { app, server, port: server.address().port,
    close() { if (!closing) closing = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); return closing; }
  };
}
if (require.main === module) startWebGateway().then((runtime) => {
  console.log(`Local web gateway listening on ${runtime.port}`);
  let stopping = false;
  const stop = async () => {
    if (stopping) return; stopping = true;
    const timer = setTimeout(() => process.exit(1), 10000); timer.unref();
    try { await runtime.close(); } catch { process.exitCode = 1; }
    finally { clearTimeout(timer); process.off("SIGINT", stop); process.off("SIGTERM", stop); }
  };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
}).catch(() => { console.error("Local web gateway failed to start; check configuration and port"); process.exitCode = 1; });
module.exports = { startWebGateway };
