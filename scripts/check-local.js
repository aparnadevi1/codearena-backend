const checks = [
  ["Web Gateway", "http://127.0.0.1:4100/health"],
  ["Problem Service", "http://127.0.0.1:4101/health"],
  ["Submission Service", "http://127.0.0.1:4102/health"],
  ["Socket Service", "http://127.0.0.1:4104/health"],
  ["Auth Service", "http://127.0.0.1:4105/health"],
  ["Problem readiness", "http://127.0.0.1:4101/ready"],
  ["Submission readiness", "http://127.0.0.1:4102/ready"],
  ["Socket readiness", "http://127.0.0.1:4104/ready"],
  ["Auth readiness", "http://127.0.0.1:4105/ready"]
];

(async () => {
  let failed = false;
  for (const [name, url] of checks) {
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      console.log(`PASS ${name}`);
    } catch (error) {
      failed = true;
      console.error(`FAIL ${name}: ${error.message}`);
    }
  }
  if (failed) process.exitCode = 1;
})();
