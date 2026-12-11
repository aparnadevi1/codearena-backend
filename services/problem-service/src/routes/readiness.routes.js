const express = require("express");
const { readinessCheck } = require("../controllers/readiness.controller");

const router = express.Router();

router.get("/", readinessCheck);

module.exports = router;
