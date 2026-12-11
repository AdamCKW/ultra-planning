import { describe, expect, it } from "vite-plus/test";

import { isBbehOfficialAnswerCorrect, gradeTaskAnswer } from "../../../eval/grading/graders.js";

import type {
  CodeSandboxConfig,
  SandboxExecutionResult,
} from "../../../eval/grading/code-sandbox.js";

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
  it("requires both the evidence answer and complete gold support", async () => {
    const task: Parameters<typeof gradeTaskAnswer>[0] = {
      graderId: "evidence-support-v1",
      expectedAnswer: "New York",
      graderData: {
        answerField: "answer",
        acceptedAnswers: ["New York", "NY"],
        candidateParagraphIds: ["p1", "p2", "p3"],
        goldParagraphIds: ["p1", "p2"],
      },
    };

    await expect(
      gradeTaskAnswer(task, JSON.stringify({ answer: "NY", support: ["p1"] })),
    ).resolves.toMatchObject({ status: "graded", correct: false });
    await expect(
      gradeTaskAnswer(task, JSON.stringify({ answer: "Boston", support: ["p1", "p2"] })),
    ).resolves.toMatchObject({ status: "graded", correct: false });
    await expect(
      gradeTaskAnswer(task, JSON.stringify({ answer: "New York", support: ["p1", "p2"] })),
    ).resolves.toMatchObject({ status: "graded", correct: true });
  });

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

  it("requires every meeting in a schedule to be valid and allows alternative times", async () => {
    const task = {
      graderId: "natural-plan-meeting-v2" as const,
      expectedAnswer: "",
      graderData: {
        dayStart: 540,
        dayEnd: 780,
        startLocation: "Park",
        travelMinutes: { Park: { Park: 0, Marina: 15 }, Marina: { Park: 20 } },
        meetings: [
          { id: "Ada", location: "Park", earliestStart: 540, latestEnd: 600, durationMinutes: 20 },
          {
            id: "Bea",
            location: "Marina",
            earliestStart: 580,
            latestEnd: 790,
            durationMinutes: 30,
          },
        ],
        targetMeetingCount: 2,
      },
    };
    const first = { meetingId: "Ada", startMinute: 550, endMinute: 570 };
    const second = { meetingId: "Bea", startMinute: 585, endMinute: 615 };
    for (const schedule of [
      [first, second],
      [
        { ...first, startMinute: 540, endMinute: 563 },
        { ...second, startMinute: 580 },
      ],
    ]) {
      await expect(gradeTaskAnswer(task, JSON.stringify(schedule))).resolves.toMatchObject({
        correct: true,
      });
    }
    for (const schedule of [
      [first, second, { ...second, meetingId: "Unknown" }],
      [first, second, second],
      [first, second, { ...second, startMinute: 700, endMinute: 730 }],
      [second, first],
      [first, { ...second, startMinute: 584 }],
      [first, { ...second, endMinute: 614 }],
      [
        { ...first, endMinute: 601 },
        { ...second, startMinute: 616, endMinute: 646 },
      ],
      [first, { ...second, startMinute: 755, endMinute: 785 }],
    ]) {
      await expect(gradeTaskAnswer(task, JSON.stringify(schedule))).resolves.toMatchObject({
        status: "graded",
        correct: false,
      });
    }
    await expect(gradeTaskAnswer(task, '{"meetings": []}')).resolves.toMatchObject({
      status: "graded",
      correct: false,
    });
    const legacyTask = { ...task, graderId: "natural-plan-meeting-v1" as const };
    await expect(
      gradeTaskAnswer(
        legacyTask,
        JSON.stringify([first, second, { ...second, meetingId: "Unknown" }]),
      ),
    ).resolves.toMatchObject({ correct: true });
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
