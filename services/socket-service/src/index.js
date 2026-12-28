const { startSocketService } = require("./server");
async function runSocketService(options = {}) {
  const runtime = await startSocketService(options);
  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    const timer = setTimeout(() => { console.error("Socket shutdown timed out"); process.exit(1); }, 10000);
    timer.unref();
    try { await runtime.close(); }
    catch { console.error("Socket cleanup failed"); process.exitCode = 1; }
    finally { clearTimeout(timer); process.off("SIGINT", stop); process.off("SIGTERM", stop); }
  }
  const stop = () => { void shutdown(); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  console.log(`Socket Service listening on ${runtime.port}`);
  return runtime;
}
if (require.main === module) runSocketService().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { runSocketService };
