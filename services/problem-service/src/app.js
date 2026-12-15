const express = require("express");
const healthRoutes = require("./routes/health.routes");
const readinessRoutes = require("./routes/readiness.routes");
const problemRoutes = require("./routes/problem.routes");
const { adminRouter, internalRouter } = require("./routes/judging.routes");

const app = express();

app.use(express.json({ limit: "2mb" }));
app.use("/health", healthRoutes);
app.use("/ready", readinessRoutes);
app.use("/api/v1/problems", problemRoutes);
app.use("/api/v1/admin/problems", adminRouter);
app.use("/internal/v1/problems", internalRouter);

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "Route not found",
    data: null
  });
});

app.use((err, req, res, next) => {
  if (err.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      message: "Request body exceeds the 2 MiB limit",
      data: null
    });
  }

  if (err.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      message: "Request body contains invalid JSON",
      data: null
    });
  }

  return next(err);
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  console.error(err);

  return res.status(500).json({
    success: false,
    message: "Internal server error",
    data: null
  });
});

module.exports = app;
