function getQueueConfig(environment = process.env) {
  const redisUrl = environment.REDIS_URL || "redis://127.0.0.1:6380/2";
  let url;
  try { url = new URL(redisUrl); } catch { throw new Error("REDIS_URL must be a valid Redis URL"); }
  const databasePath = url.pathname || "/0";
  if (!["redis:", "rediss:"].includes(url.protocol) || !url.hostname || (url.port && Number(url.port) < 1) || url.search || url.hash ||
      !/^\/(?:[0-9]|1[0-5])$/.test(databasePath === "/" ? "/0" : databasePath)) {
    throw new Error("REDIS_URL must use redis/rediss and a database number from 0 to 15 without query or fragment");
  }
  const prefix = environment.SUBMISSION_QUEUE_PREFIX || "codearena-learning";
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(prefix)) {
    throw new Error("SUBMISSION_QUEUE_PREFIX must contain 1 to 80 letters, digits, underscores or hyphens");
  }
  return { redisUrl, prefix };
}

module.exports = { getQueueConfig };
