const Docker = require("dockerode");
const { randomUUID } = require("node:crypto");
const images = Object.freeze({ python: "codearena-learning-runner-python:1", cpp: "codearena-learning-runner-cpp:1", java: "codearena-learning-runner-java:1" });
const verdicts = new Set(["ACCEPTED", "WRONG_ANSWER", "COMPILATION_ERROR", "RUNTIME_ERROR", "TIME_LIMIT_EXCEEDED", "MEMORY_LIMIT_EXCEEDED", "OUTPUT_LIMIT_EXCEEDED"]);

function createDocker() {
  return new Docker({ socketPath: process.env.DOCKER_SOCKET || (process.platform === "win32" ? "//./pipe/dockerDesktopLinuxEngine" : "/var/run/docker.sock") });
}

function containerOptions(payload) {
  const memory = Math.max(512, payload.memoryLimitMb + (payload.language === "java" ? 256 : 64)) * 1024 * 1024;
  return {
    Image: images[payload.language], Cmd: ["python3", "-I", "/opt/runner.py"], User: "0:0", WorkingDir: "/workspace",
    OpenStdin: true, StdinOnce: true, AttachStdin: true, Tty: false, NetworkDisabled: true,
    Env: ["HOME=/workspace", "PYTHONDONTWRITEBYTECODE=1"],
    Labels: { "codearena.learning": "true", "codearena.submission": payload.submissionId },
    HostConfig: {
      NetworkMode: "none", Memory: memory, MemorySwap: memory, NanoCpus: 1000000000, PidsLimit: 64,
      ReadonlyRootfs: true, CapDrop: ["ALL"], CapAdd: ["SETUID", "SETGID", "CHOWN", "KILL"],
      SecurityOpt: ["no-new-privileges:true"],
      Tmpfs: { "/workspace": "rw,exec,nosuid,nodev,size=64m,mode=1777", "/tmp": "rw,noexec,nosuid,nodev,size=16m,mode=1777" },
      LogConfig: { Type: "local", Config: { "max-size": "4m", "max-file": "1", compress: "false" } }
    }
  };
}

function decodeLogs(buffer) {
  const parts = [];
  for (let offset = 0; offset < buffer.length;) {
    if (buffer.length - offset < 8) throw new Error("Invalid Docker log frame");
    const channel = buffer[offset];
    const length = buffer.readUInt32BE(offset + 4);
    offset += 8;
    if (length > buffer.length - offset) throw new Error("Invalid Docker log frame");
    if (channel === 1) parts.push(buffer.subarray(offset, offset + length));
    offset += length;
  }
  return Buffer.concat(parts).toString("utf8");
}

function safeResult(result, payload) {
  const total = payload.testCases.length;
  if (!result || !verdicts.has(result.verdict) || !Array.isArray(result.cases) || result.total !== total ||
      !Number.isInteger(result.passed) || result.passed < 0 || result.passed > total) throw new Error("Invalid runner response");
  if (result.verdict === "COMPILATION_ERROR") {
    if (result.cases.length || result.passed !== 0) throw new Error("Invalid runner response");
    return { submissionId: payload.submissionId, verdict: result.verdict, passed: 0, total, cases: [], message: "Compilation failed" };
  }
  if (result.cases.length !== total) throw new Error("Invalid runner response");
  const cases = result.cases.map((item, index) => {
    if (!item || !verdicts.has(item.verdict) || item.verdict === "COMPILATION_ERROR" || !Number.isFinite(item.timeMs) || item.timeMs < 0 ||
        typeof item.stdout !== "string" || typeof item.stderr !== "string") throw new Error("Invalid runner response");
    const hidden = payload.testCases[index].hidden;
    return { index: index + 1, verdict: item.verdict, timeMs: item.timeMs, hidden,
      ...(hidden ? {} : { stdout: item.stdout.slice(0, 4096), stderr: item.stderr.slice(0, 4096) }) };
  });
  const passed = cases.filter((item) => item.verdict === "ACCEPTED").length;
  const verdict = cases.find((item) => item.verdict !== "ACCEPTED")?.verdict || "ACCEPTED";
  if (passed !== result.passed || verdict !== result.verdict) throw new Error("Inconsistent runner response");
  return { submissionId: payload.submissionId, verdict, passed, total, cases };
}

async function executeSubmission(payload, { docker = createDocker(), signal } = {}) {
  let container, stream, timer;
  let aborted = false;
  let expired = false;
  let createAttempted = false;
  const deadline = new AbortController();
  const activeSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  const apiSignal = () => AbortSignal.any([activeSignal, AbortSignal.timeout(10000)]);
  const kill = () => { if (container) void container.kill({ abortSignal: AbortSignal.timeout(5000) }).catch(() => {}); };
  const abort = () => { aborted = true; kill(); };
  const name = "codearena-learning-" + randomUUID();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    if (signal?.aborted) throw new Error("Runner stopped");
    timer = setTimeout(() => { expired = true; deadline.abort(); kill(); }, 45000 + payload.testCases.length * (payload.timeLimitMs + 1000));
    createAttempted = true;
    container = await docker.createContainer({ ...containerOptions(payload), name, abortSignal: apiSignal() });
    // Only the trusted supervisor receives the complete payload, through stdin.
    stream = await container.attach({ stream: true, stdin: true, stdout: false, stderr: false, hijack: true, abortSignal: apiSignal() });
    stream.on("error", () => {});
    await container.start({ abortSignal: apiSignal() });
    if (aborted) { kill(); throw new Error("Runner stopped"); }
    stream.end(JSON.stringify(payload));
    const exit = await container.wait({ abortSignal: activeSignal });
    clearTimeout(timer);
    if (aborted) throw new Error("Runner stopped");
    const state = await container.inspect({ abortSignal: apiSignal() });
    if (expired) throw new Error("Supervisor deadline exceeded");
    if (state.State.OOMKilled) {
      return { submissionId: payload.submissionId, verdict: "MEMORY_LIMIT_EXCEEDED",
        passed: 0, total: payload.testCases.length, cases: [] };
    }
    if (exit.StatusCode !== 0) throw new Error("Runner container failed");
    const logs = await container.logs({ stdout: true, stderr: true, abortSignal: apiSignal() });
    if (logs.length > 2 * 1024 * 1024) throw new Error("Runner response too large");
    return safeResult(JSON.parse(decodeLogs(logs)), payload);
  } catch {
    throw new Error("Execution infrastructure unavailable");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    stream?.destroy();
    if (container) {
      try { await container.remove({ force: true, abortSignal: AbortSignal.timeout(5000) }); }
      catch { throw new Error("Runner container cleanup failed"); }
    } else if (createAttempted) {
      // A timed-out create request may have created its named container before the response was lost.
      try { await docker.getContainer(name).remove({ force: true, abortSignal: AbortSignal.timeout(5000) }); }
      catch (error) { if (error.statusCode !== 404) throw new Error("Runner container cleanup failed"); }
    }
  }
}
module.exports = { createDocker, images, containerOptions, decodeLogs, safeResult, executeSubmission };
