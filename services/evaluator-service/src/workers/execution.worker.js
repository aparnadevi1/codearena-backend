const Redis = require("ioredis");
const { Worker, UnrecoverableError } = require("bullmq");
const { getQueueConfig } = require("../../../../shared/config/redis-queue.config");
const { EXECUTION_QUEUE_NAME } = require("../../../../shared/config/submission-queue");
const { parseExecutionJob } = require("../validators/execution.validator");
const { createDocker, images, executeSubmission } = require("../containers/docker-runner");

async function processExecution(job, options) {
  const payload = parseExecutionJob(job);
  if (!payload) throw new UnrecoverableError("Invalid prepared submission");
  return executeSubmission(payload, options);
}

async function startExecutionWorker({ docker = createDocker(), processor = processExecution, logger = console.log } = {}) {
  const config = getQueueConfig();
  const connection = new Redis(config.redisUrl, {
    lazyConnect: true, maxRetriesPerRequest: null, connectTimeout: 2000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000)
  });
  const controller = new AbortController();
  let worker, closing, reported = false;
  const report = () => { if (!reported) logger("Execution worker infrastructure error"); reported = true; };
  connection.on("error", report);
  connection.on("ready", () => { reported = false; });
  try {
    // Fail startup if Docker or any required runner image is unavailable.
    let timer;
    try {
      await Promise.race([
        (async () => {
          await docker.ping();
          await Promise.all(Object.values(images).map((image) => docker.getImage(image).inspect()));
          if (controller.signal.aborted) throw new Error("Runner startup stopped");
          await connection.connect();
        })(),
        new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error("Runner startup timed out")), 10000); })
      ]);
    } finally { clearTimeout(timer); }
    worker = new Worker(EXECUTION_QUEUE_NAME, (job) => processor(job, { docker, signal: controller.signal }), {
      connection, prefix: config.prefix, concurrency: 1, autorun: false
    });
    worker.on("error", report);
    // Never log source code, expected outputs, Redis URLs or raw Docker errors.
    worker.on("completed", () => logger("Execution result ready"));
    worker.on("failed", () => logger("Execution attempt failed"));
    await worker.waitUntilReady();
    const running = worker.run();
    running.catch(report);
    return {
      worker, running,
      abort: () => controller.abort(),
      close() {
        if (!closing) closing = (async () => {
          try { await worker.close(); } finally { connection.disconnect(); }
        })();
        return closing;
      }
    };
  } catch {
    controller.abort();
    try { if (worker) await worker.close(true); } finally { connection.disconnect(); }
    throw new Error("Runner startup failed. Check Redis, Docker and built runner images.");
  }
}
module.exports = { processExecution, startExecutionWorker };
