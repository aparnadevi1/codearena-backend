const http = require("node:http");
const { once } = require("node:events");

async function startJudgingStub(problemId, serviceKey) {
  const state = {
    requests: [], pending: [], status: 200, failures: 0, hold: false, holdBody: false, invalidJson: false,
    data: {
      problemId, timeLimitMs: 2000, memoryLimitMb: 256,
      languageConfigs: [{ language: "python", starterCode: "" }],
      testCases: [{ input: "2 3\n", expectedOutput: "HIDDEN_EXPECTED\n", hidden: true }]
    }
  };
  const reply = (res) => {
    if (res.destroyed) return;
    res.setHeader("Content-Type", "application/json");
    res.statusCode = state.status;
    res.end(state.invalidJson ? "not JSON" : JSON.stringify({ success: true, data: state.data }));
  };
  state.release = () => {
    for (const res of state.pending.splice(0)) {
      if (res.headersSent) { if (!res.destroyed) res.end('"data":null}'); }
      else reply(res);
    }
  };
  const server = http.createServer((req, res) => {
    state.requests.push({ method: req.method, url: req.url, headers: req.headers });
    if (req.url !== `/internal/v1/problems/${problemId}/judging` || req.headers["x-service-key"] !== serviceKey) {
      res.statusCode = 401; res.end("private upstream details"); return;
    }
    if (state.failures > 0) { state.failures -= 1; res.statusCode = 500; res.end("temporary failure"); return; }
    if (state.hold || state.holdBody) {
      if (state.holdBody) { res.writeHead(200, { "Content-Type": "application/json" }); res.write('{"success":true,'); }
      state.pending.push(res); return;
    }
    reply(res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, state, url: `http://127.0.0.1:${server.address().port}` };
}

module.exports = { startJudgingStub };
