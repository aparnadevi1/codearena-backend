const express = require("express");
const healthRoutes = require("./routes/health.routes");
const problemRoutes = require("./routes/problem.routes");

const app = express();

app.use(express.json());
app.use("/health", healthRoutes);
app.use("/api/v1/problems", problemRoutes);

module.exports = app;
