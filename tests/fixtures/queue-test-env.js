const assert = require("node:assert/strict");
const { after } = require("node:test");
const { randomUUID } = require("node:crypto");
const { Queue } = require("bullmq");
const { EXECUTION_QUEUE_NAME, RESULT_QUEUE_NAME } = require("../../shared/config/submission-queue");
const { connectQueue, closeQueue } = require("../../services/submission-service/src/queues/submission.queue");

function configureQueueTests() {
  const previous = { REDIS_URL: process.env.REDIS_URL, SUBMISSION_QUEUE_PREFIX: process.env.SUBMISSION_QUEUE_PREFIX };
  const prefix = "codearena-test-" + randomUUID();
  process.env.SUBMISSION_QUEUE_PREFIX = prefix;
  if (process.env.TEST_REDIS_URL) process.env.REDIS_URL = process.env.TEST_REDIS_URL;
  after(async () => {
    try {
      if (process.env.TEST_REDIS_URL) {
        const queue = await connectQueue();
        assert.equal(queue.opts.prefix, prefix);
        assert.match(prefix, /^codearena-test-[0-9a-f-]{36}$/);
        for (const name of [EXECUTION_QUEUE_NAME, RESULT_QUEUE_NAME]) {
          const executionQueue = new Queue(name, { connection: await queue.getBackend().client, prefix });
          executionQueue.on("error", () => {});
          try { await executionQueue.obliterate({ force: true }); } finally { await executionQueue.close(); }
        }
        await queue.obliterate({ force: true });
      }
    } finally {
      await closeQueue();
      for (const [name, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
    }
  });
  return { prefix };
}

module.exports = { configureQueueTests };
