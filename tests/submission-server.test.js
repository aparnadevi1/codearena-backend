const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fork, spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const net = require("node:net");
const path = require("node:path");

const root = path.join(__dirname, "..");
const serverPath = path.join(root, "services/submission-service/src/server.js");

function deadline(promise, ms = 10000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error("Test operation timed out")), ms); })
  ]).finally(() => clearTimeout(timer));
}

function messageFrom(child, type) {
  return deadline(new Promise((resolve, reject) => {
    function onMessage(message) {
      if (message.type === type) { cleanup(); resolve(message); }
    }
    function onExit() { cleanup(); reject(new Error("Child exited before " + type)); }
    function cleanup() { child.off("message", onMessage); child.off("exit", onExit); }
    child.on("message", onMessage);
    child.once("exit", onExit);
  }));
}

async function childServer(timeout = 10000) {
  const child = fork(path.join(__dirname, "fixtures/submission-server-child.js"), [], {
    cwd: root, env: { ...process.env, TEST_SHUTDOWN_TIMEOUT_MS: String(timeout) },
    stdio: ["ignore", "pipe", "pipe", "ipc"]
  });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  const exit = once(child, "exit");
  try {
    const { port } = await messageFrom(child, "ready");
    return { child, port, exit, output: () => output };
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function cleanupChild(child) {
  if (child.exitCode === null && child.signalCode === null) {
    const exit = once(child, "exit");
    child.kill();
    await deadline(exit);
  }
}

test("submission port configuration uses its own variable, defaults and integer bounds", () => {
  for (const [value, expected] of [[undefined, 4102], ["", 4102], ["4202", 4202], ["1", 1], ["65535", 65535]]) {
    const env = { ...process.env, PORT: "4999" };
    if (value === undefined) delete env.SUBMISSION_PORT; else env.SUBMISSION_PORT = value;
    const result = spawnSync(process.execPath, ["-e", "console.log(require('./services/submission-service/src/config/server.config').PORT)"], {
      cwd: root, env, encoding: "utf8", timeout: 15000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), String(expected));
  }
  for (const value of ["0", "-1", "65536", "4102.5", "text", "Infinity"]) {
    const result = spawnSync(process.execPath, [serverPath], {
      cwd: root, env: { ...process.env, SUBMISSION_PORT: value }, encoding: "utf8", timeout: 15000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /SUBMISSION_PORT must be an integer/);
    assert.ok(!result.stdout.includes("running on port"));
  }
});

test("submission app reports health and consistent 404, malformed JSON and body-limit errors", async () => {
  const app = require("../services/submission-service/src/app");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const health = await fetch(base + "/health");
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { success: true, message: "Submission service is running" });
    const cases = [
      ["/missing", "GET", undefined, 404, "Route not found"],
      ["/api/v1/submissions", "POST", "{}", 404, "Route not found"],
      ["/api/v1/submissions", "POST", "{", 400, "Request body contains invalid JSON"],
      ["/api/v1/submissions", "POST", JSON.stringify({ sourceCode: "a".repeat(2 * 1024 * 1024) }), 413, "Request body exceeds the 2 MiB limit"]
    ];
    for (const [url, method, body, status, message] of cases) {
      const response = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body }) });
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), { success: false, message, data: null });
    }
    assert.equal((await fetch(base + "/health")).status, 200);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test("submission startup exits with code 1 when its port is occupied", async () => {
  const blocker = net.createServer();
  blocker.listen(0, "127.0.0.1");
  await once(blocker, "listening");
  const child = spawn(process.execPath, [serverPath], {
    cwd: root, env: { ...process.env, SUBMISSION_PORT: String(blocker.address().port) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  try {
    const [code] = await deadline(once(child, "exit"));
    assert.equal(code, 1);
    assert.match(output, /EADDRINUSE/);
    assert.ok(!output.includes("running on port"));
  } finally {
    blocker.close();
    await cleanupChild(child);
  }
});

test("submission server starts independently and shuts down normally with code 0", async () => {
  const runtime = await childServer();
  try {
    const response = await fetch(`http://127.0.0.1:${runtime.port}/health`);
    assert.equal(response.status, 200);
    runtime.child.send("SIGINT");
    const [code] = await deadline(runtime.exit);
    assert.equal(code, 0, runtime.output());
    assert.match(runtime.output(), /shutdown complete/);
  } finally {
    await cleanupChild(runtime.child);
  }
});

async function partialRequest(runtime) {
  const socket = net.connect({ host: "127.0.0.1", port: runtime.port });
  await once(socket, "connect");
  const started = messageFrom(runtime.child, "request-started");
  socket.write("GET /health HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 7\r\nConnection: close\r\n\r\n{\"a\":");
  await started;
  return socket;
}

test("submission shutdown drains an active request and handles duplicate signals once", async () => {
  const runtime = await childServer();
  let socket;
  try {
    socket = await partialRequest(runtime);
    let response = "";
    socket.on("data", (data) => { response += data; });
    const end = once(socket, "end");
    const shutdownStarted = messageFrom(runtime.child, "signal-handled");
    runtime.child.send("SIGTERM");
    runtime.child.send("SIGINT");
    await shutdownStarted;
    assert.equal(runtime.child.exitCode, null);
    socket.write("1}");
    await deadline(end);
    assert.match(response, /HTTP\/1.1 200/);
    assert.match(response, /Submission service is running/);
    const [code] = await deadline(runtime.exit);
    assert.equal(code, 0, runtime.output());
    assert.equal((runtime.output().match(/received\. Shutting down/g) || []).length, 1);
  } finally {
    if (socket) socket.destroy();
    await cleanupChild(runtime.child);
  }
});

test("submission shutdown deadline exits with code 1 for an unfinished request", async () => {
  const runtime = await childServer(200);
  let socket;
  try {
    socket = await partialRequest(runtime);
    socket.on("error", () => {});
    socket.resume();
    runtime.child.send("SIGTERM");
    const [code] = await deadline(runtime.exit);
    assert.equal(code, 1, runtime.output());
    assert.match(runtime.output(), /shutdown timed out/);
  } finally {
    if (socket) socket.destroy();
    await cleanupChild(runtime.child);
  }
});
