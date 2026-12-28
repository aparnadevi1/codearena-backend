const Redis = require("ioredis");
const { Queue } = require("bullmq");
const { getQueueConfig } = require("../config/queue.config");
const { SUBMISSION_QUEUE_NAME, EVALUATION_JOB_NAME } = require("../../../../shared/config/submission-queue");

let connection;
let queue;
let connecting;

function isQueueReady() {
  return Boolean(queue && !queue.closed && connection?.status === "ready");
}

async function closeQueue() {
  const currentQueue = queue;
  const currentConnection = connection;
  queue = undefined;
  connection = undefined;
  try {
    if (currentQueue) await currentQueue.close();
  } finally {
    currentConnection?.disconnect();
  }
}

async function connectQueue() {
  if (isQueueReady()) return queue;
  if (connecting) return connecting;
  connecting = (async () => {
    await closeQueue();
    const { redisUrl, prefix } = getQueueConfig();
    connection = new Redis(redisUrl, {
      lazyConnect: true, enableOfflineQueue: false,
      connectTimeout: 2000, commandTimeout: 3000, maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => Math.min(attempt * 200, 2000)
    });
    let reported = false;
    const reportError = () => {
      if (!reported) console.error("Submission queue Redis connection error");
      reported = true;
    };
    connection.on("error", reportError);
    connection.on("ready", () => { reported = false; });
    await connection.connect();
    queue = new Queue(SUBMISSION_QUEUE_NAME, {
      connection, prefix,
      defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: false, removeOnFail: false }
    });
    queue.on("error", reportError);
    await queue.waitUntilReady();
    return queue;
  })();
  try {
    return await connecting;
  } catch {
    await closeQueue();
    throw new Error("Submission queue Redis connection failed");
  } finally {
    connecting = undefined;
  }
}

async function publishSubmission(payload) {
  if (!isQueueReady()) throw new Error("Submission queue is unavailable");
  return await queue.add(EVALUATION_JOB_NAME, payload, { jobId: payload.submissionId });
}

function getSubmissionQueue() { return queue; }
function getQueueConnection() { return connection; }

module.exports = { connectQueue, closeQueue, isQueueReady, publishSubmission, getSubmissionQueue, getQueueConnection };
