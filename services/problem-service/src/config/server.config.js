const PORT = Number(process.env.PORT || 4101);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

module.exports = { PORT };
