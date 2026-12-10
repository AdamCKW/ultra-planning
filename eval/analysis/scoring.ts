import { compareStrings } from "../shared/utilities.js";

import {
  FROZEN_POLICY,
  isFrozenAnalysisManifestValid,
  isNoMcpPilotRow,
  POLICY_RULES,
} from "./corpus.js";

import type { Condition, EvalRunResult } from "../shared/schema.js";
import type { FrozenAnalysisManifest, FrozenPilotMargin, FrozenTaskReference } from "./corpus.js";

type ComparisonPurpose = "superiority" | "non-inferiority";
export type ComparisonStatus = "superior" | "non-inferior" | "regression" | "inconclusive";

export interface PairedComparisonOptions {
  modelSlot: string;
  candidateCondition: Condition;
  referenceCondition: Condition;
  taskIds: readonly string[];
  expectedRepeats: number;
  purpose: ComparisonPurpose;
  nonInferiorityMargin?: number;
}

export interface PairedComparisonResult {
  modelSlot: string;
  candidateCondition: Condition;
  referenceCondition: Condition;
  purpose: ComparisonPurpose;
  expectedTasks: number;
  pairedTasks: number;
  missingRuns: number;
  failedRuns: number;
  ungradedRuns: number;
  duplicateRuns: number;
  candidateMeanAccuracy: number | null;
  referenceMeanAccuracy: number | null;
  meanDifference: number | null;
  standardError: number | null;
  lower95: number | null;
  upper95: number | null;
  oneSidedLower95: number | null;
  oneSidedUpper95: number | null;
  nonInferiorityMargin: number | null;
  status: ComparisonStatus;
}

export interface PilotMarginOptions {
  modelSlot: string;
  pilotRunId: string;
  targetTaskCount: number;
}

export type EasyTaskTokenCriterion =
  | { kind: "median-token-ratio"; maximum: number }
  | { kind: "median-no-call-input-overhead"; maximum: number };

interface EasyTaskCheckOptions {
  modelSlot: string;
  taskIds: readonly string[];
  expectedRepeats?: number;
  phase: EvalRunResult["phase"];
  maximumToolCallRate: number;
  tokenCriterion: EasyTaskTokenCriterion;
}

export interface EasyTaskCheckResult {
  modelSlot: string;
  expectedTasks: number;
  completePairs: number;
  missingRuns: number;
  failedRuns: number;
  ungradedRuns: number;
  duplicateRuns: number;
  toolCallRate: number | null;
  medianTokenRatio: number | null;
  medianNoCallInputOverheadTokens: number | null;
  tokenCriterion: {
    kind: EasyTaskTokenCriterion["kind"];
    value: number | null;
    maximum: number;
  };
  noMcpAccuracy: number | null;
  ultrathinkingAccuracy: number | null;
  accuracyDrop: number | null;
  maximumToolCallRate: number;
  maximumMedianTokenRatio: number | null;
  maximumMedianNoCallInputOverheadTokens: number | null;
  status: "passed" | "failed" | "inconclusive";
}

interface DescriptiveComparison extends Omit<PairedComparisonResult, "status"> {
  status: "descriptive-only";
  intervalStatus: ComparisonStatus;
}

interface CategoryInterval extends DescriptiveComparison {
  category: string;
}

export interface FrozenEvaluationReport {
  version: 1;
  runId: string;
  frozenManifestSha256: string;
  createdAt: string;
  superiority: PairedComparisonResult[];
  nonInferiority: PairedComparisonResult[];
  baselineDescriptive: DescriptiveComparison[];
  categoryIntervals: CategoryInterval[];
  easyTaskChecks: EasyTaskCheckResult[];
  overallStatus: "success" | "regression" | "inconclusive";
  notes: string[];
}

interface TaskConditionRows {
  rows: Map<number, EvalRunResult[]>;
}

const ONE_SIDED_Z_95 = 1.6448536269514722;
const TWO_SIDED_Z_975 = 1.959963984540054;
const ONE_SIDED_Z_80_POWER = 0.8416212335729143;

function sampleVariance(values: readonly number[], mean: number): number {
  if (values.length < 2) return 0;
  const squared = values.reduce((total, value) => total + (value - mean) ** 2, 0);
  return squared / (values.length - 1);
}

function average(values: readonly number[]): number | null {
  return values.length === 0
    ? null
    : values.reduce((total, value) => total + value, 0) / values.length;
}

function groupConditionRows(
  rows: readonly EvalRunResult[],
  modelSlot: string,
  taskIds: ReadonlySet<string>,
  condition: Condition,
  phase: EvalRunResult["phase"],
): Map<string, TaskConditionRows> {
  const grouped = new Map<string, TaskConditionRows>();
  for (const row of rows) {
    if (
      row.modelSlot !== modelSlot ||
      row.condition !== condition ||
      !taskIds.has(row.taskId) ||
      row.phase !== phase
    ) {
      continue;
    }
    const task = grouped.get(row.taskId) ?? { rows: new Map<number, EvalRunResult[]>() };
    const repeats = task.rows.get(row.repeat) ?? [];
    repeats.push(row);
    task.rows.set(row.repeat, repeats);
    grouped.set(row.taskId, task);
  }
  return grouped;
}

function accuracyValue(row: EvalRunResult): number | null {
  if (row.status !== "completed" || row.correct === null) return null;
  return row.correct ? 1 : 0;
}

function checkExpectedRows(
  grouped: Map<string, TaskConditionRows>,
  taskId: string,
  expectedRepeats: number,
): { outcomes: number[]; missing: number; failed: number; ungraded: number; duplicate: number } {
  const task = grouped.get(taskId);
  const outcomes: number[] = [];
  let missing = 0;
  let failed = 0;
  let ungraded = 0;
  let duplicate = 0;
  for (let repeat = 1; repeat <= expectedRepeats; repeat += 1) {
    const rows = task?.rows.get(repeat) ?? [];
    if (rows.length === 0) {
      missing += 1;
      continue;
    }
    if (rows.length > 1) {
      duplicate += rows.length - 1;
      continue;
    }
    const row = rows[0];
    if (row === undefined) {
      missing += 1;
      continue;
    }
    if (row.status !== "completed") {
      failed += 1;
      continue;
    }
    if (row.correct === null) {
      ungraded += 1;
      continue;
    }
    outcomes.push(row.correct ? 1 : 0);
  }
  const rowsByRepeat = task?.rows;
  if (rowsByRepeat !== undefined) {
    for (const [repeat, rows] of rowsByRepeat) {
      if (repeat > expectedRepeats || repeat < 1) duplicate += rows.length;
    }
  }
  return { outcomes, missing, failed, ungraded, duplicate };
}

function compareWithPurpose(
  purpose: ComparisonPurpose,
  isComplete: boolean,
  oneSidedLower95: number | null,
  oneSidedUpper95: number | null,
  margin: number | null,
): ComparisonStatus {
  if (!isComplete || oneSidedLower95 === null || oneSidedUpper95 === null) return "inconclusive";
  if (purpose === "superiority") return oneSidedLower95 > 0 ? "superior" : "inconclusive";
  if (margin === null) return "inconclusive";
  if (oneSidedLower95 > -margin) return "non-inferior";
  if (oneSidedUpper95 < -margin) return "regression";
  return "inconclusive";
}

export function analyzePairedComparison(
  rows: readonly EvalRunResult[],
  options: PairedComparisonOptions,
): PairedComparisonResult {
  if (options.taskIds.length === 0) throw new Error("Paired comparison requires frozen task ids.");
  if (!Number.isSafeInteger(options.expectedRepeats) || options.expectedRepeats < 1) {
    throw new Error("expectedRepeats must be a positive integer.");
  }
  if (options.nonInferiorityMargin !== undefined && options.nonInferiorityMargin < 0) {
    throw new Error("Non-inferiority margins must be nonnegative.");
  }
  const expectedTaskIds = new Set(options.taskIds);
  if (expectedTaskIds.size !== options.taskIds.length)
    throw new Error("Frozen task ids must be unique.");
  const candidateRows = groupConditionRows(
    rows,
    options.modelSlot,
    expectedTaskIds,
    options.candidateCondition,
    "scored",
  );
  const referenceRows = groupConditionRows(
    rows,
    options.modelSlot,
    expectedTaskIds,
    options.referenceCondition,
    "scored",
  );

  const candidateTaskAccuracies: number[] = [];
  const referenceTaskAccuracies: number[] = [];
  const taskDifferences: number[] = [];
  let missingRuns = 0;
  let failedRuns = 0;
  let ungradedRuns = 0;
  let duplicateRuns = 0;

  for (const taskId of options.taskIds) {
    const candidate = checkExpectedRows(candidateRows, taskId, options.expectedRepeats);
    const reference = checkExpectedRows(referenceRows, taskId, options.expectedRepeats);
    missingRuns += candidate.missing + reference.missing;
    failedRuns += candidate.failed + reference.failed;
    ungradedRuns += candidate.ungraded + reference.ungraded;
    duplicateRuns += candidate.duplicate + reference.duplicate;
    if (
      candidate.outcomes.length !== options.expectedRepeats ||
      reference.outcomes.length !== options.expectedRepeats
    ) {
      continue;
    }
    const candidateAccuracy = average(candidate.outcomes);
    const referenceAccuracy = average(reference.outcomes);
    if (candidateAccuracy === null || referenceAccuracy === null) continue;
    candidateTaskAccuracies.push(candidateAccuracy);
    referenceTaskAccuracies.push(referenceAccuracy);
    taskDifferences.push(candidateAccuracy - referenceAccuracy);
  }

  const pairedTasks = taskDifferences.length;
  const meanDifference = average(taskDifferences);
  const candidateMeanAccuracy = average(candidateTaskAccuracies);
  const referenceMeanAccuracy = average(referenceTaskAccuracies);
  const standardError =
    meanDifference === null || pairedTasks < 2
      ? null
      : Math.sqrt(sampleVariance(taskDifferences, meanDifference) / pairedTasks);
  const lower95 =
    meanDifference === null || standardError === null
      ? null
      : meanDifference - TWO_SIDED_Z_975 * standardError;
  const upper95 =
    meanDifference === null || standardError === null
      ? null
      : meanDifference + TWO_SIDED_Z_975 * standardError;
  const oneSidedLower95 =
    meanDifference === null || standardError === null
      ? null
      : meanDifference - ONE_SIDED_Z_95 * standardError;
  const oneSidedUpper95 =
    meanDifference === null || standardError === null
      ? null
      : meanDifference + ONE_SIDED_Z_95 * standardError;
  const isComplete =
    pairedTasks === options.taskIds.length &&
    missingRuns === 0 &&
    failedRuns === 0 &&
    ungradedRuns === 0 &&
    duplicateRuns === 0;
  const margin = options.nonInferiorityMargin ?? null;

  return {
    modelSlot: options.modelSlot,
    candidateCondition: options.candidateCondition,
    referenceCondition: options.referenceCondition,
    purpose: options.purpose,
    expectedTasks: options.taskIds.length,
    pairedTasks,
    missingRuns,
    failedRuns,
    ungradedRuns,
    duplicateRuns,
    candidateMeanAccuracy,
    referenceMeanAccuracy,
    meanDifference,
    standardError,
    lower95,
    upper95,
    oneSidedLower95,
    oneSidedUpper95,
    nonInferiorityMargin: margin,
    status: compareWithPurpose(
      options.purpose,
      isComplete,
      oneSidedLower95,
      oneSidedUpper95,
      margin,
    ),
  };
}

export function computePilotNonInferiorityMargin(
  pilotRows: readonly EvalRunResult[],
  options: PilotMarginOptions,
): FrozenPilotMargin {
  if (!Number.isSafeInteger(options.targetTaskCount) || options.targetTaskCount < 1) {
    throw new Error("targetTaskCount must be a positive integer.");
  }
  if (options.pilotRunId.trim().length === 0)
    throw new Error("The frozen MDE calculation requires an explicit pilot run id.");

  const rowsByTask = Map.groupBy(
    pilotRows.filter(
      (row) => row.modelSlot === options.modelSlot && isNoMcpPilotRow(row, options.pilotRunId),
    ),
    (row) => row.taskId,
  );
  if (rowsByTask.size === 0) throw new Error(`No K=2 no-MCP pilot rows for ${options.modelSlot}.`);
  const repeatCount = FROZEN_POLICY.pilotRepeats;

  let correct = 0;
  let total = 0;
  for (const [taskId, taskRows] of rowsByTask) {
    if (taskRows.length !== repeatCount)
      throw new Error(`Pilot task ${taskId} does not have exactly K=2 rows.`);
    const seenRepeats = new Set<number>();
    for (const row of taskRows) {
      if (seenRepeats.has(row.repeat))
        throw new Error(`Pilot task ${taskId} has duplicate repeats.`);
      seenRepeats.add(row.repeat);
      if (row.status !== "completed" || row.correct === null) {
        throw new Error(`Pilot task ${taskId} has failed or ungraded data; MDE cannot be frozen.`);
      }
      if (row.repeat < 1 || row.repeat > repeatCount) {
        throw new Error(`Pilot task ${taskId} repeat is outside K=2.`);
      }
      if (row.correct) correct += 1;
      total += 1;
    }
  }
  const pilotAccuracy = correct / total;
  const variance = (2 * pilotAccuracy * (1 - pilotAccuracy)) / options.targetTaskCount;
  const minimumDetectableEffect = (ONE_SIDED_Z_95 + ONE_SIDED_Z_80_POWER) * Math.sqrt(variance);

  return {
    modelSlot: options.modelSlot,
    pilotRunId: options.pilotRunId,
    pilotTaskCount: rowsByTask.size,
    pilotRepeatCount: repeatCount,
    pilotAccuracy,
    targetTaskCount: options.targetTaskCount,
    alpha: FROZEN_POLICY.alpha,
    power: FROZEN_POLICY.power,
    minimumDetectableEffect,
    margin: Math.min(FROZEN_POLICY.maximumMargin, minimumDetectableEffect),
    maximumMargin: FROZEN_POLICY.maximumMargin,
    formula: POLICY_RULES.nonInferiorityMarginMethod,
  };
}

function totalTokens(row: EvalRunResult): number | null {
  if (row.steps.length === 0) return null;
  let total = 0;
  for (const step of row.steps) {
    if (step.usage.totalTokens !== null) {
      total += step.usage.totalTokens;
    } else if (step.usage.inputTokens !== null && step.usage.outputTokens !== null) {
      total += step.usage.inputTokens + step.usage.outputTokens;
    } else {
      return null;
    }
  }
  return total;
}

function inputTokens(row: EvalRunResult): number | null {
  if (row.steps.length === 0) return null;
  let total = 0;
  for (const step of row.steps) {
    if (step.usage.inputTokens === null) return null;
    total += step.usage.inputTokens;
  }
  return total;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const ordered = values.toSorted((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  const lower = ordered[middle - 1];
  const upper = ordered[middle];
  return lower !== undefined && upper !== undefined && ordered.length % 2 === 0
    ? (lower + upper) / 2
    : (ordered[middle] ?? null);
}

export function computeEasyTaskCheck(
  rows: readonly EvalRunResult[],
  options: EasyTaskCheckOptions,
): EasyTaskCheckResult {
  if (options.taskIds.length === 0)
    throw new Error("Easy-task evaluation requires frozen task ids.");
  const expectedRepeats = options.expectedRepeats ?? FROZEN_POLICY.easyRepeats;
  if (!Number.isSafeInteger(expectedRepeats) || expectedRepeats < 1) {
    throw new Error("Easy-task expectedRepeats must be a positive integer.");
  }
  const { maximumToolCallRate, tokenCriterion } = options;
  const taskIds = new Set(options.taskIds);
  const { phase } = options;
  const ultraRows = groupConditionRows(rows, options.modelSlot, taskIds, "ultrathinking", phase);
  const noMcpRows = groupConditionRows(rows, options.modelSlot, taskIds, "no-mcp", phase);
  let missingRuns = 0;
  let failedRuns = 0;
  let ungradedRuns = 0;
  let duplicateRuns = 0;
  let completePairs = 0;
  let toolCalls = 0;
  let expectedUltraRuns = 0;
  const ratios: number[] = [];
  const noCallInputOverheads: number[] = [];
  const noMcpAccuracy: number[] = [];
  const ultrathinkingAccuracy: number[] = [];

  for (const taskId of options.taskIds) {
    const ultra = checkExpectedRows(ultraRows, taskId, expectedRepeats);
    const control = checkExpectedRows(noMcpRows, taskId, expectedRepeats);
    missingRuns += ultra.missing + control.missing;
    failedRuns += ultra.failed + control.failed;
    ungradedRuns += ultra.ungraded + control.ungraded;
    duplicateRuns += ultra.duplicate + control.duplicate;
    for (let repeat = 1; repeat <= expectedRepeats; repeat += 1) {
      const ultraRun = ultraRows.get(taskId)?.rows.get(repeat)?.[0];
      const controlRun = noMcpRows.get(taskId)?.rows.get(repeat)?.[0];
      if (ultraRun === undefined || controlRun === undefined) continue;
      expectedUltraRuns += 1;
      if (ultraRun.toolCallCount > 0) toolCalls += 1;
      const ultraOutcome = accuracyValue(ultraRun);
      const controlOutcome = accuracyValue(controlRun);
      if (ultraOutcome === null || controlOutcome === null) continue;
      const ultraTokens = totalTokens(ultraRun);
      const controlTokens = totalTokens(controlRun);
      if (ultraTokens === null || controlTokens === null || controlTokens <= 0) {
        ungradedRuns += 1;
        continue;
      }
      const ultraInputTokens = inputTokens(ultraRun);
      const controlInputTokens = inputTokens(controlRun);
      if (
        tokenCriterion.kind === "median-no-call-input-overhead" &&
        ultraRun.toolCallCount === 0 &&
        (ultraInputTokens === null || controlInputTokens === null)
      ) {
        ungradedRuns += 1;
        continue;
      }
      completePairs += 1;
      ultrathinkingAccuracy.push(ultraOutcome);
      noMcpAccuracy.push(controlOutcome);
      ratios.push(ultraTokens / controlTokens);
      if (
        ultraRun.toolCallCount === 0 &&
        ultraInputTokens !== null &&
        controlInputTokens !== null
      ) {
        noCallInputOverheads.push(ultraInputTokens - controlInputTokens);
      }
    }
  }

  const toolCallRate = expectedUltraRuns === 0 ? null : toolCalls / expectedUltraRuns;
  const medianTokenRatio = median(ratios);
  const medianNoCallInputOverheadTokens = median(noCallInputOverheads);
  const tokenCriterionValue =
    tokenCriterion.kind === "median-token-ratio"
      ? medianTokenRatio
      : medianNoCallInputOverheadTokens;
  const noMcpMean = average(noMcpAccuracy);
  const ultrathinkingMean = average(ultrathinkingAccuracy);
  const accuracyDrop =
    noMcpMean === null || ultrathinkingMean === null ? null : noMcpMean - ultrathinkingMean;
  const isComplete =
    completePairs === options.taskIds.length * expectedRepeats &&
    missingRuns === 0 &&
    failedRuns === 0 &&
    ungradedRuns === 0 &&
    duplicateRuns === 0;
  let status: EasyTaskCheckResult["status"];
  if (
    !isComplete ||
    toolCallRate === null ||
    tokenCriterionValue === null ||
    accuracyDrop === null
  ) {
    status = "inconclusive";
  } else if (
    toolCallRate <= maximumToolCallRate &&
    tokenCriterionValue <= tokenCriterion.maximum &&
    accuracyDrop <= 0
  ) {
    status = "passed";
  } else {
    status = "failed";
  }

  return {
    modelSlot: options.modelSlot,
    expectedTasks: options.taskIds.length,
    completePairs,
    missingRuns,
    failedRuns,
    ungradedRuns,
    duplicateRuns,
    toolCallRate,
    medianTokenRatio,
    medianNoCallInputOverheadTokens,
    tokenCriterion: {
      kind: tokenCriterion.kind,
      value: tokenCriterionValue,
      maximum: tokenCriterion.maximum,
    },
    noMcpAccuracy: noMcpMean,
    ultrathinkingAccuracy: ultrathinkingMean,
    accuracyDrop,
    maximumToolCallRate,
    maximumMedianTokenRatio:
      tokenCriterion.kind === "median-token-ratio" ? tokenCriterion.maximum : null,
    maximumMedianNoCallInputOverheadTokens:
      tokenCriterion.kind === "median-no-call-input-overhead" ? tokenCriterion.maximum : null,
    status,
  };
}

function asDescriptive(result: PairedComparisonResult): DescriptiveComparison {
  const { status, ...comparison } = result;
  return { ...comparison, status: "descriptive-only", intervalStatus: status };
}

export function assertRowsMatchManifest(
  manifest: FrozenAnalysisManifest,
  scoredRows: readonly EvalRunResult[],
  easyRows: readonly EvalRunResult[],
): void {
  const forbiddenRunIds = new Set([...manifest.selectionPilotRunIds, ...manifest.tuningRunIds]);
  if (forbiddenRunIds.has(manifest.runId) || forbiddenRunIds.has(manifest.easyRunId)) {
    throw new Error("Frozen scored/easy run ids cannot overlap pilot or tuning run ids.");
  }
  const nonReasoningSlots = new Set(manifest.nonReasoningModelSlots);
  const reasoningSlots = new Set(manifest.reasoningModelSlots);
  if (
    nonReasoningSlots.size !== manifest.nonReasoningModelSlots.length ||
    reasoningSlots.size !== manifest.reasoningModelSlots.length ||
    manifest.nonReasoningModelSlots.some((slot) => reasoningSlots.has(slot))
  ) {
    throw new Error("Frozen model-slot role lists must be unique and disjoint.");
  }
  if (!isFrozenAnalysisManifestValid(manifest)) {
    throw new Error("Frozen analysis manifest SHA-256 does not match its payload.");
  }
  const validTaskIds = new Set([...manifest.scoredTaskIds, ...manifest.localMathTaskIds]);
  for (const row of scoredRows) {
    if (forbiddenRunIds.has(row.runId)) {
      throw new Error(`Pilot/tuning run ${row.runId} cannot be included in scored evidence.`);
    }
    if (row.runId !== manifest.runId || row.phase !== "scored") {
      throw new Error(`Scored report accepts only run ${manifest.runId} with phase scored.`);
    }
    const modelTaskIds = manifest.taskIdsByModelSlot[row.modelSlot];
    if (modelTaskIds === undefined) {
      throw new Error(
        `Model slot is not present in the frozen analysis manifest: ${row.modelSlot}.`,
      );
    }
    if (!validTaskIds.has(row.taskId) || !modelTaskIds.includes(row.taskId)) {
      throw new Error(`Scored task ${row.taskId} is not assigned to model slot ${row.modelSlot}.`);
    }
  }
  const easyTaskIds = new Set(manifest.easyTaskIds);
  for (const row of easyRows) {
    if (forbiddenRunIds.has(row.runId)) {
      throw new Error(`Pilot/tuning run ${row.runId} cannot be included in easy-task evidence.`);
    }
    if (row.runId !== manifest.easyRunId || row.phase !== "easy") {
      throw new Error(`Easy-task report accepts only run ${manifest.easyRunId} with phase easy.`);
    }
    if (!easyTaskIds.has(row.taskId)) {
      throw new Error(`Easy-task row uses a task outside the frozen manifest: ${row.taskId}.`);
    }
    if (!manifest.easyModelSlots.includes(row.modelSlot)) {
      throw new Error(
        `Easy-task row uses a model slot outside the frozen manifest: ${row.modelSlot}.`,
      );
    }
  }
}

interface FrozenEvaluationReportOptions {
  easyRows?: readonly EvalRunResult[];
  createdAt?: string;
}

export function buildFrozenEvaluationReport(
  manifest: FrozenAnalysisManifest,
  scoredRows: readonly EvalRunResult[],
  options: FrozenEvaluationReportOptions,
): FrozenEvaluationReport {
  assertRowsMatchManifest(manifest, scoredRows, options.easyRows ?? []);
  const easyRows = options.easyRows ?? [];

  const superiority: PairedComparisonResult[] = [];
  const nonInferiority: PairedComparisonResult[] = [];
  const baselineDescriptive: DescriptiveComparison[] = [];
  const categoryIntervals: CategoryInterval[] = [];
  const easyTaskChecks: EasyTaskCheckResult[] = [];
  const allModelSlots = [...manifest.nonReasoningModelSlots, ...manifest.reasoningModelSlots];
  const marginsBySlot = new Map(manifest.pilotMargins.map((margin) => [margin.modelSlot, margin]));
  const taskReferenceById = new Map(manifest.tasks.map((task) => [task.taskId, task]));

  for (const modelSlot of allModelSlots) {
    const expectedRepeats = manifest.expectedRepeatsByModelSlot[modelSlot];
    if (
      expectedRepeats === undefined ||
      !Number.isSafeInteger(expectedRepeats) ||
      expectedRepeats < 1
    ) {
      throw new Error(`Frozen repeat count is missing for model slot ${modelSlot}.`);
    }
    const modelTaskIds = manifest.taskIdsByModelSlot[modelSlot] ?? manifest.scoredTaskIds;
    if (modelTaskIds.length === 0) continue;
    const margin = marginsBySlot.get(modelSlot)?.margin;
    const ultrathinking = analyzePairedComparison(scoredRows, {
      modelSlot,
      candidateCondition: "ultrathinking",
      referenceCondition: "no-mcp",
      taskIds: modelTaskIds,
      expectedRepeats,
      purpose: manifest.reasoningModelSlots.includes(modelSlot) ? "non-inferiority" : "superiority",
      ...(margin !== undefined && { nonInferiorityMargin: margin }),
    });
    if (manifest.reasoningModelSlots.includes(modelSlot)) {
      nonInferiority.push(ultrathinking);
    } else {
      superiority.push(ultrathinking);
    }

    const baseline = analyzePairedComparison(scoredRows, {
      modelSlot,
      candidateCondition: "baseline",
      referenceCondition: "no-mcp",
      taskIds: modelTaskIds,
      expectedRepeats,
      purpose: "superiority",
    });
    baselineDescriptive.push(asDescriptive(baseline));

    const categories = [
      ...new Set(
        modelTaskIds
          .map((taskId) => taskReferenceById.get(taskId)?.category)
          .filter(
            (category): category is FrozenTaskReference["category"] => category !== undefined,
          ),
      ),
    ].toSorted(compareStrings);
    for (const category of categories) {
      const categoryTaskIds = modelTaskIds.filter(
        (taskId) => taskReferenceById.get(taskId)?.category === category,
      );
      if (categoryTaskIds.length === 0) continue;
      const categoryResult = analyzePairedComparison(scoredRows, {
        modelSlot,
        candidateCondition: "ultrathinking",
        referenceCondition: "no-mcp",
        taskIds: categoryTaskIds,
        expectedRepeats,
        purpose: "superiority",
      });
      categoryIntervals.push({ ...asDescriptive(categoryResult), category });
    }
  }

  for (const modelSlot of manifest.easyModelSlots) {
    if (manifest.easyTaskIds.length === 0) continue;
    const expectedRepeats = manifest.easyRepeatsByModelSlot[modelSlot];
    if (expectedRepeats === undefined || !Number.isSafeInteger(expectedRepeats)) {
      throw new Error(`Frozen easy-task repeat count is missing for model slot ${modelSlot}.`);
    }
    easyTaskChecks.push(
      computeEasyTaskCheck(easyRows, {
        modelSlot,
        taskIds: manifest.easyTaskIds,
        expectedRepeats,
        phase: "easy",
        maximumToolCallRate: manifest.policy.easyMaximumToolCallRate,
        tokenCriterion: {
          kind: "median-token-ratio",
          maximum: manifest.policy.easyMaximumMedianTokenRatio,
        },
      }),
    );
  }

  const isAnyRegression =
    nonInferiority.some((result) => result.status === "regression") ||
    easyTaskChecks.some((result) => result.status === "failed");
  const isAllCorePass =
    manifest.readyForScoredRun &&
    superiority.length === manifest.nonReasoningModelSlots.length &&
    superiority.every((result) => result.status === "superior") &&
    nonInferiority.length === manifest.reasoningModelSlots.length &&
    nonInferiority.every((result) => result.status === "non-inferior") &&
    manifest.nonReasoningModelSlots.length > 0 &&
    manifest.reasoningModelSlots.length > 0 &&
    easyTaskChecks.length === manifest.easyModelSlots.length &&
    easyTaskChecks.every((result) => result.status === "passed");
  const notes = [
    "Paired conditions are averaged within task id before confidence intervals, so repeated generations are not treated as independent tasks.",
    "Baseline comparisons and category intervals are descriptive only; they do not change the overall decision.",
    "Reasoning-slot no-MCP uses the configured low-effort reference; provider options must be retained in the frozen run manifest.",
    "Failed, ungraded, duplicate, or missing condition rows make that paired claim inconclusive; they are never silently scored as correct or incorrect.",
    "A category interval is descriptive and cannot establish a category-specific regression or improvement claim.",
  ];
  if (!manifest.readyForScoredRun) {
    notes.push(...manifest.preparationIssues.map((issue) => `Frozen corpus incomplete: ${issue}`));
  }
  return {
    version: 1,
    runId: manifest.runId,
    frozenManifestSha256: manifest.sha256,
    createdAt: options.createdAt ?? new Date().toISOString(),
    superiority,
    nonInferiority,
    baselineDescriptive,
    categoryIntervals,
    easyTaskChecks,
    overallStatus: isAnyRegression ? "regression" : isAllCorePass ? "success" : "inconclusive",
    notes,
  };
}
