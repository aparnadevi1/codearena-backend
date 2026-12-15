const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");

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
  testCases: {
    type: [testCaseSchema],
    default: [],
    select: false,
    validate: {
      validator: (testCases) => Array.isArray(testCases) && testCases.length <= 100,
      message: "At most 100 test cases are allowed"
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
