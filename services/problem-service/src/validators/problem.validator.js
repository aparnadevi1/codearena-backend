function isValidTitle(title) {
  return (
    typeof title === "string" &&
    title.trim().length > 0 &&
    title.trim().length <= 200
  );
}

function isValidDifficulty(difficulty) {
  return ["Easy", "Medium", "Hard"].includes(difficulty);
}

function isValidDescription(description) {
  return (
    typeof description === "string" &&
    description.trim().length <= 20000
  );
}

function isValidInputFormat(inputFormat) {
  return (
    typeof inputFormat === "string" &&
    inputFormat.trim().length <= 5000
  );
}

function isValidOutputFormat(outputFormat) {
  return (
    typeof outputFormat === "string" &&
    outputFormat.trim().length <= 5000
  );
}

function isValidConstraints(constraints) {
  return (
    typeof constraints === "string" &&
    constraints.trim().length <= 5000
  );
}

function isValidExamples(examples) {
  if (!Array.isArray(examples) || examples.length > 10) {
    return false;
  }

  return examples.every((example) => {
    if (
      example === null ||
      typeof example !== "object" ||
      Array.isArray(example)
    ) {
      return false;
    }

    return (
      typeof example.input === "string" &&
      example.input.length <= 10000 &&
      typeof example.output === "string" &&
      example.output.length <= 10000 &&
      (
        example.explanation === undefined ||
        (
          typeof example.explanation === "string" &&
          example.explanation.trim().length <= 5000
        )
      )
    );
  });
}

module.exports = {
  isValidTitle,
  isValidDifficulty,
  isValidDescription,
  isValidInputFormat,
  isValidOutputFormat,
  isValidConstraints,
  isValidExamples
};
