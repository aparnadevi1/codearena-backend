const PORT = Number(process.env.SUBMISSION_PORT || 4102);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("SUBMISSION_PORT must be an integer between 1 and 65535");
}

module.exports = { PORT };
