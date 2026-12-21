const Problem = require("../models/problem.model");
const { getSampleProblems } = require("../data/sample-problems");

async function seedSampleProblems() {
  const documents = getSampleProblems().map((sample) => new Problem(sample));
  await Promise.all(documents.map((document) => document.validate()));

  let inserted = 0;

  for (const document of documents) {
    const sample = document.toObject();
    const result = await Problem.updateOne(
      { _id: sample._id },
      { $setOnInsert: sample },
      { upsert: true, setDefaultsOnInsert: false }
    );
    inserted += result.upsertedCount;
  }

  return { inserted, preserved: documents.length - inserted };
}

module.exports = { seedSampleProblems };
