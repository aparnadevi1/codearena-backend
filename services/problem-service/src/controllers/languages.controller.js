const { isValidLanguageConfigs } = require("../validators/languages.validator");
const { copyLanguageConfigs } = require("../config/languages.config");
const { editProblemLanguages } = require("../services/problem.service");

async function updateLanguages(req, res) {
  const { languageConfigs } = req.body || {};

  if (!isValidLanguageConfigs(languageConfigs)) {
    return res.status(400).json({
      success: false,
      message: "Provide 1 to 3 unique python/cpp/java language configurations with string starterCode up to 20000 characters",
      data: null
    });
  }

  const problem = await editProblemLanguages(req.params.id, copyLanguageConfigs(languageConfigs));

  if (!problem) {
    return res.status(404).json({ success: false, message: "Problem not found", data: null });
  }

  return res.status(200).json({ success: true, message: "Problem languages replaced successfully", data: problem });
}

module.exports = { updateLanguages };
