const Problem = require("../models/problem.model");
const { defaultLanguageConfigs, copyLanguageConfigs } = require("../config/languages.config");
const { escapeSearchText } = require("../validators/list-query.validator");

function toProblem(document) {
  return {
    id: document._id,
    title: document.title,
    difficulty: document.difficulty,
    tags: [...(document.tags ?? [])],
    description: document.description ?? "",
    inputFormat: document.inputFormat ?? "",
    outputFormat: document.outputFormat ?? "",
    constraints: document.constraints ?? "",
    timeLimitMs: document.timeLimitMs ?? 2000,
    memoryLimitMb: document.memoryLimitMb ?? 256,
    languageConfigs: copyLanguageConfigs(document.languageConfigs ?? defaultLanguageConfigs()),
    examples: (document.examples ?? []).map((example) => ({
      input: example.input,
      output: example.output,
      explanation: example.explanation ?? ""
    }))
  };
}

async function findProblemById(id) {
  const document = await Problem.findById(id);
  return document ? toProblem(document) : undefined;
}

async function findProblems({ difficulty, tag, search = "", page = 1, limit = 20 } = {}) {
  const filter = difficulty === undefined ? {} : { difficulty };

  if (tag !== undefined) {
    filter.tags = tag;
  }

  if (search) {
    filter.title = new RegExp(escapeSearchText(search), "i");
  }

  const skip = (page - 1) * limit;
  const [documents, total] = await Promise.all([
    Problem.find(filter).sort({ _id: 1 }).skip(skip).limit(limit),
    Problem.countDocuments(filter)
  ]);

  return { problems: documents.map(toProblem), total };
}

async function insertProblem({
  title,
  difficulty,
  description,
  inputFormat,
  outputFormat,
  constraints,
  examples,
  tags,
  timeLimitMs,
  memoryLimitMb,
  languageConfigs
}) {
  const document = await Problem.create({
    title,
    difficulty,
    description,
    inputFormat,
    outputFormat,
    constraints,
    examples,
    tags,
    timeLimitMs,
    memoryLimitMb,
    languageConfigs
  });

  return toProblem(document);
}

async function updateProblemTitle(id, title) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { title } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemDescription(id, description) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { description } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemInputFormat(id, inputFormat) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { inputFormat } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemOutputFormat(id, outputFormat) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { outputFormat } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemConstraints(id, constraints) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { constraints } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemExamples(id, examples) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { examples } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemLimits(id, { timeLimitMs, memoryLimitMb }) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { timeLimitMs, memoryLimitMb } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemLanguages(id, languageConfigs) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { languageConfigs } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function removeProblemById(id) {
  const result = await Problem.deleteOne({ _id: id });
  return result.deletedCount === 1;
}

async function updateProblemDifficulty(id, difficulty) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { difficulty } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

async function updateProblemTags(id, tags) {
  const document = await Problem.findByIdAndUpdate(
    id,
    { $set: { tags } },
    { returnDocument: "after", runValidators: true }
  );

  return document ? toProblem(document) : undefined;
}

module.exports = {
  findProblemById,
  findProblems,
  insertProblem,
  updateProblemTitle,
  updateProblemDescription,
  updateProblemInputFormat,
  updateProblemOutputFormat,
  updateProblemConstraints,
  updateProblemExamples,
  removeProblemById,
  updateProblemLimits,
  updateProblemLanguages,
  updateProblemDifficulty,
  updateProblemTags
};
