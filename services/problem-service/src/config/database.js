const mongoose = require("mongoose");
const { MONGODB_URI } = require("./database.config");

async function connectDatabase() {
  await mongoose.connect(MONGODB_URI, {
    serverSelectionTimeoutMS: 5000
  });
  console.log("MongoDB connected");
}

module.exports = { connectDatabase };
