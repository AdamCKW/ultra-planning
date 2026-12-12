import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { analyzePairedComparison } from "../analysis/scoring.js";
import { RUN_PROBE_TOOL_NAME } from "../debugging/probes.js";
import { gradeTaskAnswer } from "../grading/graders.js";
import { readEvaluationConfigSnapshot, readTaskFile } from "../run/config.js";
import { parseJsonLines } from "../shared/json.js";
import { evalRunResultSchema } from "../shared/schema.js";
import { sha256 } from "../shared/utilities.js";

import { buildDebuggingTasks } from "./debugging.js";

import type { PairedComparisonResult } from "../analysis/scoring.js";
import type { EvaluationConfig } from "../run/config.js";
import type { EvalRunResult, EvalTask } from "../shared/schema.js";

type TokenMeasure = {
  observed: number;
  requestsWithValue: number;
  requestsMissingValue: number;
};

export interface DebuggingArmReport {
  runIds: string[];
  expectedTrials: number;
  recordedTrials: number;
  missingTrials: number;
  duplicateTrials: number;
  statusCounts: Record<EvalRunResult["status"], number>;
  correctTrials: number;
  incorrectTrials: number;
  ungradedTrials: number;
  failedTrials: number;
  gradedTrials: number;
  accuracy: number | null;
  correctPerAssignedTrial: number;
  investigation: {
    calls: number;
    trialsWithCall: number;
    callRate: number;
  };
  mcp: {
    calls: number;
    isErrorResults: number;
    isErrorRate: number | null;
  };
  tokens: {
    requests: number;
    inputTokens: TokenMeasure;
    outputTokens: TokenMeasure;
    totalTokens: TokenMeasure;
    cachedInputTokens: TokenMeasure;
    incompleteUsageRequests: number;
    incompleteUsageTrials: number;
    trialsWithoutUsage: number;
  };
}

export interface DebuggingPairedComparison {
  expectedTasks: number;
  pairedTasks: number;
  missingRuns: number;
  failedRuns: number;
  ungradedRuns: number;
  duplicateRuns: number;
  candidateAccuracy: number | null;
  referenceAccuracy: number | null;
  meanDifference: number | null;
  standardError: number | null;
  confidenceInterval95: { lower: number; upper: number } | null;
}

export interface DebuggingRecoveryAttempt {
  runId: string;
  failedTrialsWithoutRows: number;
  savedRowsAtCheckpoint: number;
  reportedInputTokensAtCheckpoint: number;
  reportedOutputTokensAtCheckpoint: number;
  failureDetail: string | null;
}

export interface DebuggingInvestigationReport {
  version: 1;
  comparisonScope: "exploratory-synthetic-no-mcp";
  modelSlot: string;
  taskCount: number;
  repeatsPerCondition: number;
  arms: {
    "no-mcp": DebuggingArmReport;
    "investigation-available": DebuggingArmReport;
    "investigation-prompted": DebuggingArmReport;
  };
  comparisons: {
    availabilityVsNoMcp: DebuggingPairedComparison;
    promptedVsNoMcp: DebuggingPairedComparison;
    promptedUsedVsNoMcp: DebuggingPairedComparison | null;
  };
  recovery: {
    metadataProvided: boolean;
    attempts: DebuggingRecoveryAttempt[];
    failedTrialsWithoutRows: number;
    trialsWithUnknownUsage: number;
  };
  exploratoryInterpretation: {
    comparison: "promptedUsedVsNoMcp";
    decision: "positive-signal" | "negative-signal" | "inconclusive";
    pairedTasks: number;
    confidenceInterval95: { lower: number; upper: number } | null;
    criterion: string;
    explanation: string;
  };
  completeness: {
    trialsComplete: boolean;
    tokenUsageComplete: boolean;
  };
}

interface BuildDebuggingInvestigationReportOptions {
  tasks: readonly EvalTask[];
  noMcpRows: readonly EvalRunResult[];
  availableRows: readonly EvalRunResult[];
  promptedRows: readonly EvalRunResult[];
  modelSlot: string;
  expectedRepeats: number;
  recoveryAttempts?: readonly DebuggingRecoveryAttempt[];
  recoveryMetadataProvided?: boolean;
}

const runManifestSchema = z.object({
  config: z.object({ runId: z.string() }),
  configSha256: z.string().regex(/^[0-9a-f]{64}$/),
  taskCount: z.number().int().nonnegative(),
  tasksSha256: z.string().regex(/^[0-9a-f]{64}$/),
  executionMode: z.literal("chatgpt-plan"),
});
const nonnegativeIntegerSchema = z.number().int().nonnegative();
const recoveryAttemptSchema = z.object({
  runId: z.string(),
  failedTrialsWithoutRows: nonnegativeIntegerSchema,
  savedRowsAtCheckpoint: nonnegativeIntegerSchema,
  reportedInputTokensAtCheckpoint: nonnegativeIntegerSchema,
  reportedOutputTokensAtCheckpoint: nonnegativeIntegerSchema,
  failureDetail: z.string().nullable(),
});
const recoverySchema = z.object({
  version: z.literal(1),
  attempts: z.array(recoveryAttemptSchema),
});

export async function readRecoveryMetadata(
  recoveryPath: string,
): Promise<{ provided: boolean; attempts: DebuggingRecoveryAttempt[] }> {
  let recoveryContent: string;
  try {
    recoveryContent = await readFile(recoveryPath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { provided: false, attempts: [] };
    }
    throw error;
  }
  const recovery = recoverySchema.parse(JSON.parse(recoveryContent));
  return { provided: true, attempts: recovery.attempts };
}

const STANDARD_SYSTEM_PROMPT =
  "Solve the task and give a concise answer. Use tools only when useful.";
const PROMPTED_SYSTEM_PROMPT =
  "Solve the task and give a concise answer. For debugging, open an Investigation, run any available Probe, and record its result as an Observation before answering.";
const DEBUGGING_SANDBOX_IMAGE =
  "node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f";

function groupByTrial(rows: readonly EvalRunResult[]): Map<string, EvalRunResult[]> {
  return Map.groupBy(rows, (row) => `${row.taskId}\u0000${String(row.repeat)}`);
}

function callsIn(row: EvalRunResult): EvalRunResult["steps"][number]["toolCalls"] {
  return row.steps.flatMap((step) => step.toolCalls);
}

function callsInvestigation(row: EvalRunResult): number {
  return callsIn(row).filter((call) => call.name === "investigation").length;
}

function validateRows(
  rows: readonly EvalRunResult[],
  condition: EvalRunResult["condition"],
  tasks: ReadonlyMap<string, EvalTask>,
  modelSlot: string,
  expectedRepeats: number,
  label: string,
): void {
  for (const row of rows) {
    const task = tasks.get(row.taskId);
    if (
      task === undefined ||
      row.modelSlot !== modelSlot ||
      row.condition !== condition ||
      row.phase !== "scored" ||
      row.repeat > expectedRepeats ||
      row.category !== task.category ||
      row.prompt !== task.prompt ||
      row.expectedAnswer !== task.expectedAnswer
    ) {
      throw new Error(`Unexpected ${label} result row: ${row.taskId}/${String(row.repeat)}.`);
    }
  }
}

function assertOneRun(rows: readonly EvalRunResult[], label: string): string | null {
  const runIds = new Set(rows.map((row) => row.runId));
  const prompts = new Set(rows.map((row) => row.systemPrompt));
  const models = new Set(rows.map((row) => `${row.provider}\u0000${row.model}`));
  if (runIds.size > 1 || prompts.size > 1 || models.size > 1) {
    throw new Error(`${label} rows contain more than one run, system prompt, or model.`);
  }
  return runIds.values().next().value ?? null;
}

function tokenMeasure(values: readonly (number | null)[]): TokenMeasure {
  const observedValues = values.filter((value): value is number => value !== null);
  return {
    observed: observedValues.reduce((total, value) => total + value, 0),
    requestsWithValue: observedValues.length,
    requestsMissingValue: values.length - observedValues.length,
  };
}

function usageForRows(rows: readonly EvalRunResult[]): DebuggingArmReport["tokens"] {
  const steps = rows.flatMap((row) => row.steps);
  const totalPerRequest = steps.map(
    (step) =>
      step.usage.totalTokens ??
      (step.usage.inputTokens !== null && step.usage.outputTokens !== null
        ? step.usage.inputTokens + step.usage.outputTokens
        : null),
  );
  const incompleteUsageRequests = steps.filter(
    (step) => step.usage.inputTokens === null || step.usage.outputTokens === null,
  ).length;
  return {
    requests: steps.length,
    inputTokens: tokenMeasure(steps.map((step) => step.usage.inputTokens)),
    outputTokens: tokenMeasure(steps.map((step) => step.usage.outputTokens)),
    totalTokens: tokenMeasure(totalPerRequest),
    cachedInputTokens: tokenMeasure(steps.map((step) => step.usage.cachedInputTokens)),
    incompleteUsageRequests,
    incompleteUsageTrials: rows.filter(
      (row) =>
        row.steps.length === 0 ||
        row.steps.some(
          (step) => step.usage.inputTokens === null || step.usage.outputTokens === null,
        ),
    ).length,
    trialsWithoutUsage: rows.filter((row) => row.steps.length === 0).length,
  };
}

function summarizeArm(
  rows: readonly EvalRunResult[],
  taskCount: number,
  expectedRepeats: number,
): DebuggingArmReport {
  const expectedTrials = taskCount * expectedRepeats;
  const byTrial = groupByTrial(rows);
  const uniqueRows = Array.from(byTrial.values()).flatMap((group) =>
    group.length === 1 ? group : [],
  );
  const statusCounts: Record<EvalRunResult["status"], number> = {
    completed: 0,
    "no-answer": 0,
    "step-limit": 0,
    failed: 0,
    "budget-exhausted": 0,
  };
  for (const row of rows) statusCounts[row.status] += 1;

  const correctTrials = uniqueRows.filter(
    (row) => row.status === "completed" && row.correct === true,
  ).length;
  const incorrectTrials = uniqueRows.filter(
    (row) => row.status === "completed" && row.correct === false,
  ).length;
  const ungradedTrials = uniqueRows.filter(
    (row) => row.status === "completed" && row.correct === null,
  ).length;
  const failedTrials = uniqueRows.filter((row) => row.status !== "completed").length;
  const gradedTrials = correctTrials + incorrectTrials;
  const allCalls = rows.flatMap(callsIn);
  const mcpCalls = allCalls.filter((call) => call.name !== RUN_PROBE_TOOL_NAME).length;
  const isErrorResults = rows.reduce((count, row) => count + row.isErrorCount, 0);
  const trialCalls = uniqueRows.map(callsIn);
  const trialsWithCall = trialCalls.filter((calls) =>
    calls.some((call) => call.name === "investigation"),
  ).length;

  return {
    runIds: Array.from(new Set(rows.map((row) => row.runId))),
    expectedTrials,
    recordedTrials: byTrial.size,
    missingTrials: Math.max(0, expectedTrials - byTrial.size),
    duplicateTrials: Array.from(byTrial.values()).filter((group) => group.length > 1).length,
    statusCounts,
    correctTrials,
    incorrectTrials,
    ungradedTrials,
    failedTrials,
    gradedTrials,
    accuracy: gradedTrials > 0 ? correctTrials / gradedTrials : null,
    correctPerAssignedTrial: correctTrials / expectedTrials,
    investigation: {
      calls: allCalls.filter((call) => call.name === "investigation").length,
      trialsWithCall,
      callRate: trialsWithCall / expectedTrials,
    },
    mcp: {
      calls: mcpCalls,
      isErrorResults,
      isErrorRate: mcpCalls === 0 ? null : isErrorResults / mcpCalls,
    },
    tokens: usageForRows(rows),
  };
}

function comparisonSummary(result: PairedComparisonResult): DebuggingPairedComparison {
  return {
    expectedTasks: result.expectedTasks,
    pairedTasks: result.pairedTasks,
    missingRuns: result.missingRuns,
    failedRuns: result.failedRuns,
    ungradedRuns: result.ungradedRuns,
    duplicateRuns: result.duplicateRuns,
    candidateAccuracy: result.candidateMeanAccuracy,
    referenceAccuracy: result.referenceMeanAccuracy,
    meanDifference: result.meanDifference,
    standardError: result.standardError,
    confidenceInterval95:
      result.lower95 === null || result.upper95 === null
        ? null
        : { lower: result.lower95, upper: result.upper95 },
  };
}

function compareRows(
  referenceRows: readonly EvalRunResult[],
  candidateRows: readonly EvalRunResult[],
  taskIds: readonly string[],
  modelSlot: string,
  expectedRepeats: number,
): DebuggingPairedComparison {
  return comparisonSummary(
    analyzePairedComparison([...referenceRows, ...candidateRows], {
      modelSlot,
      candidateCondition: "ultrathinking",
      referenceCondition: "no-mcp",
      taskIds,
      expectedRepeats,
      purpose: "superiority",
    }),
  );
}

function fullyUsedTaskIds(
  taskIds: readonly string[],
  noMcpRows: readonly EvalRunResult[],
  promptedRows: readonly EvalRunResult[],
  expectedRepeats: number,
): string[] {
  const noMcpByTrial = groupByTrial(noMcpRows);
  const promptedByTrial = groupByTrial(promptedRows);
  return taskIds.filter((taskId) =>
    Array.from({ length: expectedRepeats }, (_, index) => index + 1).every((repeat) => {
      const key = `${taskId}\u0000${String(repeat)}`;
      const noMcp = noMcpByTrial.get(key);
      const prompted = promptedByTrial.get(key);
      const noMcpRow = noMcp?.length === 1 ? noMcp[0] : undefined;
      const promptedRow = prompted?.length === 1 ? prompted[0] : undefined;
      return (
        noMcpRow?.status === "completed" &&
        noMcpRow.correct !== null &&
        promptedRow?.status === "completed" &&
        promptedRow.correct !== null &&
        callsInvestigation(promptedRow) > 0
      );
    }),
  );
}

function makeExploratoryInterpretation(
  comparison: DebuggingPairedComparison | null,
): DebuggingInvestigationReport["exploratoryInterpretation"] {
  const criterion =
    "A positive signal requires a complete task-paired 95% interval above zero for prompted trials that called Investigation in both repeats.";
  if (
    comparison === null ||
    comparison.pairedTasks < 2 ||
    comparison.missingRuns !== 0 ||
    comparison.failedRuns !== 0 ||
    comparison.ungradedRuns !== 0 ||
    comparison.duplicateRuns !== 0 ||
    comparison.confidenceInterval95 === null
  ) {
    return {
      comparison: "promptedUsedVsNoMcp",
      decision: "inconclusive",
      pairedTasks: comparison?.pairedTasks ?? 0,
      confidenceInterval95: comparison?.confidenceInterval95 ?? null,
      criterion,
      explanation:
        "The prompted trials with an Investigation call in both repeats do not provide a complete paired interval for this exploratory comparison.",
    };
  }
  if (comparison.confidenceInterval95.lower > 0) {
    return {
      comparison: "promptedUsedVsNoMcp",
      decision: "positive-signal",
      pairedTasks: comparison.pairedTasks,
      confidenceInterval95: comparison.confidenceInterval95,
      criterion,
      explanation:
        "The exploratory task-paired 95% interval is above zero for tasks with Investigation calls in both repeats.",
    };
  }
  if (comparison.confidenceInterval95.upper < 0) {
    return {
      comparison: "promptedUsedVsNoMcp",
      decision: "negative-signal",
      pairedTasks: comparison.pairedTasks,
      confidenceInterval95: comparison.confidenceInterval95,
      criterion,
      explanation:
        "The exploratory task-paired 95% interval is below zero for tasks with Investigation calls in both repeats.",
    };
  }
  return {
    comparison: "promptedUsedVsNoMcp",
    decision: "inconclusive",
    pairedTasks: comparison.pairedTasks,
    confidenceInterval95: comparison.confidenceInterval95,
    criterion,
    explanation:
      "The exploratory task-paired 95% interval includes zero, so it does not show a clear positive or negative signal.",
  };
}

export function buildDebuggingInvestigationReport({
  tasks,
  noMcpRows,
  availableRows,
  promptedRows,
  modelSlot,
  expectedRepeats,
  recoveryAttempts,
  recoveryMetadataProvided,
}: BuildDebuggingInvestigationReportOptions): DebuggingInvestigationReport {
  const attempts = recoveryAttempts ?? [];
  if (tasks.length === 0) throw new Error("Debugging report requires frozen task rows.");
  if (!Number.isSafeInteger(expectedRepeats) || expectedRepeats < 1) {
    throw new Error("expectedRepeats must be a positive integer.");
  }
  const taskIds = tasks.map((task) => task.id);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  if (taskById.size !== tasks.length) throw new Error("Debugging task ids must be unique.");
  for (const task of tasks) {
    if (task.category !== "debugging" || task.graderId !== "debugging-diagnosis-v1") {
      throw new Error(`Unexpected debugging task: ${task.id}.`);
    }
  }

  validateRows(noMcpRows, "no-mcp", taskById, modelSlot, expectedRepeats, "no-MCP");
  validateRows(availableRows, "ultrathinking", taskById, modelSlot, expectedRepeats, "available");
  validateRows(promptedRows, "ultrathinking", taskById, modelSlot, expectedRepeats, "prompted");

  const noMcpRunId = assertOneRun(noMcpRows, "no-MCP");
  const availableRunId = assertOneRun(availableRows, "available");
  const promptedRunId = assertOneRun(promptedRows, "prompted");
  const allowedRunIds = new Set([availableRunId, promptedRunId].filter((id) => id !== null));
  for (const attempt of attempts) {
    if (
      !allowedRunIds.has(attempt.runId) ||
      !Number.isSafeInteger(attempt.failedTrialsWithoutRows) ||
      attempt.failedTrialsWithoutRows < 0 ||
      !Number.isSafeInteger(attempt.savedRowsAtCheckpoint) ||
      attempt.savedRowsAtCheckpoint < 0 ||
      !Number.isSafeInteger(attempt.reportedInputTokensAtCheckpoint) ||
      attempt.reportedInputTokensAtCheckpoint < 0 ||
      !Number.isSafeInteger(attempt.reportedOutputTokensAtCheckpoint) ||
      attempt.reportedOutputTokensAtCheckpoint < 0
    ) {
      throw new Error(`Unexpected recovery attempt metadata for run ${attempt.runId}.`);
    }
  }
  if (noMcpRunId !== null && availableRunId !== null && noMcpRunId !== availableRunId) {
    throw new Error("no-MCP and Investigation-available rows must come from the same run.");
  }
  if (promptedRunId !== null && promptedRunId === availableRunId) {
    throw new Error("The prompted Investigation arm must have its own run id.");
  }
  const sharedSystemPrompts = new Set(
    [...noMcpRows, ...availableRows].map((row) => row.systemPrompt),
  );
  const promptedSystemPrompts = new Set(promptedRows.map((row) => row.systemPrompt));
  if (sharedSystemPrompts.size > 1 || promptedSystemPrompts.size > 1) {
    throw new Error("Rows within each prompt arm must use one system prompt.");
  }
  const sharedPrompt = sharedSystemPrompts.values().next().value;
  const promptedPrompt = promptedSystemPrompts.values().next().value;
  if (
    sharedPrompt !== undefined &&
    promptedPrompt !== undefined &&
    sharedPrompt === promptedPrompt
  ) {
    throw new Error("The prompted arm must use a distinct system prompt.");
  }

  const availableComparison = compareRows(
    noMcpRows,
    availableRows,
    taskIds,
    modelSlot,
    expectedRepeats,
  );
  const promptedComparison = compareRows(
    noMcpRows,
    promptedRows,
    taskIds,
    modelSlot,
    expectedRepeats,
  );
  const usedTaskIds = fullyUsedTaskIds(taskIds, noMcpRows, promptedRows, expectedRepeats);
  const promptedUsedComparison =
    usedTaskIds.length === 0
      ? null
      : compareRows(noMcpRows, promptedRows, usedTaskIds, modelSlot, expectedRepeats);
  const unknownUsageTrials = attempts.reduce(
    (total, attempt) => total + attempt.failedTrialsWithoutRows,
    0,
  );

  const arms = {
    "no-mcp": summarizeArm(noMcpRows, tasks.length, expectedRepeats),
    "investigation-available": summarizeArm(availableRows, tasks.length, expectedRepeats),
    "investigation-prompted": summarizeArm(promptedRows, tasks.length, expectedRepeats),
  };
  const trialComplete = (arm: DebuggingArmReport): boolean =>
    arm.missingTrials === 0 &&
    arm.duplicateTrials === 0 &&
    arm.failedTrials === 0 &&
    arm.ungradedTrials === 0;
  const tokenUsageComplete = (arm: DebuggingArmReport): boolean =>
    arm.missingTrials === 0 &&
    arm.duplicateTrials === 0 &&
    arm.tokens.incompleteUsageRequests === 0 &&
    arm.tokens.trialsWithoutUsage === 0;

  return {
    version: 1,
    comparisonScope: "exploratory-synthetic-no-mcp",
    modelSlot,
    taskCount: tasks.length,
    repeatsPerCondition: expectedRepeats,
    arms,
    comparisons: {
      availabilityVsNoMcp: availableComparison,
      promptedVsNoMcp: promptedComparison,
      promptedUsedVsNoMcp: promptedUsedComparison,
    },
    recovery: {
      metadataProvided: recoveryMetadataProvided ?? recoveryAttempts !== undefined,
      attempts: [...attempts],
      failedTrialsWithoutRows: unknownUsageTrials,
      trialsWithUnknownUsage: unknownUsageTrials,
    },
    exploratoryInterpretation: makeExploratoryInterpretation(promptedUsedComparison),
    completeness: {
      trialsComplete: Object.values(arms).every(trialComplete),
      tokenUsageComplete: Object.values(arms).every(tokenUsageComplete) && unknownUsageTrials === 0,
    },
  };
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function tokenCell(measure: TokenMeasure): string {
  const requestCount = measure.requestsWithValue + measure.requestsMissingValue;
  return `${measure.observed.toLocaleString()} (${String(measure.requestsWithValue)}/${String(requestCount)} requests)`;
}

function percentagePoints(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)} pp`;
}

export function renderDebuggingInvestigationMarkdown(report: DebuggingInvestigationReport): string {
  const conditionRows = Object.entries(report.arms).map(
    ([name, condition]) =>
      `| ${name} | ${String(condition.correctTrials)}/${String(condition.gradedTrials)} | ${percent(condition.accuracy)} | ` +
      `${String(condition.investigation.trialsWithCall)}/${String(condition.expectedTrials)} (${percent(condition.investigation.callRate)}) | ` +
      `${String(condition.investigation.calls)} | ${String(condition.mcp.isErrorResults)}/${String(condition.mcp.calls)} (${percent(condition.mcp.isErrorRate)}) | ` +
      `${tokenCell(condition.tokens.inputTokens)} | ${tokenCell(condition.tokens.outputTokens)} | ${tokenCell(condition.tokens.totalTokens)} |`,
  );
  const comparisons: { label: string; comparison: DebuggingPairedComparison }[] = [
    {
      label: "Investigation available vs no-MCP",
      comparison: report.comparisons.availabilityVsNoMcp,
    },
    {
      label: "Prompted Investigation vs no-MCP",
      comparison: report.comparisons.promptedVsNoMcp,
    },
  ];
  if (report.comparisons.promptedUsedVsNoMcp !== null) {
    comparisons.push({
      label: "Prompted and used in both repeats vs no-MCP",
      comparison: report.comparisons.promptedUsedVsNoMcp,
    });
  }
  const comparisonRows = comparisons.map(({ label, comparison }) => {
    const interval =
      comparison.confidenceInterval95 === null
        ? "n/a"
        : `${percentagePoints(comparison.confidenceInterval95.lower)} to ${percentagePoints(comparison.confidenceInterval95.upper)}`;
    return (
      `| ${label} | ${String(comparison.pairedTasks)}/${String(comparison.expectedTasks)} | ` +
      `${percentagePoints(comparison.meanDifference)} | ${interval} | ` +
      `${String(comparison.missingRuns)}/${String(comparison.failedRuns)}/${String(comparison.ungradedRuns)}/${String(comparison.duplicateRuns)} |`
    );
  });
  const completenessRows = Object.entries(report.arms).map(
    ([name, condition]) =>
      `| ${name} | ${String(condition.missingTrials)} | ${String(condition.duplicateTrials)} | ${String(condition.failedTrials)} | ` +
      `${String(condition.ungradedTrials)} | ${String(condition.tokens.incompleteUsageRequests)} | ${String(condition.tokens.incompleteUsageTrials)} |`,
  );
  const recoveryRows = report.recovery.attempts.map(
    (attempt) =>
      `| ${attempt.runId} | ${String(attempt.failedTrialsWithoutRows)} | ${String(attempt.savedRowsAtCheckpoint)} | ` +
      `${attempt.reportedInputTokensAtCheckpoint.toLocaleString()} | ${attempt.reportedOutputTokensAtCheckpoint.toLocaleString()} | ` +
      `${attempt.failureDetail ?? "not captured"} |`,
  );

  return [
    "# Debugging Investigation comparison",
    "",
    `Model slot: ${report.modelSlot}. Tasks: ${String(report.taskCount)}. Repeats per Condition: ${String(report.repeatsPerCondition)}.`,
    `Trial data complete: ${String(report.completeness.trialsComplete)}. Token usage complete: ${String(report.completeness.tokenUsageComplete)}.`,
    "This synthetic no-MCP comparison is exploratory under ADR 0002 and does not support a product claim.",
    `Failed attempts without persisted rows: ${String(report.recovery.failedTrialsWithoutRows)}; token usage unknown for ${String(report.recovery.trialsWithUnknownUsage)}.`,
    `Recovery metadata file: ${report.recovery.metadataProvided ? "provided" : "not provided"}.`,
    "",
    "## Results by Condition",
    "",
    "Input, output, and total tokens are observed totals from persisted result rows. Missing request counts remain explicit.",
    "",
    "| Condition | Correct / graded | Accuracy | Trials with Investigation | Investigation calls | isError / MCP calls | Input tokens | Output tokens | Total tokens |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...conditionRows,
    "",
    "## Task-paired comparisons",
    "",
    "Mean differences and intervals are in percentage points. The interval is the task-level two-sided 95% normal approximation. Missing, failed, ungraded, and duplicate run counts are shown in that order.",
    "",
    "| Candidate vs no-MCP Condition | Paired tasks | Accuracy difference | 95% interval | Missing / failed / ungraded / duplicate runs |",
    "|---|---:|---:|---:|---:|",
    ...comparisonRows,
    "",
    "## Exploratory interpretation",
    "",
    `Interpretation: **${report.exploratoryInterpretation.decision}**. ${report.exploratoryInterpretation.explanation}`,
    report.exploratoryInterpretation.criterion,
    "This comparison covers tasks where Luna called Investigation in both repeats. It does not isolate the causal effect of the tool because the model chose which tasks to use it on.",
    "",
    "## Incomplete data",
    "",
    "| Condition | Missing trials | Duplicate trials | Failed trials | Ungraded trials | Requests missing complete usage | Trials with incomplete usage |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...completenessRows,
    "",
    "## Recovered attempts with unknown usage",
    "",
    "These failed attempts were retried successfully, but the runner did not persist their result rows or token usage. Checkpoint token totals below are the runner-reported totals at that time and exclude unknown failed-trial usage.",
    "",
    "| Run | Failed trials without rows | Saved rows at checkpoint | Reported input tokens | Reported output tokens | Failure detail |",
    "|---|---:|---:|---:|---:|---|",
    ...(recoveryRows.length > 0 ? recoveryRows : ["| none | 0 | 0 | 0 | 0 | none |"]),
    "",
  ].join("\n");
}

function assertRunConfiguration(available: EvaluationConfig, prompted: EvaluationConfig): void {
  const availableModel = available.models[0];
  const promptedModel = prompted.models[0];
  if (
    availableModel?.provider !== "openai-chatgpt-plan" ||
    promptedModel?.provider !== "openai-chatgpt-plan" ||
    available.models.length !== 1 ||
    prompted.models.length !== 1 ||
    JSON.stringify(availableModel) !== JSON.stringify(promptedModel) ||
    availableModel.id !== "gpt-6-luna-none" ||
    availableModel.model !== "gpt-6-luna" ||
    availableModel.reasoningEffort !== "none" ||
    availableModel.repeats !== 2 ||
    available.runId === prompted.runId ||
    JSON.stringify(available.conditions) !== JSON.stringify(["no-mcp", "ultrathinking"]) ||
    JSON.stringify(prompted.conditions) !== JSON.stringify(["ultrathinking"]) ||
    available.phase !== "scored" ||
    prompted.phase !== "scored" ||
    available.maxSteps !== 8 ||
    prompted.maxSteps !== 8 ||
    available.reserveFinalAnswer !== true ||
    prompted.reserveFinalAnswer !== true ||
    available.budgetLimitUsd !== 1 ||
    prompted.budgetLimitUsd !== 1 ||
    available.taskFile !== prompted.taskFile ||
    JSON.stringify(available.codeSandbox) !== JSON.stringify({ image: DEBUGGING_SANDBOX_IMAGE }) ||
    JSON.stringify(prompted.codeSandbox) !== JSON.stringify({ image: DEBUGGING_SANDBOX_IMAGE }) ||
    available.systemPrompt !== STANDARD_SYSTEM_PROMPT ||
    prompted.systemPrompt !== PROMPTED_SYSTEM_PROMPT ||
    available.ultrathinkingServer.command !== "node" ||
    prompted.ultrathinkingServer.command !== "node" ||
    JSON.stringify(available.ultrathinkingServer.args) !== JSON.stringify(["dist/index.js"]) ||
    JSON.stringify(prompted.ultrathinkingServer.args) !== JSON.stringify(["dist/index.js"]) ||
    available.ultrathinkingServer.cwd !== "../.." ||
    prompted.ultrathinkingServer.cwd !== "../.." ||
    available.ultrathinkingServer.env?.["ULTRATHINKING_TOOLS"] !== "work_through,investigation" ||
    prompted.ultrathinkingServer.env?.["ULTRATHINKING_TOOLS"] !== "work_through,investigation"
  ) {
    throw new Error(
      "The Luna debugging configs do not match the required three-Condition protocol.",
    );
  }
}

async function verifyManifest(
  manifestPath: string,
  runId: string,
  configSha256: string,
  taskCount: number,
  taskSha256: string,
): Promise<void> {
  const value = runManifestSchema.parse(JSON.parse(await readFile(manifestPath, "utf8")));
  if (
    value.config.runId !== runId ||
    value.configSha256 !== configSha256 ||
    value.taskCount !== taskCount ||
    value.tasksSha256 !== taskSha256
  ) {
    throw new Error(`Run manifest does not match the task file or config: ${manifestPath}`);
  }
}

async function validateAndGradeRun(
  rows: readonly EvalRunResult[],
  config: EvaluationConfig,
  tasks: ReadonlyMap<string, EvalTask>,
): Promise<void> {
  const model = config.models[0];
  for (const row of rows) {
    const task = tasks.get(row.taskId);
    if (
      task === undefined ||
      row.runId !== config.runId ||
      row.phase !== config.phase ||
      row.systemPrompt !== config.systemPrompt ||
      row.modelSlot !== model?.id ||
      row.provider !== model.provider ||
      row.model !== model.model ||
      !config.conditions.includes(row.condition)
    ) {
      throw new Error(
        `Result row does not match the run config: ${row.taskId}/${String(row.repeat)}.`,
      );
    }
    const grade =
      row.status === "completed" && row.answer !== null
        ? await gradeTaskAnswer(task, row.answer)
        : null;
    row.correct = grade?.correct ?? null;
    row.gradingStatus = grade?.status;
  }
}

export async function reportDebuggingInvestigation(directory: string): Promise<void> {
  const availableConfigPath = path.join(directory, "available.run.json");
  const promptedConfigPath = path.join(directory, "prompted.run.json");
  const { config: availableConfig, sha256: availableConfigSha256 } =
    await readEvaluationConfigSnapshot(availableConfigPath);
  const { config: promptedConfig, sha256: promptedConfigSha256 } =
    await readEvaluationConfigSnapshot(promptedConfigPath);
  assertRunConfiguration(availableConfig, promptedConfig);

  const availableConfigDirectory = path.dirname(availableConfigPath);
  const promptedConfigDirectory = path.dirname(promptedConfigPath);
  const taskPath = path.resolve(availableConfigDirectory, availableConfig.taskFile);
  if (taskPath !== path.resolve(promptedConfigDirectory, promptedConfig.taskFile)) {
    throw new Error("The no-MCP and prompted Conditions must use the same task file.");
  }
  const { tasks, contents: taskContents } = await readTaskFile(taskPath);
  if (tasks.length !== 40)
    throw new Error(`Expected 40 debugging tasks, received ${String(tasks.length)}.`);
  const expectedTaskContents = `${buildDebuggingTasks()
    .map((task) => JSON.stringify(task))
    .join("\n")}\n`;
  if (taskContents !== expectedTaskContents) {
    throw new Error("The task file does not match the current 40 fixed Luna debugging tasks.");
  }
  const taskSha256 = sha256(taskContents);
  const recoveryPath = path.join(directory, "recovery.json");
  const recovery = await readRecoveryMetadata(recoveryPath);
  const allowedRunIds = new Set([availableConfig.runId, promptedConfig.runId]);
  if (recovery.attempts.some((attempt) => !allowedRunIds.has(attempt.runId))) {
    throw new Error("Recovery metadata references a run outside the frozen configs.");
  }
  const availableResultsPath = path.resolve(availableConfigDirectory, availableConfig.resultsPath);
  const promptedResultsPath = path.resolve(promptedConfigDirectory, promptedConfig.resultsPath);
  const [availableText, promptedText] = await Promise.all([
    readFile(availableResultsPath, "utf8"),
    readFile(promptedResultsPath, "utf8"),
  ]);
  const availableRows = parseJsonLines(availableText, evalRunResultSchema, "available run result");
  const promptedRows = parseJsonLines(promptedText, evalRunResultSchema, "prompted run result");
  await Promise.all([
    verifyManifest(
      `${availableResultsPath}.manifest.json`,
      availableConfig.runId,
      availableConfigSha256,
      tasks.length,
      taskSha256,
    ),
    verifyManifest(
      `${promptedResultsPath}.manifest.json`,
      promptedConfig.runId,
      promptedConfigSha256,
      tasks.length,
      taskSha256,
    ),
  ]);

  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  await validateAndGradeRun(availableRows, availableConfig, tasksById);
  await validateAndGradeRun(promptedRows, promptedConfig, tasksById);

  const report = buildDebuggingInvestigationReport({
    tasks,
    noMcpRows: availableRows.filter((row) => row.condition === "no-mcp"),
    availableRows: availableRows.filter((row) => row.condition === "ultrathinking"),
    promptedRows,
    modelSlot: availableConfig.models[0]?.id ?? "",
    expectedRepeats: 2,
    recoveryAttempts: recovery.attempts,
    recoveryMetadataProvided: recovery.provided,
  });
  const markdown = renderDebuggingInvestigationMarkdown(report);
  const suffix =
    report.completeness.trialsComplete && report.completeness.tokenUsageComplete ? "" : ".partial";
  const jsonPath = path.join(directory, `comparison${suffix}.json`);
  const markdownPath = path.join(directory, `comparison${suffix}.md`);
  await Promise.all([
    writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 }),
    writeFile(markdownPath, markdown, { mode: 0o600 }),
  ]);
  process.stdout.write(`Wrote ${jsonPath} and ${markdownPath}\n`);
}

if (import.meta.main) {
  if (process.argv.length > 3) {
    throw new Error("Usage: node --import tsx eval/luna/debugging-report.ts [artifact-directory]");
  }
  const projectRoot = path.resolve(import.meta.dirname, "../..");
  await reportDebuggingInvestigation(
    path.resolve(process.argv[2] ?? path.join(projectRoot, "tmp/debugging-investigation-e3")),
  );
}
