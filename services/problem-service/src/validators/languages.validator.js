const { SUPPORTED_LANGUAGES } = require("../config/languages.config");

function isValidLanguageConfigs(configs) {
  if (!Array.isArray(configs) || configs.length < 1 || configs.length > 3) {
    return false;
  }

  if (!configs.every((config) => (
    config !== null &&
    typeof config === "object" &&
    !Array.isArray(config) &&
    SUPPORTED_LANGUAGES.includes(config.language) &&
    typeof config.starterCode === "string" &&
    config.starterCode.length <= 20000
  ))) {
    return false;
  }

  return new Set(configs.map((config) => config.language)).size === configs.length;
}

module.exports = { isValidLanguageConfigs };
