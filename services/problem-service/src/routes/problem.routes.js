const express = require("express");
const { getProblems, getProblem, createProblem, updateProblem, updateDescription, updateInputFormat, deleteProblem } = require("../controllers/problem.controller");

const router = express.Router();

router.get("/", getProblems);
router.get("/:id", getProblem);
router.post("/", createProblem);
router.patch("/:id", updateProblem);
router.patch("/:id/description", updateDescription);
router.patch("/:id/input-format", updateInputFormat);
router.delete("/:id", deleteProblem);

module.exports = router;
