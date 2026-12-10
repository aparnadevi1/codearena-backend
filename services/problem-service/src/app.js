const express = require("express");
const healthRoutes = require("./routes/health.routes");
const problemRoutes = require("./routes/problem.routes");

const app = express();

app.use(express.json());
app.use("/health", healthRoutes);
app.use("/api/v1/problems", problemRoutes);

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "Route not found",
    data: null
  });
});

app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      message: "Request body contains invalid JSON",
      data: null
    });
  }

  return next(err);
});

module.exports = app;
