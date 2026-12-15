const {
  findJudgingData,
  replaceTestCases
} = require("../repositories/test-case.repository");

async function getJudgingData(id) {
  return await findJudgingData(id);
}

async function editTestCases(id, testCases) {
  const cleanedCases = testCases.map((testCase) => ({
    input: testCase.input,
    expectedOutput: testCase.expectedOutput,
    hidden: testCase.hidden
  }));

  return await replaceTestCases(id, cleanedCases);
}

module.exports = { getJudgingData, editTestCases };
