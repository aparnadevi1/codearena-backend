const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { images } = require("../services/evaluator-service/src/containers/docker-runner");
for (const [language, image] of Object.entries(images)) {
  execFileSync("docker", ["build", "-f", "runners/" + language + "/Dockerfile", "-t", image, "."], {
    cwd: path.join(__dirname, ".."), stdio: "inherit"
  });
}
