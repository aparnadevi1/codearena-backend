const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { PassThrough } = require("node:stream");
const { EXECUTION_JOB_NAME } = require("../shared/config/submission-queue");
const { parseExecutionJob } = require("../services/evaluator-service/src/validators/execution.validator");
const { containerOptions, decodeLogs, safeResult, executeSubmission, createDocker } = require("../services/evaluator-service/src/containers/docker-runner");
const { processExecution } = require("../services/evaluator-service/src/workers/execution.worker");
const { startExecutionWorker } = require("../services/evaluator-service/src/workers/execution.worker");
const { Queue } = require("bullmq");
const Redis = require("ioredis");
const { setTimeout: delay } = require("node:timers/promises");
const { EXECUTION_QUEUE_NAME } = require("../shared/config/submission-queue");
const { prefix } = require("./fixtures/queue-test-env").configureQueueTests();

function payload(sourceCode = "print(sum(map(int, input().split())))", language = "python") {
  return { submissionId: randomUUID(), problemId: randomUUID(), sourceCode, language, timeLimitMs: 1000, memoryLimitMb: 128,
    testCases: [{ input: "2 3\n", expectedOutput: "5\n", hidden: false }, { input: "10 20\n", expectedOutput: "30\n", hidden: true }] };
}
function frame(value, channel = 1) {
  const body = Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
  const header = Buffer.alloc(8); header[0] = channel; header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}
function rawResult() {
  return { verdict: "ACCEPTED", passed: 2, total: 2, cases: [
    { verdict: "ACCEPTED", timeMs: 1, stdout: "5\n", stderr: "" },
    { verdict: "ACCEPTED", timeMs: 2, stdout: "HIDDEN_PRIVATE", stderr: "PRIVATE_ERR" }
  ] };
}
function fakeDocker(overrides = {}) {
  const events = [];
  const stream = new PassThrough(); stream.resume();
  const container = {
    attach: async () => stream, start: async () => events.push("start"), wait: async () => ({ StatusCode: 0 }),
    inspect: async () => ({ State: { OOMKilled: false } }), logs: async () => frame(rawResult()),
    kill: async () => events.push("kill"), remove: async () => events.push("remove"), ...overrides
  };
  return { events, container, docker: { createContainer: async () => container } };
}

test("Prepared execution validates IDs, job name, limits and cases, then whitelists fields", async () => {
  const data = payload();
  const job = { id: data.submissionId, name: EXECUTION_JOB_NAME, data: { ...data, secret: "discard" } };
  assert.deepEqual(parseExecutionJob(job), data);
  for (const change of [{ timeLimitMs: 0 }, { memoryLimitMb: 1 }, { testCases: [] }, { sourceCode: " " }, { language: "sh" }]) {
    assert.equal(parseExecutionJob({ ...job, data: { ...data, ...change } }), undefined);
  }
  assert.equal(parseExecutionJob({ ...job, id: randomUUID() }), undefined);
  assert.equal(parseExecutionJob({ ...job, name: "wrong" }), undefined);
  await assert.rejects(processExecution({ ...job, name: "wrong" }), { name: "UnrecoverableError" });
});

test("Container configuration isolates network, filesystem, processes and resources without host mounts or payload environment", () => {
  const data = payload(); const options = containerOptions(data); const host = options.HostConfig;
  assert.equal(host.NetworkMode, "none"); assert.equal(options.NetworkDisabled, true);
  assert.equal(host.ReadonlyRootfs, true); assert.deepEqual(host.CapDrop, ["ALL"]);
  assert.equal(host.Memory, host.MemorySwap); assert.equal(host.PidsLimit, 64);
  assert.equal(host.NanoCpus, 1000000000); assert.equal(host.Binds, undefined); assert.equal(host.Privileged, undefined);
  assert.deepEqual(host.SecurityOpt, ["no-new-privileges:true"]);
  assert.equal(host.LogConfig.Config.compress, "false");
  assert.equal(JSON.stringify(options).includes(data.sourceCode), false);
  assert.equal(options.Env.some((item) => /PAYLOAD|API_KEY|REDIS/.test(item)), false);
});

test("Result whitelist strips hidden output and rejects inconsistent or malformed responses", () => {
  const data = payload(); const raw = rawResult(); const result = safeResult(raw, data);
  assert.equal(result.cases[0].stdout, "5\n"); assert.equal(result.cases[1].stdout, undefined);
  assert.equal(JSON.stringify(result).includes("PRIVATE"), false);
  assert.throws(() => safeResult({ ...raw, passed: 1 }, data));
  assert.throws(() => safeResult({ ...raw, verdict: "SYSTEM_ERROR" }, data));
  assert.throws(() => safeResult({ ...raw, cases: [] }, data));
  assert.equal(safeResult({ verdict: "COMPILATION_ERROR", passed: 0, total: 2, cases: [], message: "internal" }, data).message, "Compilation failed");
  assert.equal(decodeLogs(Buffer.concat([frame("ignored", 2), frame("ok")])), "ok");
  assert.throws(() => decodeLogs(Buffer.from([1, 2])));
});

test("Docker success and every failure path remove the owned container and sanitize errors", async () => {
  const data = payload();
  for (const overrides of [ {}, { start: async () => { throw new Error("PRIVATE"); } },
    { logs: async () => frame("invalid JSON") }, { wait: async () => ({ StatusCode: 1 }) } ]) {
    const fake = fakeDocker(overrides);
    if (Object.keys(overrides).length) await assert.rejects(executeSubmission(data, { docker: fake.docker }), /Execution infrastructure unavailable/);
    else assert.equal((await executeSubmission(data, { docker: fake.docker })).verdict, "ACCEPTED");
    assert.equal(fake.events.at(-1), "remove");
  }
  const oom = fakeDocker({ inspect: async () => ({ State: { OOMKilled: true } }) });
  assert.equal((await executeSubmission(data, { docker: oom.docker })).verdict, "MEMORY_LIMIT_EXCEEDED");
  assert.equal(oom.events.at(-1), "remove");
});

test("Cancellation kills active containers and cleanup failures are reported safely", async () => {
  const controller = new AbortController();
  const fake = fakeDocker({ wait: async ({ abortSignal }) => {
    controller.abort();
    abortSignal.throwIfAborted();
  } });
  await assert.rejects(executeSubmission(payload(), { docker: fake.docker, signal: controller.signal }), /Execution infrastructure unavailable/);
  assert.ok(fake.events.includes("kill")); assert.equal(fake.events.at(-1), "remove");
  const broken = fakeDocker({ remove: async () => { throw new Error("PRIVATE docker details"); } });
  await assert.rejects(executeSubmission(payload(), { docker: broken.docker }), /^Error: Runner container cleanup failed$/);
  await assert.rejects(startExecutionWorker({ docker: { ping: async () => { throw new Error("PRIVATE socket path"); } }, logger: () => {} }),
    /^Error: Runner startup failed\. Check Redis, Docker and built runner images\.$/);
});

const real = { skip: process.env.TEST_DOCKER !== "1", timeout: 180000 };
test("Real Docker accepts Python, C++17 and Java21, compares multiple cases and removes containers", real, async () => {
  const programs = {
    python: "print(sum(map(int, input().split())))",
    cpp: "#include <iostream>\nint main(){long a,b;std::cin>>a>>b;std::cout<<a+b<<'\\n';}",
    java: "import java.util.Scanner; public class Main {public static void main(String[] args){Scanner s=new Scanner(System.in);System.out.println(s.nextInt()+s.nextInt());}}"
  };
  const docker = createDocker();
  for (const [language, source] of Object.entries(programs)) {
    const data = payload(source, language);
    const result = await executeSubmission(data, { docker });
    assert.equal(result.verdict, "ACCEPTED", language); assert.equal(result.passed, 2);
    assert.equal(result.cases[1].stdout, undefined);
    const remaining = await docker.listContainers({ all: true, filters: JSON.stringify({ label: ["codearena.submission=" + data.submissionId] }) });
    assert.equal(remaining.length, 0);
  }
});

test("Real Docker distinguishes wrong answer, compilation, runtime, time, output and memory failures", real, async () => {
  for (const [source, verdict] of [
    ["print(999)", "WRONG_ANSWER"], ["def broken(:", "COMPILATION_ERROR"],
    ["raise ValueError('bad input')", "RUNTIME_ERROR"], ["while True: pass", "TIME_LIMIT_EXCEEDED"],
    ["print('x' * 100000)", "OUTPUT_LIMIT_EXCEEDED"], ["x = bytearray(512 * 1024 * 1024)", "MEMORY_LIMIT_EXCEEDED"]
  ]) {
    const data = payload(source); data.timeLimitMs = 200;
    assert.equal((await executeSubmission(data)).verdict, verdict, verdict);
  }
  for (const language of ["cpp", "java"]) {
    assert.equal((await executeSubmission(payload("not a valid program", language))).verdict, "COMPILATION_ERROR");
  }
});

test("Real Docker preserves significant whitespace and prevents secret, network and root filesystem access", real, async () => {
  const data = payload("import sys\nsys.stdout.write(sys.stdin.read())");
  data.testCases = [
    { input: "  a  b\n\n", expectedOutput: "  a  b\r\n", hidden: false },
    { input: "a b", expectedOutput: "a  b", hidden: true }
  ];
  const result = await executeSubmission(data);
  assert.deepEqual(result.cases.map((item) => item.verdict), ["ACCEPTED", "WRONG_ANSWER"]);
  const isolated = payload("import os, socket\nassert os.getuid() == 10001\nassert not any('API_KEY' in k or 'PAYLOAD' in k for k in os.environ)\ntry:\n open('/root/secret', 'w')\n raise AssertionError('root write')\nexcept PermissionError: pass\ntry:\n socket.create_connection(('1.1.1.1', 80), .1)\n raise AssertionError('network')\nexcept OSError: pass\nprint(sum(map(int,input().split())))");
  assert.equal((await executeSubmission(isolated)).verdict, "ACCEPTED");
});

test("Real Docker streams large valid judging payloads without environment/argument size limits", real, async () => {
  const data = payload("import sys\nsys.stdout.write(sys.stdin.read())");
  data.testCases = Array.from({ length: 100 }, () => ({ input: "\u0c05".repeat(10000), expectedOutput: "\u0c05".repeat(10000), hidden: true }));
  const result = await executeSubmission(data);
  assert.equal(result.verdict, "ACCEPTED"); assert.equal(result.passed, 100);
  assert.equal(result.cases.some((item) => "stdout" in item || "stderr" in item), false);
});

test("Execution worker consumes Redis jobs, retains safe verdicts, retries infrastructure errors and rejects malformed jobs once", {
  skip: !process.env.TEST_REDIS_URL, timeout: 30000
}, async () => {
  const connection = new Redis(process.env.TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue(EXECUTION_QUEUE_NAME, { connection, prefix });
  queue.on("error", () => {});
  const fake = fakeDocker();
  fake.docker.ping = async () => "OK";
  fake.docker.getImage = () => ({ inspect: async () => ({}) });
  let runtime;
  let calls = 0;
  try {
    runtime = await startExecutionWorker({ docker: fake.docker, logger: () => {}, processor: async (job, options) => {
      calls++;
      if (calls === 1) throw new Error("Execution infrastructure unavailable");
      return processExecution(job, options);
    } });
    const data = payload();
    await queue.add(EXECUTION_JOB_NAME, data, { jobId: data.submissionId, attempts: 3, backoff: { type: "fixed", delay: 20 } });
    async function terminal(id, state) {
      for (let i = 0; i < 500; i++) {
        const job = await queue.getJob(id);
        if (job && await job.getState() === state) {
          const latest = await queue.getJob(id);
          if (latest.finishedOn) return latest;
        }
        await delay(20);
      }
      throw new Error("Execution job did not reach expected state");
    }
    const done = await terminal(data.submissionId, "completed");
    assert.equal(done.returnvalue.verdict, "ACCEPTED");
    assert.equal(done.attemptsStarted, 2);
    assert.equal(JSON.stringify(done.returnvalue).includes("PRIVATE"), false);
    const invalid = payload(); invalid.testCases = [];
    await queue.add(EXECUTION_JOB_NAME, invalid, { jobId: invalid.submissionId, attempts: 3 });
    const failed = await terminal(invalid.submissionId, "failed");
    assert.equal(failed.attemptsStarted, 1); assert.equal(failed.failedReason, "Invalid prepared submission");
    const firstClose = runtime.close(); assert.equal(runtime.close(), firstClose); await firstClose;
  } finally {
    if (runtime) await runtime.close();
    await queue.close(); connection.disconnect();
  }
});

test("Real Docker execution worker returns a verdict for a prepared Redis submission", {
  skip: process.env.TEST_DOCKER !== "1" || !process.env.TEST_REDIS_URL, timeout: 60000
}, async () => {
  const connection = new Redis(process.env.TEST_REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue(EXECUTION_QUEUE_NAME, { connection, prefix }); queue.on("error", () => {});
  let runtime;
  try {
    runtime = await startExecutionWorker({ logger: () => {} });
    const data = payload();
    await queue.add(EXECUTION_JOB_NAME, data, { jobId: data.submissionId, attempts: 1 });
    let completed;
    for (let i = 0; i < 1000; i++) {
      const job = await queue.getJob(data.submissionId);
      const state = await job.getState();
      if (state === "failed") assert.fail((await queue.getJob(job.id)).failedReason);
      if (state === "completed") {
        const latest = await queue.getJob(job.id);
        if (latest.finishedOn) { completed = latest; break; }
      }
      await delay(20);
    }
    assert.equal(completed?.returnvalue.verdict, "ACCEPTED");
    assert.equal(completed.returnvalue.passed, 2);
  } finally {
    if (runtime) await runtime.close();
    await queue.close(); connection.disconnect();
  }
});
