const express = require("express");
const { getProblems, getProblem, createProblem, updateProblem, updateDescription, updateInputFormat, updateOutputFormat, updateConstraints, updateExamples, deleteProblem } = require("../controllers/problem.controller");

const router = express.Router();

router.get("/", getProblems);
router.get("/:id", getProblem);
router.post("/", createProblem);
router.patch("/:id", updateProblem);
router.patch("/:id/description", updateDescription);
router.patch("/:id/input-format", updateInputFormat);
router.patch("/:id/output-format", updateOutputFormat);
router.patch("/:id/constraints", updateConstraints);
router.patch("/:id/examples", updateExamples);
router.delete("/:id", deleteProblem);

module.exports = router;
