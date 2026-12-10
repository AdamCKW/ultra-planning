import { describe, expect, it } from "vite-plus/test";

import { buildLunaUsageReport } from "../../../eval/luna/report.js";
import { sha256 } from "../../../eval/shared/utilities.js";
import { runRow } from "../support/records.js";

import type { EvalRunResult, StepLog } from "../../../eval/shared/schema.js";

const emptyToolDefinitionsSha256 = sha256("[]");

function usageStep(
  stepNumber: number,
  inputTokens: number | null,
  outputTokens: number | null,
  cachedInputTokens: number | null,
): StepLog {
  return {
    stepNumber,
    finishReason: "stop",
    toolCalls: [],
    toolDefinitionTokens: 0,
    toolDefinitionsSha256: emptyToolDefinitionsSha256,
    isErrorCount: 0,
    usage: {
      inputTokens,
      outputTokens,
      totalTokens:
        inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens,
      cachedInputTokens,
      reasoningTokens: null,
    },
    estimatedCostUsd: 0,
    actualCostUsd: 0,
    markedNudges: 0,
  };
}

function row(
  taskId: string,
  condition: EvalRunResult["condition"],
  overrides: Partial<EvalRunResult> = {},
): EvalRunResult {
  return runRow({
    taskId,
    phase: "easy",
    condition,
    modelSlot: "fixture-model",
    ...overrides,
  });
}

function easyCohortRows(
  noCallInputOverheads: readonly number[],
  noMcpInputTokens: number,
): { rows: EvalRunResult[]; taskIds: string[] } {
  const taskIds = ["easy-call", ...noCallInputOverheads.map((_, index) => `easy-no-call-${index}`)];
  const callRows = [
    row("easy-call", "no-mcp", { steps: [usageStep(0, noMcpInputTokens, 10, null)] }),
    row("easy-call", "ultrathinking", {
      toolCallCount: 1,
      toolCalled: true,
      steps: [usageStep(0, noMcpInputTokens, 10, null), usageStep(1, 100, 10, null)],
    }),
  ];
  const noCallRows = noCallInputOverheads.flatMap((overhead, index) => {
    const taskId = `easy-no-call-${index}`;
    return [
      row(taskId, "no-mcp", { steps: [usageStep(0, noMcpInputTokens, 10, null)] }),
      row(taskId, "ultrathinking", {
        steps: [usageStep(0, noMcpInputTokens + overhead, 10, null)],
      }),
    ];
  });
  return { rows: [...callRows, ...noCallRows], taskIds };
}

describe("Luna usage report", () => {
  it("gates easy results on median paired no-call input overhead at the preregistered limit", () => {
    const { rows, taskIds } = easyCohortRows([100, 400, 400, 900], 600);
    const report = buildLunaUsageReport({
      hardRows: [],
      easyRows: rows,
      easyTaskIds: taskIds,
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.easy).toMatchObject({
      toolCallRate: 0.2,
      accuracyDrop: 0,
      tokenCriterion: {
        kind: "median-no-call-input-overhead",
        value: 400,
        maximum: 400,
      },
      status: "passed",
    });
    expect(report.easy.medianTokenRatio).toBeGreaterThan(1.5);
    expect(report.easyTokenOverhead).toMatchObject({
      noCallOverheadTokens: 450,
      medianNoCallInputOverheadTokens: 400,
    });
  });

  it("fails the absolute overhead gate above 400 tokens even when the old ratio passes", () => {
    const { rows, taskIds } = easyCohortRows([100, 401, 401, 900], 2000);
    const report = buildLunaUsageReport({
      hardRows: [],
      easyRows: rows,
      easyTaskIds: taskIds,
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.easy).toMatchObject({
      toolCallRate: 0.2,
      accuracyDrop: 0,
      tokenCriterion: {
        kind: "median-no-call-input-overhead",
        value: 401,
        maximum: 400,
      },
      status: "failed",
    });
    expect(report.easy.medianTokenRatio).toBeLessThanOrEqual(1.5);
  });

  it("retains the 20 percent tool-call ceiling", () => {
    const { rows, taskIds } = easyCohortRows([100, 100, 100], 600);
    const report = buildLunaUsageReport({
      hardRows: [],
      easyRows: rows,
      easyTaskIds: taskIds,
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.easy).toMatchObject({
      toolCallRate: 0.25,
      tokenCriterion: {
        kind: "median-no-call-input-overhead",
        value: 100,
        maximum: 400,
      },
      accuracyDrop: 0,
      status: "failed",
    });
  });

  it("retains the no-accuracy-drop requirement", () => {
    const { rows, taskIds } = easyCohortRows([100, 100, 100, 100], 600);
    const inaccurateRows = rows.map((result) =>
      result.condition === "ultrathinking" && result.taskId === "easy-call"
        ? { ...result, correct: false, answer: "5" }
        : result,
    );
    const report = buildLunaUsageReport({
      hardRows: [],
      easyRows: inaccurateRows,
      easyTaskIds: taskIds,
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.easy).toMatchObject({
      toolCallRate: 0.2,
      tokenCriterion: {
        kind: "median-no-call-input-overhead",
        value: 100,
        maximum: 400,
      },
      status: "failed",
    });
    expect(report.easy.accuracyDrop).toBeCloseTo(0.2);
  });

  it("reports per-Condition Thought percentiles, isError results, and easy-task token overhead", () => {
    const hardRows = [
      row("hard-1", "no-mcp", { thoughtCount: 0, steps: [] }),
      row("hard-2", "no-mcp", { thoughtCount: 1, steps: [] }),
      row("hard-3", "no-mcp", { thoughtCount: 2, steps: [] }),
      row("hard-1", "ultrathinking", { thoughtCount: 1, isErrorCount: 1, steps: [] }),
      row("hard-2", "ultrathinking", { thoughtCount: 2, isErrorCount: 2, steps: [] }),
      row("hard-3", "ultrathinking", { thoughtCount: 10, isErrorCount: 0, steps: [] }),
      row("hard-4", "ultrathinking", { thoughtCount: 20, isErrorCount: 0, steps: [] }),
      row("hard-1", "baseline", { thoughtCount: 3, steps: [] }),
    ];
    const easyRows = [
      row("easy-no-call", "no-mcp", {
        steps: [usageStep(0, 100, 10, null)],
      }),
      row("easy-no-call", "ultrathinking", {
        steps: [usageStep(0, 140, 20, 20)],
      }),
      row("easy-call", "no-mcp", {
        steps: [usageStep(0, 100, 10, null)],
      }),
      row("easy-call", "ultrathinking", {
        toolCallCount: 1,
        toolCalled: true,
        steps: [usageStep(0, 120, 30, 30), usageStep(1, 30, 10, null)],
      }),
    ];

    const report = buildLunaUsageReport({
      hardRows,
      easyRows,
      easyTaskIds: ["easy-no-call", "easy-call"],
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.hardUsageByCondition["no-mcp"]).toMatchObject({
      thoughtCountP50: 1,
      thoughtCountP90: 2,
      thoughtCountMaximum: 2,
      isErrorResults: 0,
    });
    expect(report.hardUsageByCondition.ultrathinking).toMatchObject({
      thoughtCountP50: 6,
      thoughtCountP90: 20,
      thoughtCountMaximum: 20,
      isErrorResults: 3,
    });
    expect(report.easyTokenOverhead).toMatchObject({
      noCallOverheadTokens: 40,
      callingTrialExtraTokens: 80,
      cacheAdjustedTokenCost: 40,
      noCallTrials: 1,
      callingTrials: 1,
      completePairs: 2,
      incompletePairs: 0,
      status: "complete",
    });
  });

  it("marks the easy-token report inconclusive when a trial has incomplete usage", () => {
    const report = buildLunaUsageReport({
      hardRows: [],
      easyRows: [
        row("easy-partial", "no-mcp", {
          steps: [usageStep(0, null, null, null)],
        }),
        row("easy-partial", "ultrathinking", {
          steps: [usageStep(0, 100, 10, null)],
        }),
      ],
      easyTaskIds: ["easy-partial"],
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.easyTokenOverhead).toMatchObject({
      completePairs: 0,
      incompletePairs: 1,
      status: "inconclusive",
    });
  });

  it("keeps the easy gate inconclusive when a no-call input count is missing", () => {
    const partialInputStep: StepLog = {
      ...usageStep(0, 100, 10, null),
      usage: {
        inputTokens: null,
        outputTokens: 10,
        totalTokens: 110,
        cachedInputTokens: null,
        reasoningTokens: null,
      },
    };
    const report = buildLunaUsageReport({
      hardRows: [],
      easyRows: [
        row("easy-partial-input", "no-mcp", {
          steps: [usageStep(0, 100, 10, null)],
        }),
        row("easy-partial-input", "ultrathinking", {
          steps: [partialInputStep],
        }),
      ],
      easyTaskIds: ["easy-partial-input"],
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.easy).toMatchObject({
      tokenCriterion: {
        kind: "median-no-call-input-overhead",
        value: null,
        maximum: 400,
      },
      status: "inconclusive",
    });
    expect(report.easyTokenOverhead.status).toBe("inconclusive");
  });
});
