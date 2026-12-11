import { describe, expect, it } from "vite-plus/test";

import { buildEvidenceReport } from "../../../eval/evidence/report.js";
import { runRow } from "../support/records.js";

import type { EvalTask, StepLog } from "../../../eval/shared/schema.js";

const task: EvalTask = {
  id: "evidence-001",
  category: "evidence",
  prompt: "Use the paragraphs to answer.",
  expectedAnswer: "New York",
  graderId: "evidence-support-v1",
  graderData: {
    answerField: "answer",
    acceptedAnswers: ["NY"],
    candidateParagraphIds: ["p1", "p2", "p3"],
    goldParagraphIds: ["p1", "p2"],
  },
};

function step(stepNumber: number, totalTokens: number, toolName?: string): StepLog {
  return {
    stepNumber,
    finishReason: "stop",
    toolCalls: toolName === undefined ? [] : [{ name: toolName, input: { action: "open" } }],
    toolDefinitionTokens: 0,
    toolDefinitionsSha256: "a".repeat(64),
    toolDefinitionBasis: "mcp-catalog",
    isErrorCount: 0,
    usage: {
      inputTokens: totalTokens - 10,
      outputTokens: 10,
      totalTokens,
      cachedInputTokens: null,
      reasoningTokens: null,
    },
    estimatedCostUsd: 0,
    actualCostUsd: 0,
    markedNudges: 0,
  };
}

describe("evidence cohort report", () => {
  it("reports answer-only accuracy, micro support precision/recall, investigation call rate, and tokens", () => {
    const rows = [
      runRow({
        taskId: task.id,
        category: task.category,
        prompt: task.prompt,
        expectedAnswer: task.expectedAnswer,
        condition: "no-mcp",
        correct: false,
        answer: JSON.stringify({ answer: "NY", support: ["p1"] }),
        steps: [step(0, 20)],
      }),
      runRow({
        taskId: task.id,
        category: task.category,
        prompt: task.prompt,
        expectedAnswer: task.expectedAnswer,
        condition: "ultrathinking",
        correct: true,
        answer: JSON.stringify({ answer: "New York", support: ["p1", "p2", "p3"] }),
        toolCallCount: 1,
        toolCalled: true,
        steps: [step(0, 40, "investigation")],
      }),
      runRow({
        taskId: task.id,
        category: task.category,
        prompt: task.prompt,
        expectedAnswer: task.expectedAnswer,
        condition: "ultrathinking",
        repeat: 2,
        correct: false,
        answer: JSON.stringify({ answer: "Boston", support: ["p1", "p2"] }),
        toolCallCount: 1,
        toolCalled: true,
        steps: [step(0, 50, "work_through")],
      }),
      runRow({
        runId: "prompted-run",
        phase: "hint",
        taskId: task.id,
        category: task.category,
        prompt: task.prompt,
        expectedAnswer: task.expectedAnswer,
        condition: "ultrathinking",
        correct: true,
        answer: JSON.stringify({ answer: "New York", support: ["p1", "p2"] }),
        toolCallCount: 1,
        toolCalled: true,
        steps: [step(0, 60, "investigation")],
      }),
    ];

    const report = buildEvidenceReport({ tasks: [task], rows });

    expect(report.byModelSlot["fixture-model"]?.conditions["no-mcp"]).toMatchObject({
      answerOnlyAccuracy: 1,
      supportPrecision: 1,
      supportRecall: 0.5,
      investigationCallRate: 0,
      totalTokens: 20,
      completeTokenTrials: 1,
    });
    expect(report.byModelSlot["fixture-model"]?.conditions.ultrathinking).toMatchObject({
      answerOnlyAccuracy: 0.5,
      supportPrecision: 0.8,
      supportRecall: 1,
      investigationCallRate: 0.5,
      totalTokens: 90,
      completeTokenTrials: 2,
    });
    expect(report.byModelSlot["fixture-model"]?.conditions["ultrathinking-prompted"]).toMatchObject(
      {
        answerOnlyAccuracy: 1,
        supportPrecision: 1,
        supportRecall: 1,
        investigationCallRate: 1,
        totalTokens: 60,
      },
    );
  });
});
