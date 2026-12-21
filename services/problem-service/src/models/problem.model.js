const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { SUPPORTED_LANGUAGES, defaultLanguageConfigs } = require("../config/languages.config");
const { isValidLanguageConfigs } = require("../validators/languages.validator");
const { isValidTags } = require("../validators/tags.validator");

const exampleSchema = new mongoose.Schema(
  {
    input: {
      type: String,
      maxlength: 10000,
      default: ""
    },
    output: {
      type: String,
      maxlength: 10000,
      default: ""
    },
    explanation: {
      type: String,
      trim: true,
      maxlength: 5000,
      default: ""
    }
  },
  { _id: false }
);

const testCaseSchema = new mongoose.Schema(
  {
    input: { type: String, maxlength: 10000, default: "" },
    expectedOutput: { type: String, maxlength: 10000, default: "" },
    hidden: { type: Boolean, required: true }
  },
  { _id: false }
);

const languageConfigSchema = new mongoose.Schema(
  {
    language: { type: String, enum: SUPPORTED_LANGUAGES, required: true },
    starterCode: { type: String, maxlength: 20000, default: "" }
  },
  { _id: false }
);

const problemSchema = new mongoose.Schema({
  _id: {
    type: String,
    default: randomUUID
  },
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 200
  },
  description: {
    type: String,
    trim: true,
    maxlength: 20000,
    default: ""
  },
  inputFormat: {
    type: String,
    trim: true,
    maxlength: 5000,
    default: ""
  },
  outputFormat: {
    type: String,
    trim: true,
    maxlength: 5000,
    default: ""
  },
  constraints: {
    type: String,
    trim: true,
    maxlength: 5000,
    default: ""
  },
  examples: {
    type: [exampleSchema],
    default: []
  },
  tags: {
    type: [{ type: String, cast: false }],
    castNonArrays: false,
    default: [],
    validate: {
      validator: isValidTags,
      message: "Provide at most 10 unique lowercase alphanumeric tags, separated internally by single hyphens, up to 30 characters each"
    }
  },
  testCases: {
    type: [testCaseSchema],
    default: [],
    select: false,
    validate: {
      validator: (testCases) => Array.isArray(testCases) && testCases.length <= 100,
      message: "At most 100 test cases are allowed"
    }
  },
  languageConfigs: {
    type: [languageConfigSchema],
    default: defaultLanguageConfigs,
    validate: {
      validator: isValidLanguageConfigs,
      message: "Provide 1 to 3 unique python/cpp/java language configurations with string starterCode up to 20000 characters"
    }
  },
  timeLimitMs: {
    type: Number,
    default: 2000,
    min: 100,
    max: 10000,
    required: true,
    validate: {
      validator: Number.isInteger,
      message: "Time limit must be an integer"
    }
  },
  memoryLimitMb: {
    type: Number,
    default: 256,
    min: 16,
    max: 1024,
    required: true,
    validate: {
      validator: Number.isInteger,
      message: "Memory limit must be an integer"
    }
  },
  difficulty: {
    type: String,
    enum: ["Easy", "Medium", "Hard"],
    default: "Easy",
    required: true
  }
});

const Problem = mongoose.model("Problem", problemSchema);

module.exports = Problem;
