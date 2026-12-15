const express = require("express");
const { requireAdmin } = require("../middleware/access.middleware");
const { getProblems, getProblem, createProblem, updateProblem, updateDescription, updateInputFormat, updateOutputFormat, updateConstraints, updateExamples, deleteProblem } = require("../controllers/problem.controller");

const router = express.Router();

router.get("/", getProblems);
router.get("/:id", getProblem);
router.post("/", requireAdmin, createProblem);
router.patch("/:id", requireAdmin, updateProblem);
router.patch("/:id/description", requireAdmin, updateDescription);
router.patch("/:id/input-format", requireAdmin, updateInputFormat);
router.patch("/:id/output-format", requireAdmin, updateOutputFormat);
router.patch("/:id/constraints", requireAdmin, updateConstraints);
router.patch("/:id/examples", requireAdmin, updateExamples);
router.delete("/:id", requireAdmin, deleteProblem);

module.exports = router;
