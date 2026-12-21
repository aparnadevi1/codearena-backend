const mongoose = require("mongoose");
const { connectDatabase } = require("../services/problem-service/src/config/database");
const { seedSampleProblems } = require("../services/problem-service/src/services/seed.service");

async function main() {
  try {
    await connectDatabase();
    const result = await seedSampleProblems();
    console.log(`Sample problems: ${result.inserted} inserted; ${result.preserved} existing records preserved.`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Problem seeding failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { main };
