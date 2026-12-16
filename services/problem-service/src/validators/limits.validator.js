function isValidTimeLimit(value) {
  return Number.isInteger(value) && value >= 100 && value <= 10000;
}

function isValidMemoryLimit(value) {
  return Number.isInteger(value) && value >= 16 && value <= 1024;
}

module.exports = { isValidTimeLimit, isValidMemoryLimit };
