class SubmissionQueueError extends Error {
  constructor(submission = null) {
    super(submission ? "Submission saved but queue dispatch could not be confirmed; retry using this submission ID" : "Submission queue is unavailable");
    this.name = "SubmissionQueueError";
    this.statusCode = 503;
    this.data = submission;
  }
}

module.exports = { SubmissionQueueError };
