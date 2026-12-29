const { spawnSync } = require("node:child_process");
const path = require("node:path");
const action = process.argv[2];
if (!["install", "test"].includes(action)) throw Error("Choose install or test");
const args = action === "install" ? ["install", ...(process.env.CI ? ["--with-deps"] : []), "--only-shell", "chromium"] : ["test", "--config=frontend/playwright.config.cjs"];
const result = spawnSync(process.execPath, [require.resolve("@playwright/test/cli"), ...args], {
  cwd: path.join(__dirname, ".."), stdio: "inherit",
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(__dirname, "../.cache/playwright") }
});
process.exitCode = result.status ?? 1;
