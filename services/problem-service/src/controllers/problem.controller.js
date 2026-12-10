// Temporary sample data. MongoDB will replace this list in a later lesson.
const problems = [
  {
    id: "1",
    title: "Sum Two Integers",
    difficulty: "Easy"
  },
  {
    id: "2",
    title: "Reverse a String",
    difficulty: "Easy"
  }
];

function getProblems(req, res) {
  res.status(200).json({
    success: true,
    message: "Problems fetched successfully",
    data: problems
  });
}

function getProblem(req, res) {
  const problemId = req.params.id;
  const problem = problems.find((item) => item.id === problemId);

  if (!problem) {
    return res.status(404).json({
      success: false,
      message: "Problem not found",
      data: null
    });
  }

  return res.status(200).json({
    success: true,
    message: "Problem fetched successfully",
    data: problem
  });
}

module.exports = { getProblems, getProblem };
