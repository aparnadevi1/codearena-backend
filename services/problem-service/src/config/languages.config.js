const SUPPORTED_LANGUAGES = Object.freeze(["python", "cpp", "java"]);

function defaultLanguageConfigs() {
  return SUPPORTED_LANGUAGES.map((language) => ({ language, starterCode: "" }));
}

function copyLanguageConfigs(configs) {
  return configs.map((config) => ({ language: config.language, starterCode: config.starterCode }));
}

module.exports = { SUPPORTED_LANGUAGES, defaultLanguageConfigs, copyLanguageConfigs };
