const Redis = require("ioredis");
const { Queue, Worker } = require("bullmq");
const { getEvaluatorConfig } = require("../config/evaluator.config");
const { prepareSubmission } = require("../services/preparation.service");
const { isValidUuid } = require("../../../../shared/validators/submission-input.validator");
const { SUBMISSION_QUEUE_NAME, EXECUTION_QUEUE_NAME } = require("../../../../shared/config/submission-queue");

async function startEvaluatorWorker({ processor = prepareSubmission, logger = console.log } = {}) {
  const config = getEvaluatorConfig();
  const consumer = new Redis(config.redisUrl, {
    lazyConnect: true, maxRetriesPerRequest: null, connectTimeout: 2000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000)
  });
  const producer = new Redis(config.redisUrl, {
    lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1,
    connectTimeout: 2000, commandTimeout: 3000, retryStrategy: (attempt) => Math.min(attempt * 200, 2000)
  });
  let worker;
  let executionQueue;
  let closing;
  let reported = false;
  const reportError = () => { if (!reported) logger("Evaluator Redis connection error"); reported = true; };
  consumer.on("error", reportError);
  producer.on("error", reportError);
  consumer.on("ready", () => { reported = false; });

  async function cleanup(force = false) {
    try {
      if (worker) await worker.close(force);
    } finally {
      try { if (executionQueue) await executionQueue.close(); }
      finally { consumer.disconnect(); producer.disconnect(); }
    }
  }

  try {
    await Promise.all([consumer.connect(), producer.connect()]);
    executionQueue = new Queue(EXECUTION_QUEUE_NAME, {
      connection: producer, prefix: config.prefix,
      defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: false, removeOnFail: false }
    });
    executionQueue.on("error", reportError);
    worker = new Worker(SUBMISSION_QUEUE_NAME, (job) => processor(job, executionQueue), {
      connection: consumer, prefix: config.prefix, concurrency: config.concurrency, autorun: false
    });
    worker.on("error", reportError);
    const safeId = (job) => isValidUuid(job?.id) ? job.id : "invalid-id";
    worker.on("completed", (job) => logger(`Evaluator prepared ${safeId(job)}`));
    worker.on("failed", (job) => logger(`Evaluator intake failed ${safeId(job)}`));
    let timer;
    try {
      await Promise.race([
        Promise.all([worker.waitUntilReady(), executionQueue.waitUntilReady()]),
        new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error("Evaluator Redis startup timed out")), 5000); })
      ]);
    } finally { clearTimeout(timer); }
    const running = worker.run();
    running.catch(reportError);
    return {
      worker, executionQueue, running,
      isReady: () => consumer.status === "ready" && producer.status === "ready" && worker.isRunning() && !closing,
      close() { if (!closing) closing = cleanup(); return closing; }
    };
  } catch {
    try { await cleanup(true); } catch { /* Both owned clients are disconnected in cleanup. */ }
    throw new Error("Evaluator Redis startup failed");
  }
}

module.exports = { startEvaluatorWorker };
