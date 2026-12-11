import { CORPUS_SOURCES, createFrozenAnalysisManifest } from "../../../eval/analysis/corpus.js";
import { baselineFixtureServer } from "../../../eval/fixtures/servers.js";
import { EASY_CONDITIONS, SCORED_CONDITIONS } from "../../../eval/shared/schema.js";
import { sha256 } from "../../../eval/shared/utilities.js";
import { serverCommand } from "../../support/server-command.js";

import type {
  CorpusCandidate,
  CorpusSourceId,
  FrozenAnalysisManifest,
  FrozenPilotMargin,
} from "../../../eval/analysis/corpus.js";
import type { ApiModelSlot, EvaluationConfig } from "../../../eval/run/config.js";
import type { Condition, EvalRunResult } from "../../../eval/shared/schema.js";

const emptyToolDefinitionsSha256 = sha256("[]");

export const fixtureSlot: ApiModelSlot = {
  id: "fixture-model",
  provider: "fixture",
  model: "fixture-model-v1",
  inputUsdPerMillion: 0,
  outputUsdPerMillion: 0,
  maxOutputTokens: 128,
  repeats: 2,
};

export function evaluationConfig(overrides: Partial<EvaluationConfig> = {}): EvaluationConfig {
  return {
    version: 1,
    runId: "fixture-run",
    phase: "pilot",
    systemPrompt: "Solve the task and give a concise answer.",
    conditions: ["no-mcp", "baseline", "ultrathinking"],
    models: [fixtureSlot],
    taskFile: "tasks.jsonl",
    maxSteps: 25,
    budgetLimitUsd: 9.5,
    baselineServer: baselineFixtureServer({
      package: "@modelcontextprotocol/server-sequential-thinking",
      version: "2.0.0",
    }),
    ultrathinkingServer: serverCommand,
    ledgerPath: "out/ledger.json",
    resultsPath: "out/results.jsonl",
    ...overrides,
  };
}

export function runRow(overrides: Partial<EvalRunResult> = {}): EvalRunResult {
  const correct = overrides.correct === undefined ? true : overrides.correct;
  return {
    runId: "fixture-run",
    phase: "scored",
    modelSlot: "fixture-model",
    provider: "fixture",
    model: "fixture-v1",
    taskId: "fixture-task",
    category: "math",
    prompt: "Fixture prompt.",
    systemPrompt: "Neutral fixture prompt.",
    expectedAnswer: "4",
    condition: "no-mcp",
    repeat: 1,
    status: correct === null ? "failed" : "completed",
    answer: correct === null ? null : correct ? "4" : "5",
    correct,
    error: correct === null ? "fixture failure" : null,
    errorKind: correct === null ? "Error" : null,
    toolCallCount: 0,
    toolCalled: false,
    toolDefinitionTokens: 0,
    toolDefinitionsSha256: sha256(
      JSON.stringify([{ stepNumber: 0, toolDefinitionsSha256: emptyToolDefinitionsSha256 }]),
    ),
    isErrorCount: 0,
    thoughtCount: 0,
    markedNudgeCount: 0,
    checkTransitions: [],
    steps: [
      {
        stepNumber: 0,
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
    wallTimeMs: 1,
    stopReason: correct === null ? "failed" : "completed",
    ...overrides,
  };
}

export function corpusCandidate(
  id: string,
  sourceId: CorpusSourceId,
  overrides: Partial<CorpusCandidate> = {},
): CorpusCandidate {
  const source = CORPUS_SOURCES[sourceId];
  return {
    id,
    category: source.category,
    prompt: `Prompt ${id}`,
    expectedAnswer: "4",
    graderId: "exact-answer-v1",
    sourceId,
    sourceTaskId: id,
    sourceRevision: "a".repeat(40),
    artifactSha256: "b".repeat(64),
    licenseId: source.licenseId,
    ...(source.additionalLicenseIds !== undefined && {
      additionalLicenseIds: [...source.additionalLicenseIds],
    }),
    attribution: source.attribution,
    ...(source.rightsConfirmationRequired && { rightsConfirmed: true }),
    ...overrides,
  };
}

function pilotMargin(modelSlot: string, pilotRunId: string): FrozenPilotMargin {
  return {
    modelSlot,
    pilotRunId,
    pilotTaskCount: 10,
    pilotRepeatCount: 2,
    pilotAccuracy: 0.5,
    targetTaskCount: 160,
    alpha: 0.05,
    power: 0.8,
    minimumDetectableEffect: 0.1,
    margin: 0.1,
    maximumMargin: 0.1,
    formula: "fixture MDE policy",
  };
}

export function frozenFixtureManifest(
  runId: string,
  scoredTasks: readonly CorpusCandidate[],
  easyTasks: readonly CorpusCandidate[],
): FrozenAnalysisManifest {
  return createFrozenAnalysisManifest({
    runId,
    easyRunId: `${runId}-easy`,
    seed: "fixture-policy-v1",
    candidateTasks: [...scoredTasks, ...easyTasks],
    selectedTasks: scoredTasks,
    easyTasks,
    pilotRunIds: ["pilot-fixture"],
    tuningRunIds: ["tuning-fixture"],
    nonReasoningModelSlots: ["api-a", "api-b"],
    reasoningModelSlots: ["reasoning"],
    pilotMargins: [pilotMargin("reasoning", "pilot-fixture")],
    categories: ["math"],
    targetPerCategory: scoredTasks.length,
    localMathTaskCount: 0,
    easyTaskCount: easyTasks.length,
    frozenAt: "2026-11-06T00:00:00.000Z",
  });
}

export function manifestRows(
  manifest: FrozenAnalysisManifest,
  tasks: readonly CorpusCandidate[],
  isCorrect: (modelSlot: string, condition: Condition, phase: "scored" | "easy") => boolean,
): { scoredRows: EvalRunResult[]; easyRows: EvalRunResult[] } {
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const rows = (
    runId: string,
    phase: "scored" | "easy",
    taskIdsBySlot: Readonly<Record<string, readonly string[]>>,
    repeatsBySlot: Readonly<Record<string, number>>,
    conditions: readonly Condition[],
  ): EvalRunResult[] =>
    Object.entries(taskIdsBySlot).flatMap(([modelSlot, taskIds]) =>
      taskIds.flatMap((taskId) => {
        const task = taskById.get(taskId);
        if (task === undefined) throw new Error(`Fixture task is missing: ${taskId}`);
        return Array.from({ length: repeatsBySlot[modelSlot] ?? 0 }, (_, index) =>
          conditions.map((condition) => {
            const isRowCorrect = isCorrect(modelSlot, condition, phase);
            return runRow({
              runId,
              phase,
              modelSlot,
              taskId,
              category: task.category,
              prompt: task.prompt,
              expectedAnswer: task.expectedAnswer,
              condition,
              repeat: index + 1,
              correct: isRowCorrect,
              answer: isRowCorrect ? task.expectedAnswer : `not ${task.expectedAnswer}`,
            });
          }),
        ).flat();
      }),
    );
  return {
    scoredRows: rows(
      manifest.runId,
      "scored",
      manifest.taskIdsByModelSlot,
      manifest.expectedRepeatsByModelSlot,
      SCORED_CONDITIONS,
    ),
    easyRows: rows(
      manifest.easyRunId,
      "easy",
      Object.fromEntries(manifest.easyModelSlots.map((slot) => [slot, manifest.easyTaskIds])),
      manifest.easyRepeatsByModelSlot,
      EASY_CONDITIONS,
    ),
  };
}
