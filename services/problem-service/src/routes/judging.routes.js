const express = require("express");
const { requireAdmin, requireEvaluator } = require("../middleware/access.middleware");
const { getTestCases, updateTestCases } = require("../controllers/test-case.controller");

const adminRouter = express.Router();
adminRouter.use(requireAdmin);
adminRouter.get("/:id/test-cases", getTestCases);
adminRouter.put("/:id/test-cases", updateTestCases);

const internalRouter = express.Router();
internalRouter.use(requireEvaluator);
internalRouter.get("/:id/judging", getTestCases);

module.exports = { adminRouter, internalRouter };
