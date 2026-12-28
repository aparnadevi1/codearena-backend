const SUBMISSION_MONGODB_URI = process.env.SUBMISSION_MONGODB_URI ||
  "mongodb://127.0.0.1:27018/codearena_submissions_learning";

module.exports = { SUBMISSION_MONGODB_URI };
