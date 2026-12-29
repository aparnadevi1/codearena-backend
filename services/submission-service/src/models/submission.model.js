const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { SUPPORTED_LANGUAGES } = require("../../../../shared/config/languages");
const { isValidUuid, isValidSourceCode, MAX_SOURCE_CODE_LENGTH } = require("../validators/submission.validator");
const { TERMINAL_STATUSES, parseResult } = require("../../../../shared/validators/execution-result.validator");
const caseSchema = new mongoose.Schema({
  index: { type: Number, cast: false }, verdict: { type: String, cast: false }, timeMs: { type: Number, cast: false },
  hidden: { type: Boolean, cast: false }, stdout: { type: String, cast: false }, stderr: { type: String, cast: false }
}, { _id: false });
const resultSchema = new mongoose.Schema({
  verdict: { type: String, cast: false }, passed: { type: Number, cast: false }, total: { type: Number, cast: false },
  cases: { type: [caseSchema], default: undefined }, message: { type: String, cast: false }
}, { _id: false });

const submissionSchema = new mongoose.Schema({
  _id: { type: String, default: randomUUID },
  userId: { type: String, cast: false, default: null, immutable: true, index: true, validate: (value) => value === null || isValidUuid(value) },
  problemId: { type: String, cast: false, required: true, validate: isValidUuid },
  language: { type: String, cast: false, required: true, enum: SUPPORTED_LANGUAGES },
  sourceCode: {
    type: String, cast: false, required: true, maxlength: MAX_SOURCE_CODE_LENGTH,
    validate: isValidSourceCode, select: false
  },
  status: { type: String, required: true, enum: ["PENDING", "QUEUED", ...TERMINAL_STATUSES], default: "PENDING" },
  result: { type: resultSchema, default: undefined, validate: (value) => value === undefined || Boolean(parseResult(value.toObject())) },
  completedAt: { type: Date, default: undefined }
}, { timestamps: true, bufferCommands: false });

submissionSchema.pre("validate", function () {
  if (TERMINAL_STATUSES.includes(this.status) && (!this.result || !this.completedAt || this.status !== this.result.verdict)) {
    this.invalidate("status", "Terminal submissions require a matching result and completion time");
  }
});

module.exports = mongoose.model("Submission", submissionSchema);
