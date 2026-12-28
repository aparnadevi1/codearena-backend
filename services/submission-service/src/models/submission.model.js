const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { SUPPORTED_LANGUAGES } = require("../../../../shared/config/languages");
const { isValidUuid, isValidSourceCode, MAX_SOURCE_CODE_LENGTH } = require("../validators/submission.validator");

const submissionSchema = new mongoose.Schema({
  _id: { type: String, default: randomUUID },
  problemId: { type: String, cast: false, required: true, validate: isValidUuid },
  language: { type: String, cast: false, required: true, enum: SUPPORTED_LANGUAGES },
  sourceCode: {
    type: String, cast: false, required: true, maxlength: MAX_SOURCE_CODE_LENGTH,
    validate: isValidSourceCode, select: false
  },
  status: { type: String, required: true, enum: ["PENDING", "QUEUED"], default: "PENDING" }
}, { timestamps: true, bufferCommands: false });

module.exports = mongoose.model("Submission", submissionSchema);
