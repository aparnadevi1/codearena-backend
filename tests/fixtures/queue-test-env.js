const assert = require("node:assert/strict");
const { after } = require("node:test");
const { randomUUID } = require("node:crypto");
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
