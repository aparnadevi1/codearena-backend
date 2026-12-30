const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");

const execFileAsync = promisify(execFile);
const root = path.resolve(__dirname, "..");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const children = new Map();
let stopping = false;

const applications = [
  ["problem-service", "services/problem-service/src/server.js"],
  ["submission-service", "services/submission-service/src/server.js"],
  ["evaluator-service", "services/evaluator-service/src/index.js"],
  ["docker-runner", "services/evaluator-service/src/runner.js"],
  ["socket-service", "services/socket-service/src/index.js"],
  ["auth-service", "services/auth-service/src/server.js"],
  ["web-gateway", "services/gateway-service/src/server.js"]
];

function print(name, stream, chunk) {
  for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) console.log(`[${name}] ${line}`);
}

async function command(file, args) {
  await execFileAsync(file, args, { cwd: root, env: process.env, windowsHide: true });
}

async function start(name, file) {
  const child = spawn(process.execPath, ["--env-file-if-exists=.env", file], {
    cwd: root,
    env: { ...process.env, FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  children.set(name, child);
  child.stdout.on("data", (chunk) => print(name, "stdout", chunk));
  child.stderr.on("data", (chunk) => print(name, "stderr", chunk));
  child.once("exit", (code, signal) => {
    children.delete(name);
    if (!stopping && code !== 0) {
      console.error(`[${name}] stopped unexpectedly (code ${code ?? "none"}, signal ${signal ?? "none"})`);
      void stop(1);
    }
  });
}

async function waitForHealth(name, url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "not responding";
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) { lastError = error.message; }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`${name} did not become healthy (${lastError})`);
}

async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  const running = [...children.values()];
  for (const child of running) child.kill("SIGINT");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  for (const child of running) if (!child.killed) child.kill();
  process.exitCode = exitCode;
}

async function main() {
  console.log("Starting MongoDB and Redis with Docker Compose…");
  await command("docker", ["compose", "-f", "docker-compose.local.yml", "up", "-d"]);
  if (!process.argv.includes("--skip-build")) {
    console.log("Building the React frontend and isolated language runners…");
    await command(npmCommand, ["run", "build:frontend"]);
    await command(npmCommand, ["run", "build:runners"]);
  }
  console.log("Starting CodeArena services…");
  for (const [name, file] of applications) await start(name, file);
  await waitForHealth("Problem Service", "http://127.0.0.1:4101/health");
  await waitForHealth("Submission Service", "http://127.0.0.1:4102/health");
  await waitForHealth("Socket Service", "http://127.0.0.1:4104/health");
  await waitForHealth("Auth Service", "http://127.0.0.1:4105/health");
  await waitForHealth("Web Gateway", "http://127.0.0.1:4100/health");
  await waitForHealth("Problem Service readiness", "http://127.0.0.1:4101/ready");
  await waitForHealth("Submission Service readiness", "http://127.0.0.1:4102/ready");
  await waitForHealth("Socket Service readiness", "http://127.0.0.1:4104/ready");
  await waitForHealth("Auth Service readiness", "http://127.0.0.1:4105/ready");
  console.log("CodeArena is ready at http://127.0.0.1:4100");
  console.log("Run `npm run seed` in another terminal if the problem list is empty.");
  console.log("Press Ctrl+C to stop application services. Docker data remains available for the next run.");
}

process.on("SIGINT", () => { void stop(); });
process.on("SIGTERM", () => { void stop(); });
main().catch(async (error) => { console.error(`Local startup failed: ${error.message}`); await stop(1); });
