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

module.exports = { isValidTitle, isValidDifficulty };
