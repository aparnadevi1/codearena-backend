class ProblemServiceError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "ProblemServiceError";
    this.statusCode = statusCode;
  }
}

module.exports = { ProblemServiceError };
