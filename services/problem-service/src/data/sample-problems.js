function starterLanguages() {
  return [
    { language: "python", starterCode: "import sys\n\ndef main():\n    # TODO: read stdin and write the answer to stdout.\n    pass\n\nif __name__ == '__main__':\n    main()\n" },
    { language: "cpp", starterCode: "#include <iostream>\n\nint main() {\n    // TODO: read stdin and write the answer to stdout.\n    return 0;\n}\n" },
    { language: "java", starterCode: "import java.io.*;\n\npublic class Main {\n    public static void main(String[] args) throws Exception {\n        // TODO: read stdin and write the answer to stdout.\n    }\n}\n" }
  ];
}

function getSampleProblems() {
  return [
    {
      _id: "11111111-1111-4111-8111-111111111111",
      title: "Sum Two Integers",
      difficulty: "Easy",
      description: "Read two integers and print their sum.",
      inputFormat: "One line containing two space-separated integers a and b.",
      outputFormat: "Print one integer, a + b, followed by a newline.",
      constraints: "-1000000000 <= a, b <= 1000000000",
      examples: [{ input: "2 3\n", output: "5\n", explanation: "Adding 2 and 3 gives 5." }],
      testCases: [
        { input: "2 3\n", expectedOutput: "5\n", hidden: false },
        { input: "-7 10\n", expectedOutput: "3\n", hidden: true },
        { input: "0 0\n", expectedOutput: "0\n", hidden: true },
        { input: "1000000000 1000000000\n", expectedOutput: "2000000000\n", hidden: true }
      ],
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      languageConfigs: starterLanguages()
    },
    {
      _id: "22222222-2222-4222-8222-222222222222",
      title: "Reverse a String",
      difficulty: "Easy",
      description: "Read one line and print its characters in reverse order. Spaces within the line are part of the string. The input line ending is not part of the string.",
      inputFormat: "One line containing a possibly empty string of printable ASCII characters.",
      outputFormat: "Print the reversed string followed by a newline.",
      constraints: "0 <= string length <= 1000. Characters are printable ASCII (codes 32 through 126).",
      examples: [{ input: "hello\n", output: "olleh\n", explanation: "The characters of hello in reverse order form olleh." }],
      testCases: [
        { input: "hello\n", expectedOutput: "olleh\n", hidden: false },
        { input: "a b\n", expectedOutput: "b a\n", hidden: true },
        { input: " x \n", expectedOutput: " x \n", hidden: true },
        { input: "\n", expectedOutput: "\n", hidden: true }
      ],
      timeLimitMs: 2000,
      memoryLimitMb: 256,
      languageConfigs: starterLanguages()
    }
  ];
}

module.exports = { getSampleProblems };
