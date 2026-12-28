function isValidTestCases(testCases) {
  if (!Array.isArray(testCases) || testCases.length > 100) {
    return false;
  }

  return [...testCases].every((testCase) => (
    testCase !== null &&
    typeof testCase === "object" &&
    !Array.isArray(testCase) &&
    typeof testCase.input === "string" &&
    testCase.input.length <= 10000 &&
    typeof testCase.expectedOutput === "string" &&
    testCase.expectedOutput.length <= 10000 &&
    typeof testCase.hidden === "boolean"
  ));
}

module.exports = { isValidTestCases };
