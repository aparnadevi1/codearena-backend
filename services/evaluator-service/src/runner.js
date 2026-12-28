const { startExecutionWorker } = require("./workers/execution.worker");

async function runRunner(options = {}) {
  const runtime = await startExecutionWorker(options);
  let stopping = false;
  async function shutdown(code = 0) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    // Give active work 30 seconds, then cancel it and allow container cleanup.
    let forced;
    const deadline = setTimeout(() => {
      process.exitCode = 1;
      runtime.abort();
      forced = setTimeout(() => process.exit(1), 5000);
      forced.unref();
    }, 30000);
    deadline.unref();
    try { await runtime.close(); }
    catch { process.exitCode = 1; console.error("Runner cleanup failed"); }
    finally {
      clearTimeout(deadline); clearTimeout(forced);
      process.off("SIGINT", stop); process.off("SIGTERM", stop);
    }
  }
  const stop = () => { void shutdown(); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  runtime.running.catch(() => { void shutdown(1); });
  console.log("Docker execution worker ready");
  return runtime;
}
if (require.main === module) runRunner().catch((error) => { console.error(error.message); process.exitCode = 1; });
module.exports = { runRunner };
