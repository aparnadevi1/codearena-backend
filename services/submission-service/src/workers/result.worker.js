const Redis = require("ioredis");
const { Worker, UnrecoverableError } = require("bullmq");
const { getQueueConfig } = require("../config/queue.config");
const { RESULT_QUEUE_NAME, RESULT_JOB_NAME } = require("../../../../shared/config/submission-queue");
const { parseResultEnvelope } = require("../../../../shared/validators/execution-result.validator");
const { saveExecutionResult } = require("../repositories/submission.repository");

async function consumeResult(job, save = saveExecutionResult) {
  const envelope = parseResultEnvelope(job?.data);
  if (job?.name !== RESULT_JOB_NAME || !envelope || job.id !== envelope.submissionId) {
    throw new UnrecoverableError("Invalid submission result");
  }
  let outcome;
  try { outcome = await save(envelope); }
  catch { throw new Error("Submission result persistence unavailable"); }
  if (!["SAVED", "DUPLICATE"].includes(outcome)) throw new UnrecoverableError("Submission result conflicts with stored submission");
  return { submissionId: envelope.submissionId, outcome };
}

async function startResultWorker({ processor = consumeResult, logger = console.log } = {}) {
  const { redisUrl, prefix } = getQueueConfig();
  const connection = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: null, connectTimeout: 2000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000) });
  let worker, closing, reported = false;
  const report = () => { if (!reported) logger("Submission result worker connection error"); reported = true; };
  connection.on("error", report); connection.on("ready", () => { reported = false; });
  try {
    let timer;
    try {
      await Promise.race([connection.connect(), new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Result worker startup timed out")), 5000);
      })]);
    } finally { clearTimeout(timer); }
    worker = new Worker(RESULT_QUEUE_NAME, (job) => processor(job), { connection, prefix, concurrency: 1, autorun: false });
    worker.on("error", report);
    worker.on("failed", () => logger("Submission result attempt failed"));
    await worker.waitUntilReady();
    const running = worker.run(); running.catch(report);
    return { worker, running,
      isReady: () => connection.status === "ready" && worker.isRunning() && !closing,
      close() {
        if (!closing) closing = (async () => { try { await worker.close(); } finally { connection.disconnect(); } })();
        return closing;
      }
    };
  } catch {
    try { if (worker) await worker.close(true); } finally { connection.disconnect(); }
    throw new Error("Submission result worker startup failed");
  }
}
module.exports = { consumeResult, startResultWorker };
