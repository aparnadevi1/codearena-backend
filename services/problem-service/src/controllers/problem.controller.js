const { isValidTimeLimit, isValidMemoryLimit } = require("../validators/limits.validator");
const { isValidLanguageConfigs } = require("../validators/languages.validator");
const { parseListQuery } = require("../validators/list-query.validator");
const { isValidTag, isValidTags } = require("../validators/tags.validator");
const { defaultLanguageConfigs, copyLanguageConfigs } = require("../config/languages.config");
const {
  isValidTitle,
  isValidDifficulty,
  isValidDescription,
  isValidInputFormat,
  isValidOutputFormat,
  isValidConstraints,
  isValidExamples
} = require("../validators/problem.validator");
const {
  getProblemById,
  listProblems,
  addProblem,
  editProblemTitle,
  editProblemDescription,
  editProblemInputFormat,
  editProblemOutputFormat,
  editProblemConstraints,
  editProblemExamples,
  deleteProblemById
} = require("../services/problem.service");

async function getProblems(req, res) {
  const difficulty = req.query.difficulty;
  const tag = req.query.tag;

  if (tag !== undefined && !isValidTag(tag)) {
    return res.status(400).json({ success: false, message: "Tag must be a lowercase alphanumeric slug of 1 to 30 characters", data: null });
  }

  if (difficulty !== undefined && !isValidDifficulty(difficulty)) {
    return res.status(400).json({
      success: false,
      message: "Difficulty must be Easy, Medium or Hard",
      data: null
    });
  }

  const options = parseListQuery(req.query);

  if (!options) {
    return res.status(400).json({
      success: false,
      message: "Page must be an integer from 1 to 10000; limit from 1 to 100; search must be text of at most 100 characters",
      data: null
    });
  }

  const result = await listProblems({ ...options, difficulty, tag });

  return res.status(200).json({
    success: true,
    message: "Problems fetched successfully",
    data: result.data,
    pagination: result.pagination
  });
}

async function getProblem(req, res) {
  const problemId = req.params.id;
  const problem = await getProblemById(problemId);

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem fetched successfully",
    data: problem
  });
}

async function createProblem(req, res) {
  const {
    title,
    difficulty = "Easy",
    description = "",
    inputFormat = "",
    outputFormat = "",
    constraints = "",
    examples = [],
    tags = [],
    timeLimitMs = 2000,
    memoryLimitMb = 256,
    languageConfigs = defaultLanguageConfigs()
  } = req.body || {};

  if (!isValidTitle(title)) {
    return res.status(400).json({
      success: false,
      message: "Title must be a non-empty string of at most 200 characters",
      data: null
    });
  }

  if (!isValidDifficulty(difficulty)) {
    return res.status(400).json({
      success: false,
      message: "Difficulty must be Easy, Medium or Hard",
      data: null
    });
  }

  if (!isValidDescription(description)) {
    return res.status(400).json({
      success: false,
      message: "Description must be a string of at most 20000 characters",
      data: null
    });
  }

  if (!isValidInputFormat(inputFormat)) {
    return res.status(400).json({
      success: false,
      message: "Input format must be a string of at most 5000 characters",
      data: null
    });
  }

  if (!isValidOutputFormat(outputFormat)) {
    return res.status(400).json({
      success: false,
      message: "Output format must be a string of at most 5000 characters",
      data: null
    });
  }

  if (!isValidConstraints(constraints)) {
    return res.status(400).json({
      success: false,
      message: "Constraints must be a string of at most 5000 characters",
      data: null
    });
  }

  if (!isValidExamples(examples)) {
    return res.status(400).json({
      success: false,
      message: "Examples must contain at most 10 valid input/output examples",
      data: null
    });
  }

  if (!isValidTimeLimit(timeLimitMs) || !isValidMemoryLimit(memoryLimitMb)) {
    return res.status(400).json({
      success: false,
      message: "Time limit must be an integer from 100 to 10000 ms; memory limit must be an integer from 16 to 1024 MB",
      data: null
    });
  }

  if (!isValidLanguageConfigs(languageConfigs)) {
    return res.status(400).json({
      success: false,
      message: "Provide 1 to 3 unique python/cpp/java language configurations with string starterCode up to 20000 characters",
      data: null
    });
  }

  const cleanedExamples = examples.map((example) => ({
    input: example.input,
    output: example.output,
    explanation: (example.explanation ?? "").trim()
  }));

  if (!isValidTags(tags)) {
    return res.status(400).json({
      success: false,
      message: "Provide at most 10 unique lowercase alphanumeric tags, separated internally by single hyphens, up to 30 characters each",
      data: null
    });
  }

  const problem = await addProblem({
    title: title.trim(),
    difficulty,
    description: description.trim(),
    inputFormat: inputFormat.trim(),
    outputFormat: outputFormat.trim(),
    constraints: constraints.trim(),
    examples: cleanedExamples,
    tags: [...tags],
    timeLimitMs,
    memoryLimitMb,
    languageConfigs: copyLanguageConfigs(languageConfigs)
  });

  return res.status(201).json({
    success: true,
    message: "Problem created successfully",
    data: problem
  });
}

async function updateProblem(req, res) {
  const existingProblem = await getProblemById(req.params.id);

  if (!existingProblem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  const { title } = req.body || {};

  if (!isValidTitle(title)) {
    return res.status(400).json({
      success: false,
      message: "Title must be a non-empty string of at most 200 characters",
      data: null
    });
  }

  const problem = await editProblemTitle(
    req.params.id,
    title.trim()
  );

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem updated successfully",
    data: problem
  });
}

async function updateDescription(req, res) {
  const existingProblem = await getProblemById(req.params.id);

  if (!existingProblem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  const { description } = req.body || {};

  if (!isValidDescription(description)) {
    return res.status(400).json({
      success: false,
      message: "Description must be a string of at most 20000 characters",
      data: null
    });
  }

  const problem = await editProblemDescription(
    req.params.id,
    description.trim()
  );

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem description updated successfully",
    data: problem
  });
}

async function updateInputFormat(req, res) {
  const existingProblem = await getProblemById(req.params.id);

  if (!existingProblem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  const { inputFormat } = req.body || {};

  if (!isValidInputFormat(inputFormat)) {
    return res.status(400).json({
      success: false,
      message: "Input format must be a string of at most 5000 characters",
      data: null
    });
  }

  const problem = await editProblemInputFormat(
    req.params.id,
    inputFormat.trim()
  );

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem input format updated successfully",
    data: problem
  });
}

async function updateOutputFormat(req, res) {
  const existingProblem = await getProblemById(req.params.id);

  if (!existingProblem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  const { outputFormat } = req.body || {};

  if (!isValidOutputFormat(outputFormat)) {
    return res.status(400).json({
      success: false,
      message: "Output format must be a string of at most 5000 characters",
      data: null
    });
  }

  const problem = await editProblemOutputFormat(
    req.params.id,
    outputFormat.trim()
  );

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem output format updated successfully",
    data: problem
  });
}

async function updateConstraints(req, res) {
  const existingProblem = await getProblemById(req.params.id);

  if (!existingProblem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  const { constraints } = req.body || {};

  if (!isValidConstraints(constraints)) {
    return res.status(400).json({
      success: false,
      message: "Constraints must be a string of at most 5000 characters",
      data: null
    });
  }

  const problem = await editProblemConstraints(
    req.params.id,
    constraints.trim()
  );

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem constraints updated successfully",
    data: problem
  });
}

async function updateExamples(req, res) {
  const existingProblem = await getProblemById(req.params.id);

  if (!existingProblem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  const { examples } = req.body || {};

  if (!isValidExamples(examples)) {
    return res.status(400).json({
      success: false,
      message: "Examples must contain at most 10 valid input/output examples",
      data: null
    });
  }

  const cleanedExamples = examples.map((example) => ({
    input: example.input,
    output: example.output,
    explanation: (example.explanation ?? "").trim()
  }));

  const problem = await editProblemExamples(
    req.params.id,
    cleanedExamples
  );

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem examples updated successfully",
    data: problem
  });
}

async function deleteProblem(req, res) {
  const deleted = await deleteProblemById(req.params.id);

  if (!deleted) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(204).end();
}

module.exports = { getProblems, getProblem, createProblem, updateProblem, updateDescription, updateInputFormat, updateOutputFormat, updateConstraints, updateExamples, deleteProblem };
