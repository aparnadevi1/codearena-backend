const mongoose = require("mongoose");
const { SUBMISSION_MONGODB_URI } = require("./database.config");

async function connectDatabase() {
  await mongoose.connect(SUBMISSION_MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  console.log("Submission MongoDB connected");
}

module.exports = { connectDatabase };
