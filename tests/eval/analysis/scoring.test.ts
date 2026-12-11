import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
  analyzePairedComparison,
  buildFrozenEvaluationReport,
  computeEasyTaskCheck,
  computePilotNonInferiorityMargin,
} from "../../../eval/analysis/scoring.js";
import { sha256 } from "../../../eval/shared/utilities.js";
import {
  corpusCandidate,
  frozenFixtureManifest,
  manifestRows,
  runRow,
} from "../support/records.js";

import type { CorpusCandidate, FrozenAnalysisManifest } from "../../../eval/analysis/corpus.js";
import type { EvalRunResult } from "../../../eval/shared/schema.js";

function row(
  taskId: string,
  category: string,
  condition: EvalRunResult["condition"],
  repeat: number,
  correct: boolean | null,
  overrides: Partial<EvalRunResult> = {},
): EvalRunResult {
  return runRow({
    runId: "scored-fixture",
    taskId,
    category,
    condition,
    repeat,
    correct,
    ...overrides,
  });
}

function corpusTask(taskId: string, isEasy = false): CorpusCandidate {
  return isEasy
    ? corpusCandidate(taskId, "gsm8k-easy", { graderId: "numeric-exact-v1" })
    : corpusCandidate(taskId, "aime-2026", { graderId: "aime-integer-v1" });
}

const emptyToolDefinitionsSha256 = sha256("[]");

function reportFixture(): {
  manifest: FrozenAnalysisManifest;
  scoredRows: EvalRunResult[];
  easyRows: EvalRunResult[];
} {
  const scoredTasks = Array.from({ length: 3 }, (_, index) =>
    corpusTask(`report-math-${String(index)}`),
  );
  const easyTasks = Array.from({ length: 2 }, (_, index) =>
    corpusTask(`report-easy-${String(index)}`, true),
  );
  const manifest = frozenFixtureManifest("scored-report", scoredTasks, easyTasks);
  const rows = manifestRows(
    manifest,
    [...scoredTasks, ...easyTasks],
    (modelSlot, condition, phase) =>
      phase === "easy" || condition === "ultrathinking" || modelSlot === "reasoning",
  );
  return { manifest, ...rows };
}

describe("frozen paired evaluation scoring", () => {
  it("aggregates repeats within task clusters before estimating paired accuracy difference", () => {
    const rows = [
      row("task-1", "math", "no-mcp", 1, true),
      row("task-1", "math", "no-mcp", 2, false),
      row("task-1", "math", "ultrathinking", 1, true),
      row("task-1", "math", "ultrathinking", 2, true),
      row("task-2", "logic", "no-mcp", 1, false),
      row("task-2", "logic", "no-mcp", 2, false),
      row("task-2", "logic", "ultrathinking", 1, true),
      row("task-2", "logic", "ultrathinking", 2, false),
    ];
    const result = analyzePairedComparison(rows, {
      modelSlot: "fixture-model",
      candidateCondition: "ultrathinking",
      referenceCondition: "no-mcp",
      taskIds: ["task-1", "task-2"],
      expectedRepeats: 2,
      purpose: "superiority",
    });

    expect(result).toMatchObject({
      pairedTasks: 2,
      expectedTasks: 2,
      candidateMeanAccuracy: 0.75,
      referenceMeanAccuracy: 0.25,
      meanDifference: 0.5,
      status: "superior",
    });
  });

  it("reports signed paired accuracy regardless of result row order", () => {
    const outcome = fc.boolean();
    const pairedOutcomes = fc
      .array(fc.tuple(outcome, outcome), { minLength: 2, maxLength: 12 })
      .chain((outcomes) =>
        fc
          .shuffledSubarray(
            Array.from({ length: outcomes.length * 2 }, (_, index) => index),
            { minLength: outcomes.length * 2, maxLength: outcomes.length * 2 },
          )
          .map((order) => ({ outcomes, order })),
      );
    fc.assert(
      fc.property(pairedOutcomes, ({ outcomes, order }) => {
        const taskIds = outcomes.map((_, index) => `task-${String(index)}`);
        const rows = outcomes.flatMap(([candidate, reference], index) => {
          const taskId = `task-${String(index)}`;
          return [
            row(taskId, "math", "ultrathinking", 1, candidate),
            row(taskId, "math", "no-mcp", 1, reference),
          ];
        });
        const options = {
          modelSlot: "fixture-model",
          candidateCondition: "ultrathinking",
          referenceCondition: "no-mcp",
          taskIds,
          expectedRepeats: 1,
          purpose: "superiority",
        } satisfies Parameters<typeof analyzePairedComparison>[1];
        const result = analyzePairedComparison(rows, options);
        const candidateCorrect = outcomes.filter(([candidate]) => candidate).length;
        const referenceCorrect = outcomes.filter(([, reference]) => reference).length;

        expect(result.pairedTasks).toBe(taskIds.length);
        expect(result.meanDifference).toBeCloseTo(
          (candidateCorrect - referenceCorrect) / taskIds.length,
        );
        const shuffledRows = order.map((index) => {
          const shuffledRow = rows[index];
          if (shuffledRow === undefined) throw new Error("Shuffled row index is out of bounds.");
          return shuffledRow;
        });
        expect(analyzePairedComparison(shuffledRows, options)).toEqual(result);
      }),
      { seed: 20261208, numRuns: 100 },
    );
  });

  it("keeps failures and missing task/condition pairs visible and makes incomplete evidence inconclusive", () => {
    const rows = [
      row("task-1", "math", "no-mcp", 1, true),
      row("task-1", "math", "ultrathinking", 1, true),
      row("task-2", "math", "no-mcp", 1, true),
      row("task-2", "math", "ultrathinking", 1, null),
    ];
    const result = analyzePairedComparison(rows, {
      modelSlot: "fixture-model",
      candidateCondition: "ultrathinking",
      referenceCondition: "no-mcp",
      taskIds: ["task-1", "task-2", "task-3"],
      expectedRepeats: 1,
      purpose: "superiority",
    });

    expect(result).toMatchObject({
      pairedTasks: 1,
      expectedTasks: 3,
      failedRuns: 1,
      missingRuns: 2,
      status: "inconclusive",
    });
  });

  it("freezes the pilot-derived non-inferiority margin at no more than ten percentage points", () => {
    const pilotRows = Array.from({ length: 5 }, (_, index) => [
      { ...row(`pilot-${String(index)}`, "math", "no-mcp", 1, index < 3), phase: "pilot" as const },
      { ...row(`pilot-${String(index)}`, "math", "no-mcp", 2, index < 2), phase: "pilot" as const },
    ]).flat();
    const result = computePilotNonInferiorityMargin(pilotRows, {
      modelSlot: "fixture-model",
      pilotRunId: "scored-fixture",
      targetTaskCount: 160,
    });

    expect(result.pilotTaskCount).toBe(5);
    expect(result.pilotAccuracy).toBe(0.5);
    expect(result.margin).toBe(0.1);
  });

  it("reports the frozen numeric mostly-skipped threshold and easy-task token ratio", () => {
    const rows = [
      row("easy-1", "easy", "no-mcp", 1, true, {
        steps: [
          {
            stepNumber: 1,
            finishReason: "stop",
            toolCalls: [],
            toolDefinitionTokens: 0,
            toolDefinitionsSha256: emptyToolDefinitionsSha256,
            toolDefinitionBasis: "runner-input",
            isErrorCount: 0,
            usage: {
              inputTokens: 100,
              outputTokens: 10,
              totalTokens: 110,
              cachedInputTokens: null,
              reasoningTokens: null,
            },
            estimatedCostUsd: 0,
            actualCostUsd: 0,
            markedNudges: 0,
          },
        ],
      }),
      row("easy-1", "easy", "ultrathinking", 1, true, {
        toolCalled: true,
        toolCallCount: 1,
        steps: [
          {
            stepNumber: 1,
            finishReason: "stop",
            toolCalls: [],
            toolDefinitionTokens: 0,
            toolDefinitionsSha256: emptyToolDefinitionsSha256,
            toolDefinitionBasis: "runner-input",
            isErrorCount: 0,
            usage: {
              inputTokens: 120,
              outputTokens: 10,
              totalTokens: 130,
              cachedInputTokens: null,
              reasoningTokens: null,
            },
            estimatedCostUsd: 0,
            actualCostUsd: 0,
            markedNudges: 0,
          },
        ],
      }),
      row("easy-2", "easy", "no-mcp", 1, true),
      row("easy-2", "easy", "ultrathinking", 1, true),
      row("easy-3", "easy", "no-mcp", 1, true),
      row("easy-3", "easy", "ultrathinking", 1, true),
      row("easy-4", "easy", "no-mcp", 1, true),
      row("easy-4", "easy", "ultrathinking", 1, true),
      row("easy-5", "easy", "no-mcp", 1, true),
      row("easy-5", "easy", "ultrathinking", 1, true),
    ];
    const result = computeEasyTaskCheck(rows, {
      modelSlot: "fixture-model",
      taskIds: ["easy-1", "easy-2", "easy-3", "easy-4", "easy-5"],
      expectedRepeats: 1,
      phase: "scored",
      maximumToolCallRate: 0.2,
      tokenCriterion: { kind: "median-token-ratio", maximum: 1.5 },
    });

    expect(result).toMatchObject({
      toolCallRate: 0.2,
      medianTokenRatio: 1,
      tokenCriterion: { kind: "median-token-ratio", value: 1, maximum: 1.5 },
      accuracyDrop: 0,
      maximumMedianTokenRatio: 1.5,
      status: "passed",
    });
  });

  it("makes the easy-task token criterion inconclusive when a request lacks usage", () => {
    const reportedUsageStep = {
      stepNumber: 1,
      finishReason: "tool-calls",
      toolCalls: [],
      toolDefinitionTokens: 0,
      toolDefinitionsSha256: emptyToolDefinitionsSha256,
      toolDefinitionBasis: "runner-input" as const,
      isErrorCount: 0,
      usage: {
        inputTokens: 100,
        outputTokens: 10,
        totalTokens: 110,
        cachedInputTokens: null,
        reasoningTokens: null,
      },
      estimatedCostUsd: 0,
      actualCostUsd: 0,
      markedNudges: 0,
    };
    const missingUsageStep = {
      ...reportedUsageStep,
      stepNumber: 2,
      finishReason: "stop",
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        cachedInputTokens: null,
        reasoningTokens: null,
      },
    };
    const rows = [
      row("easy-partial", "easy", "no-mcp", 1, true, {
        steps: [reportedUsageStep, missingUsageStep],
      }),
      row("easy-partial", "easy", "ultrathinking", 1, true, {
        steps: [reportedUsageStep, missingUsageStep],
      }),
    ];

    const result = computeEasyTaskCheck(rows, {
      modelSlot: "fixture-model",
      taskIds: ["easy-partial"],
      expectedRepeats: 1,
      phase: "scored",
      maximumToolCallRate: 0.2,
      tokenCriterion: { kind: "median-token-ratio", maximum: 1.5 },
    });

    expect(result).toMatchObject({
      completePairs: 0,
      medianTokenRatio: null,
      ungradedRuns: 1,
      status: "inconclusive",
    });
  });

  it("fixture-verifies report success, regression, descriptive comparisons, and frozen task-slot repeats", () => {
    const fixture = reportFixture();
    const success = buildFrozenEvaluationReport(fixture.manifest, fixture.scoredRows, {
      easyRows: fixture.easyRows,
      createdAt: "2026-11-06T00:00:00.000Z",
    });

    expect(success.overallStatus).toBe("success");
    expect(success.superiority).toHaveLength(2);
    expect(success.superiority.every((result) => result.status === "superior")).toBe(true);
    expect(success.nonInferiority).toHaveLength(1);
    expect(success.nonInferiority[0]?.status).toBe("non-inferior");
    expect(success.baselineDescriptive).toHaveLength(3);
    expect(success.baselineDescriptive.map((result) => result.status)).toEqual([
      "descriptive-only",
      "descriptive-only",
      "descriptive-only",
    ]);
    expect(success.categoryIntervals).toHaveLength(3);
    expect(success.easyTaskChecks.every((check) => check.status === "passed")).toBe(true);

    const regressedRows = fixture.scoredRows.map((result) =>
      result.modelSlot === "reasoning" && result.condition === "ultrathinking"
        ? { ...result, answer: "5", correct: false }
        : result,
    );
    const regression = buildFrozenEvaluationReport(fixture.manifest, regressedRows, {
      easyRows: fixture.easyRows,
      createdAt: "2026-11-06T00:00:00.000Z",
    });
    expect(regression.overallStatus).toBe("regression");
    expect(regression.nonInferiority[0]?.status).toBe("regression");

    const missingRows = fixture.scoredRows.filter(
      (result) =>
        !(
          result.modelSlot === "api-a" &&
          result.taskId === "report-math-0" &&
          result.condition === "ultrathinking"
        ),
    );
    const inconclusive = buildFrozenEvaluationReport(fixture.manifest, missingRows, {
      easyRows: fixture.easyRows,
      createdAt: "2026-11-06T00:00:00.000Z",
    });
    expect(inconclusive.overallStatus).toBe("inconclusive");
    expect(
      inconclusive.superiority.find((result) => result.modelSlot === "api-a")?.missingRuns,
    ).toBeGreaterThan(0);
  });
});
