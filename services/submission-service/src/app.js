const express = require("express");
const healthRoutes = require("./routes/health.routes");
const submissionRoutes = require("./routes/submission.routes");
const { readinessCheck } = require("./controllers/readiness.controller");
const { ProblemServiceError } = require("./errors/problem-service.error");
const { SubmissionValidationError } = require("./errors/submission-validation.error");
const { SubmissionQueueError } = require("./errors/submission-queue.error");

const app = express();

app.use(express.json({ limit: "2mb" }));
app.use("/health", healthRoutes);
app.get("/ready", readinessCheck);
app.use("/api/v1/submissions", submissionRoutes);
app.use("/internal/v1/submissions", require("./routes/internal.routes"));
app.use("/internal/v1/user-submissions", require("./routes/user-submissions.routes"));

app.use((req, res) => {
  return res.status(404).json({ success: false, message: "Route not found", data: null });
});

app.use((err, req, res, next) => {
  if (err instanceof SubmissionQueueError) {
    return res.status(503).json({ success: false, message: err.message, data: err.data });
  }
  if (err instanceof ProblemServiceError || err instanceof SubmissionValidationError) {
    return res.status(err.statusCode).json({ success: false, message: err.message, data: null });
  }

  if (err.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Request body exceeds the 2 MiB limit", data: null });
  }

  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "Request body contains invalid JSON", data: null });
  }

  return next(err);
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  console.error(err);
  return res.status(500).json({ success: false, message: "Internal server error", data: null });
});

module.exports = app;
