import { describe, expect, it } from "vite-plus/test";

import {
  assertAllowedNoMcpCalls,
  buildLunaHardComparisonReport,
  buildLunaUsageReport,
  sameRunRelativeCwd,
} from "../../../eval/luna/report.js";
import { jsonObjectSchema } from "../../../eval/shared/json.js";
import { evalRunResultSchema } from "../../../eval/shared/schema.js";
import { sha256 } from "../../../eval/shared/utilities.js";
import { runRow } from "../support/records.js";

import type { EvalRunResult, EvalTask, StepLog } from "../../../eval/shared/schema.js";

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
    toolDefinitionBasis: "runner-input",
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
  it("recognizes a copied run's relative working directory while preserving absolute provenance", () => {
    expect(
      sameRunRelativeCwd(
        "/home/original/run",
        "server",
        "tasks/hard.jsonl",
        "/home/original/run/tasks/hard.jsonl",
        "/home/original/run/server",
      ),
    ).toBe(true);
    expect(
      sameRunRelativeCwd(
        "/tmp/replay-copy",
        "server",
        "tasks/hard.jsonl",
        "/home/original/run/tasks/hard.jsonl",
        "/home/original/run/server",
      ),
    ).toBe(true);
    expect(
      sameRunRelativeCwd(
        "/tmp/replay-copy",
        "/home/original/shared-server",
        "tasks/hard.jsonl",
        "/home/original/run/tasks/hard.jsonl",
        "/home/original/shared-server",
      ),
    ).toBe(true);
    expect(
      sameRunRelativeCwd(
        "/tmp/replay-copy",
        "other-server",
        "tasks/hard.jsonl",
        "/home/original/run/tasks/hard.jsonl",
        "/home/original/run/server",
      ),
    ).toBe(false);
  });

  it("accepts only task-owned host Probes in no-MCP debugging rows", () => {
    const debuggingTask = {
      id: "debug-probe",
      category: "debugging",
      graderId: "debugging-diagnosis-v1",
      prompt: "Diagnose the fixture.",
      expectedAnswer: "fixed",
      graderData: {
        probes: [{ id: "known-probe", source: "const value = 1", expression: "value" }],
      },
    } satisfies EvalTask;
    const noMcpProbe = row("debug-probe", "no-mcp", {
      toolCallCount: 1,
      toolCalled: true,
      steps: [
        usageStep(0, 10, 5, null),
        {
          ...usageStep(1, 10, 5, null),
          toolCalls: [{ name: "run_probe", input: { probeId: "known-probe" } }],
        },
      ],
    });
    expect(() => assertAllowedNoMcpCalls(noMcpProbe, debuggingTask)).not.toThrow();

    for (const call of [
      { name: "work_through", input: { kind: "check", content: "check" } },
      { name: "shell", input: { command: "arbitrary" } },
    ]) {
      const invalid = row("debug-probe", "no-mcp", {
        toolCallCount: 1,
        toolCalled: true,
        steps: [{ ...usageStep(0, 10, 5, null), toolCalls: [call] }],
      });
      expect(() => assertAllowedNoMcpCalls(invalid, debuggingTask)).toThrow(/no-MCP.*run_probe/i);
    }

    const rejectedProbeAttempts = row("debug-probe", "no-mcp", {
      toolCallCount: 2,
      toolCalled: true,
      steps: [
        {
          ...usageStep(0, 10, 5, null),
          toolCalls: [
            { name: "run_probe", input: { probeId: "unknown-probe" } },
            { name: "run_probe", input: { probeId: "" } },
          ],
        },
      ],
    });
    const rejectedProbeCalls = assertAllowedNoMcpCalls(rejectedProbeAttempts, debuggingTask);
    expect(rejectedProbeCalls).toBe(2);
    const report = buildLunaUsageReport({
      hardRows: [rejectedProbeAttempts],
      easyRows: [],
      easyTaskIds: ["easy-placeholder"],
      modelSlot: rejectedProbeAttempts.modelSlot,
      expectedRepeats: 1,
      hardRejectedProbeCallsByCondition: { "no-mcp": rejectedProbeCalls },
    });
    expect(report.hardUsageByCondition["no-mcp"]).toMatchObject({
      toolCalls: 2,
      rejectedProbeCalls: 2,
    });

    const nonDebugTask = {
      ...debuggingTask,
      graderId: "exact-answer-v1" as const,
      graderData: undefined,
    };
    expect(() => assertAllowedNoMcpCalls(noMcpProbe, nonDebugTask)).toThrow(/no-MCP.*run_probe/i);
  });

  it("accepts pre-telemetry rows and keeps missing telemetry unknown", () => {
    const current = row("legacy", "ultrathinking");
    const legacy = jsonObjectSchema.parse(JSON.parse(JSON.stringify(current)));
    delete legacy["toolDefinitionTokens"];
    delete legacy["toolDefinitionsSha256"];
    delete legacy["toolDefinitionBasis"];
    delete legacy["isErrorCount"];
    const steps = legacy["steps"];
    if (!Array.isArray(steps)) throw new Error("Expected saved steps.");
    for (const step of steps) {
      if (step === null || typeof step !== "object" || Array.isArray(step)) {
        throw new Error("Expected a saved step object.");
      }
      delete step["toolDefinitionTokens"];
      delete step["toolDefinitionsSha256"];
      delete step["toolDefinitionBasis"];
      delete step["isErrorCount"];
    }

    const parsed = evalRunResultSchema.parse(legacy);
    const report = buildLunaUsageReport({
      hardRows: [parsed],
      easyRows: [parsed],
      easyTaskIds: [parsed.taskId],
      modelSlot: parsed.modelSlot,
      expectedRepeats: 1,
    });

    expect(parsed).toMatchObject({
      toolDefinitionTokens: null,
      toolDefinitionsSha256: null,
      isErrorCount: null,
      steps: [
        {
          toolDefinitionTokens: null,
          toolDefinitionsSha256: null,
          toolDefinitionBasis: null,
          isErrorCount: null,
        },
      ],
    });
    expect(report.hardUsageByCondition.ultrathinking).toMatchObject({
      toolDefinitionTokens: null,
      requestsWithUnknownToolDefinitionBasis: 1,
      requestsWithUnknownToolDefinitions: 1,
      isErrorResults: null,
      trialsWithUnknownIsErrorCount: 1,
    });
  });

  it("does not combine provider request and fixture catalog token counts", () => {
    const providerRequest = row("provider", "ultrathinking", {
      steps: [
        {
          ...usageStep(0, 10, 5, null),
          toolDefinitionBasis: "provider-request",
          toolDefinitionTokens: 12,
        },
      ],
    });
    const fixtureCatalog = row("fixture", "ultrathinking", {
      steps: [
        {
          ...usageStep(0, 10, 5, null),
          toolDefinitionBasis: "mcp-catalog",
          toolDefinitionTokens: 23,
        },
      ],
    });
    const report = buildLunaUsageReport({
      hardRows: [providerRequest, fixtureCatalog],
      easyRows: [],
      easyTaskIds: ["easy-placeholder"],
      modelSlot: "fixture-model",
      expectedRepeats: 1,
    });

    expect(report.hardUsageByCondition.ultrathinking).toMatchObject({
      toolDefinitionTokens: null,
      toolDefinitionTokensByBasis: {
        "provider-request": 12,
        "mcp-catalog": 23,
        "runner-input": 0,
        unavailable: 0,
      },
      toolDefinitionRequestsByBasis: {
        "provider-request": 1,
        "mcp-catalog": 1,
        "runner-input": 0,
        unavailable: 0,
      },
    });
  });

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

describe("Luna hard comparison report", () => {
  it("reports a paired Baseline interval and separates wrong, failed, and ungraded trials", () => {
    const hardRow = (
      taskId: string,
      condition: EvalRunResult["condition"],
      repeat: number,
      correct: boolean | null,
      status: EvalRunResult["status"] = "completed",
    ): EvalRunResult =>
      row(taskId, condition, {
        phase: "scored",
        repeat,
        correct,
        status,
        answer: status === "completed" && correct !== null ? (correct ? "4" : "5") : null,
        error: status === "failed" ? "temporary transport failure" : null,
        errorKind: status === "failed" ? "Error" : null,
        stopReason: status === "completed" ? "completed" : status,
      });

    const hardRows = [
      hardRow("task-1", "ultrathinking", 1, true),
      hardRow("task-1", "ultrathinking", 2, false),
      hardRow("task-2", "ultrathinking", 1, true),
      hardRow("task-2", "ultrathinking", 2, true),
      hardRow("task-3", "ultrathinking", 1, false),
      hardRow("task-3", "ultrathinking", 2, false),
      hardRow("task-4", "ultrathinking", 1, null, "failed"),
      hardRow("task-4", "ultrathinking", 2, null),
      hardRow("task-1", "baseline", 1, false),
      hardRow("task-1", "baseline", 2, false),
      hardRow("task-2", "baseline", 1, false),
      hardRow("task-2", "baseline", 2, true),
      hardRow("task-3", "baseline", 1, false),
      hardRow("task-3", "baseline", 2, false),
      hardRow("task-4", "baseline", 1, false),
      hardRow("task-4", "baseline", 2, null, "step-limit"),
    ];

    const report = buildLunaHardComparisonReport({
      rows: hardRows,
      taskIds: ["task-1", "task-2", "task-3", "task-4"],
      modelSlot: "fixture-model",
      expectedRepeats: 2,
    });

    expect(report.ultrathinkingVsBaseline).toMatchObject({
      candidateCondition: "ultrathinking",
      referenceCondition: "baseline",
      expectedTasks: 4,
      pairedTasks: 3,
      failedRuns: 2,
      ungradedRuns: 1,
      meanDifference: 1 / 3,
      status: "inconclusive",
    });
    const lower95 = report.ultrathinkingVsBaseline.lower95;
    if (lower95 === null) throw new Error("The paired interval should be estimable.");
    expect(lower95).toBeCloseTo(0.0067, 3);
    expect(report.outcomesByCondition.ultrathinking).toMatchObject({
      expectedTrials: 8,
      completed: 7,
      correct: 3,
      incorrect: 3,
      ungraded: 1,
      failed: 1,
      budgetExhausted: 0,
      stepLimited: 0,
      noAnswer: 0,
      missing: 0,
      duplicate: 0,
    });
    expect(report.outcomesByCondition.baseline).toMatchObject({
      expectedTrials: 8,
      completed: 7,
      correct: 1,
      incorrect: 6,
      ungraded: 0,
      failed: 0,
      stepLimited: 1,
    });
  });

  it("requires the two-sided 95 percent interval to exclude zero for a Baseline superiority claim", () => {
    const taskIds = Array.from({ length: 160 }, (_, index) => `task-${String(index + 1)}`);
    const rows = taskIds.flatMap((taskId, index) =>
      [1, 2].flatMap((repeat) => [
        row(taskId, "baseline", { phase: "scored", repeat, correct: false }),
        row(taskId, "ultrathinking", {
          phase: "scored",
          repeat,
          correct: index < 3,
          answer: index < 3 ? "4" : "5",
        }),
      ]),
    );

    const report = buildLunaHardComparisonReport({
      rows,
      taskIds,
      modelSlot: "fixture-model",
      expectedRepeats: 2,
    });
    const comparison = report.ultrathinkingVsBaseline;
    const oneSidedLower95 = comparison.oneSidedLower95;
    const lower95 = comparison.lower95;
    if (oneSidedLower95 === null || lower95 === null) {
      throw new Error("The paired intervals should be estimable.");
    }

    expect(oneSidedLower95).toBeGreaterThan(0);
    expect(lower95).toBeLessThan(0);
    expect(comparison.status).toBe("inconclusive");
  });
});
