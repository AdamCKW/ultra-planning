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

describe("Luna usage report", () => {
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
});
