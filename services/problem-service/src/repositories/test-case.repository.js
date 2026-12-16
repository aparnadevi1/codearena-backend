const Problem = require("../models/problem.model");
const { defaultLanguageConfigs, copyLanguageConfigs } = require("../config/languages.config");

function toJudgingData(document) {
  return {
    problemId: document._id,
    timeLimitMs: document.timeLimitMs ?? 2000,
    memoryLimitMb: document.memoryLimitMb ?? 256,
    languageConfigs: copyLanguageConfigs(document.languageConfigs ?? defaultLanguageConfigs()),
    testCases: (document.testCases ?? []).map((testCase) => ({
      input: testCase.input,
      expectedOutput: testCase.expectedOutput,
      hidden: testCase.hidden
    }))
  };
}

async function findJudgingData(id) {
  const document = await Problem.findById(id).select("+testCases");
  return document ? toJudgingData(document) : undefined;
}

async function replaceTestCases(id, testCases) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { testCases } },
    { returnDocument: "after", runValidators: true }
  ).select("+testCases");

  return document ? toJudgingData(document) : undefined;
}

module.exports = { findJudgingData, replaceTestCases };
