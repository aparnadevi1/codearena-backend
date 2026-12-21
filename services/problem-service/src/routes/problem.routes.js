const express = require("express");
const { requireAdmin } = require("../middleware/access.middleware");
const { updateLimits } = require("../controllers/limits.controller");
const { updateLanguages } = require("../controllers/languages.controller");
const { updateDifficulty } = require("../controllers/difficulty.controller");
const { updateTags } = require("../controllers/tags.controller");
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
router.patch("/:id/limits", requireAdmin, updateLimits);
router.patch("/:id/difficulty", requireAdmin, updateDifficulty);
router.patch("/:id/tags", requireAdmin, updateTags);
router.put("/:id/languages", requireAdmin, updateLanguages);
router.delete("/:id", requireAdmin, deleteProblem);

module.exports = router;
