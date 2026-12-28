class SubmissionValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "SubmissionValidationError";
    this.statusCode = 400;
  }
}

module.exports = { SubmissionValidationError };
