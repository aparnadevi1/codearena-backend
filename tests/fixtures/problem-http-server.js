const http = require("node:http");
const { once } = require("node:events");
const { SUPPORTED_LANGUAGES } = require("../../shared/config/languages");

async function startProblemStub(problemId) {
  const requests = [];
  const state = { exists: true, allowedLanguages: [...SUPPORTED_LANGUAGES] };
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers });
    res.setHeader("Content-Type", "application/json");
    if (state.exists && req.method === "GET" && req.url === `/api/v1/problems/${problemId}`) {
      res.end(JSON.stringify({ success: true, data: {
        id: problemId, languageConfigs: state.allowedLanguages.map((language) => ({ language, starterCode: "" }))
      } }));
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ success: false, message: "Problem not found", data: null }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, requests, state, url: `http://127.0.0.1:${server.address().port}` };
}

module.exports = { startProblemStub };
