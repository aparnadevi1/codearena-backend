const { defineConfig } = require("@playwright/test");
module.exports = defineConfig({
  testDir: "./e2e", timeout: 60000, workers: 1, retries: 0,
  use: { browserName: "chromium", headless: true, viewport: { width: 1440, height: 1000 }, screenshot: "only-on-failure", trace: "retain-on-failure" },
  reporter: "list", outputDir: "../test-results"
});
