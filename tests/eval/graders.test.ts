import { describe, expect, it } from "vite-plus/test";

import { isBbehOfficialAnswerCorrect, gradeTaskAnswer } from "../../eval/grading/graders.js";

import type { CodeSandboxConfig, SandboxExecutionResult } from "../../eval/grading/code-sandbox.js";

async function fixtureCodeExecutor(request: {
  code: string;
  input: string;
}): Promise<SandboxExecutionResult> {
  await Promise.resolve();
  return {
    status: "completed",
    exitCode: 0,
    stdout: request.code === "print(2)" ? "2\n" : "1\n",
    stderr: "",
    reason: null,
  };
}

describe("deterministic corpus graders", () => {
  it("ports the pinned official BBEH evaluator behavior", () => {
    expect(isBbehOfficialAnswerCorrect("Ok The final answer is: \\boxed{4}.", "4")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("[Reasoning] The final answer is: \\boxed{4}.", "3")).toBe(
      false,
    );
    expect(isBbehOfficialAnswerCorrect("Alright! The answer is: 2, 3, 4", "2,3,4")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("Ok The answer is: (A)", "a")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("Ok The answer is: **25**\nHere's why.", "25.0")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("The answer is: [x]", "x")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("The answer is: answer?", "answer")).toBe(true);
  });

  it("leaves unsupported HMMT symbolic forms ungraded", async () => {
    const result = await gradeTaskAnswer(
      { graderId: "numeric-exact-v1", expectedAnswer: "\\sqrt{2}" },
      "\\sqrt{2}",
    );
    expect(result).toMatchObject({
      status: "ungraded",
      correct: null,
    });
    expect(result.reason).toMatch(/unsupported/i);
  });

  it("does not execute unsupported code languages", async () => {
    const result = await gradeTaskAnswer(
      {
        graderId: "code-sandbox-v1",
        expectedAnswer: "",
        graderData: { tests: [{ input: "", expectedOutput: "" }] },
      },
      "```java\nclass Main {}\n```",
      {
        codeSandbox: { image: `python:3.12@sha256:${"a".repeat(64)}` },
        codeExecutor: () => {
          throw new Error("Unsupported languages must not reach the sandbox.");
        },
      },
    );
    expect(result).toMatchObject({
      status: "ungraded",
      correct: null,
    });
    expect(result.reason).toMatch(/unsupported code language: java/i);
  });

  it("strips one Python code fence before grading and preserves exact test outcomes", async () => {
    const codeSandbox: CodeSandboxConfig = { image: `python:3.12@sha256:${"b".repeat(64)}` };
    const graderData = { tests: [{ input: "", expectedOutput: "2" }] };

    await expect(
      gradeTaskAnswer(
        { graderId: "code-sandbox-v1", expectedAnswer: "", graderData },
        "```python\nprint(2)\n```",
        { codeSandbox, codeExecutor: fixtureCodeExecutor },
      ),
    ).resolves.toMatchObject({ status: "graded", correct: true });

    await expect(
      gradeTaskAnswer(
        { graderId: "code-sandbox-v1", expectedAnswer: "", graderData },
        "```python\nprint(1)\n```",
        { codeSandbox, codeExecutor: fixtureCodeExecutor },
      ),
    ).resolves.toMatchObject({ status: "graded", correct: false });
  });
});
it("grades debugging JSON by diagnosis and case-sensitive evidence", async () => {
  const task = {
    graderId: "debugging-diagnosis-v1" as const,
    expectedAnswer: '{"cause":"wrong-key","observation":{"keys":["Alpha"]}}',
  };
  await expect(
    gradeTaskAnswer(task, '{\n  "observation": {"keys": ["Alpha"]},\n  "cause": "wrong-key"\n}'),
  ).resolves.toMatchObject({ correct: true });
  for (const answer of [
    '{"cause":"wrong-key","observation":{"keys":["alpha"]}}',
    '{"cause":"wrong-cause","observation":{"keys":["Alpha"]}}',
    '{"cause":"wrong-key"}',
  ]) {
    await expect(gradeTaskAnswer(task, answer)).resolves.toMatchObject({ correct: false });
  }
});
