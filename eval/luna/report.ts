import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { analyzePairedComparison, computeEasyTaskCheck } from "../analysis/scoring.js";
import {
  RUN_PROBE_TOOL_NAME,
  debuggingProbeSetSchema,
  runProbeInputSchema,
} from "../debugging/probes.js";
import { gradeTaskAnswer } from "../grading/graders.js";
import { parseEvaluationConfig, readEvaluationConfig, readTaskFile } from "../run/config.js";
import { jsonValueSchema, parseJsonLines, readJsonFile } from "../shared/json.js";
import { evalRunResultSchema } from "../shared/schema.js";
import { sha256 } from "../shared/utilities.js";

import type { EasyTaskCheckResult, PairedComparisonResult } from "../analysis/scoring.js";
import type { ChatGPTPlanSlot } from "../run/config.js";
import type { Condition, EvalRunResult, EvalTask, ToolDefinitionBasis } from "../shared/schema.js";

const LUNA_EASY_POLICY = {
  maximumToolCallRate: 0.2,
  maximumMedianNoCallInputOverheadTokens: 400,
} as const;

const corpusSchema = z.object({
  version: z.literal(1),
  graderSha256: z.string(),
  files: z.record(z.string(), z.string()),
});
const runManifestSchema = z.object({
  config: jsonValueSchema,
  tasksSha256: z.string(),
  taskCount: z.int().positive(),
  executionMode: z.literal("chatgpt-plan"),
  fixtureMechanicsOnly: z.literal(false),
});

export interface ConditionUsage {
  trials: number;
  trialsWithToolCalls: number;
  toolCallRate: number | null;
  toolCalls: number;
  rejectedProbeCalls: number;
  thoughtCountP50: number | null;
  thoughtCountP90: number | null;
  thoughtCountMaximum: number | null;
  isErrorResults: number | null;
  trialsWithUnknownIsErrorCount: number;
  toolDefinitionTokens: number | null;
  toolDefinitionTokensByBasis: Record<ToolDefinitionBasis, number | null>;
  toolDefinitionRequestsByBasis: Record<ToolDefinitionBasis, number>;
  requestsWithUnknownToolDefinitionBasis: number;
  requestsWithToolDefinitions: number;
  requestsWithUnknownToolDefinitions: number;
  requestsLogged: number;
  inputTokens: number;
  requestsWithInputTokens: number;
  outputTokens: number;
  requestsWithOutputTokens: number;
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

function percentileNearestRank(values: readonly number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const ordered = values.toSorted((left, right) => left - right);
  return ordered[Math.ceil(percentile * ordered.length) - 1] ?? null;
}

function totalWhenKnown(values: readonly (number | null)[]): number | null {
  return values.some((value) => value === null)
    ? null
    : values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

const TOOL_DEFINITION_BASES = [
  "provider-request",
  "mcp-catalog",
  "runner-input",
  "unavailable",
] as const satisfies readonly ToolDefinitionBasis[];

function toolDefinitionUsage(steps: readonly EvalRunResult["steps"][number][]): {
  toolDefinitionTokens: number | null;
  toolDefinitionTokensByBasis: Record<ToolDefinitionBasis, number | null>;
  toolDefinitionRequestsByBasis: Record<ToolDefinitionBasis, number>;
  requestsWithUnknownToolDefinitionBasis: number;
} {
  const toolDefinitionRequestsByBasis: Record<ToolDefinitionBasis, number> = {
    "provider-request": 0,
    "mcp-catalog": 0,
    "runner-input": 0,
    unavailable: 0,
  };
  const toolDefinitionTokensByBasis: Record<ToolDefinitionBasis, number | null> = {
    "provider-request": 0,
    "mcp-catalog": 0,
    "runner-input": 0,
    unavailable: 0,
  };
  for (const basis of TOOL_DEFINITION_BASES) {
    const basisSteps = steps.filter((step) => step.toolDefinitionBasis === basis);
    toolDefinitionRequestsByBasis[basis] = basisSteps.length;
    toolDefinitionTokensByBasis[basis] =
      basisSteps.length === 0
        ? 0
        : totalWhenKnown(basisSteps.map((step) => step.toolDefinitionTokens));
  }
  const hasSingleKnownBasis =
    new Set(steps.map((step) => step.toolDefinitionBasis).filter((basis) => basis !== null)).size <=
    1;
  return {
    toolDefinitionTokens:
      hasSingleKnownBasis && steps.every((step) => step.toolDefinitionBasis !== null)
        ? totalWhenKnown(steps.map((step) => step.toolDefinitionTokens))
        : null,
    toolDefinitionTokensByBasis,
    toolDefinitionRequestsByBasis,
    requestsWithUnknownToolDefinitionBasis: steps.filter(
      (step) => step.toolDefinitionBasis === null,
    ).length,
  };
}

export function sameRunRelativeCwd(
  reportDirectory: string,
  configuredCwd: string | undefined,
  configuredTaskFile: string,
  recordedTaskFile: string,
  recordedCwd: string | undefined,
): boolean {
  if (
    configuredCwd !== undefined &&
    recordedCwd !== undefined &&
    path.isAbsolute(configuredCwd) &&
    path.isAbsolute(recordedCwd)
  ) {
    return path.resolve(configuredCwd) === path.resolve(recordedCwd);
  }
  const reportRoot = path.resolve(reportDirectory);
  const configuredTaskDirectory = path.dirname(path.resolve(reportRoot, configuredTaskFile));
  const recordedTaskDirectory = path.dirname(path.resolve(recordedTaskFile));
  const recordedConfigRoot = path.resolve(
    recordedTaskDirectory,
    path.relative(configuredTaskDirectory, reportRoot),
  );
  const configuredRelative = path.relative(
    reportRoot,
    path.resolve(reportRoot, configuredCwd ?? "."),
  );
  const recordedRelative = path.relative(
    recordedConfigRoot,
    path.resolve(recordedConfigRoot, recordedCwd ?? "."),
  );
  return configuredRelative === recordedRelative;
}

function usageForCondition(
  rows: readonly EvalRunResult[],
  condition: Condition,
  rejectedProbeCalls = 0,
): ConditionUsage {
  const conditionRows = rows.filter((row) => row.condition === condition);
  const steps = conditionRows.flatMap((row) => row.steps);
  const toolDefinitionTotals = toolDefinitionUsage(steps);
  const toolTrials = conditionRows.filter((row) => row.toolCallCount > 0).length;
  const thoughtCounts = conditionRows.map((row) => row.thoughtCount);
  return {
    trials: conditionRows.length,
    trialsWithToolCalls: toolTrials,
    toolCallRate: conditionRows.length === 0 ? null : toolTrials / conditionRows.length,
    toolCalls: conditionRows.reduce((sum, row) => sum + row.toolCallCount, 0),
    rejectedProbeCalls,
    thoughtCountP50: median(thoughtCounts),
    thoughtCountP90: percentileNearestRank(thoughtCounts, 0.9),
    thoughtCountMaximum: thoughtCounts.length === 0 ? null : Math.max(...thoughtCounts),
    isErrorResults: totalWhenKnown(conditionRows.map((row) => row.isErrorCount)),
    trialsWithUnknownIsErrorCount: conditionRows.filter((row) => row.isErrorCount === null).length,
    toolDefinitionTokens: toolDefinitionTotals.toolDefinitionTokens,
    toolDefinitionTokensByBasis: toolDefinitionTotals.toolDefinitionTokensByBasis,
    toolDefinitionRequestsByBasis: toolDefinitionTotals.toolDefinitionRequestsByBasis,
    requestsWithUnknownToolDefinitionBasis:
      toolDefinitionTotals.requestsWithUnknownToolDefinitionBasis,
    requestsWithToolDefinitions: steps.filter(
      (step) => step.toolDefinitionTokens !== null && step.toolDefinitionTokens > 0,
    ).length,
    requestsWithUnknownToolDefinitions: steps.filter((step) => step.toolDefinitionTokens === null)
      .length,
    requestsLogged: steps.length,
    inputTokens: steps.reduce((sum, step) => sum + (step.usage.inputTokens ?? 0), 0),
    requestsWithInputTokens: steps.filter((step) => step.usage.inputTokens !== null).length,
    outputTokens: steps.reduce((sum, step) => sum + (step.usage.outputTokens ?? 0), 0),
    requestsWithOutputTokens: steps.filter((step) => step.usage.outputTokens !== null).length,
  };
}

type RejectedProbeCallsByCondition = Partial<Record<Condition, number>>;

function usageByCondition(
  rows: readonly EvalRunResult[],
  rejectedProbeCallsByCondition: RejectedProbeCallsByCondition = {},
): Record<Condition, ConditionUsage> {
  return {
    "no-mcp": usageForCondition(rows, "no-mcp", rejectedProbeCallsByCondition["no-mcp"] ?? 0),
    baseline: usageForCondition(rows, "baseline", rejectedProbeCallsByCondition["baseline"] ?? 0),
    ultrathinking: usageForCondition(
      rows,
      "ultrathinking",
      rejectedProbeCallsByCondition["ultrathinking"] ?? 0,
    ),
    "ultrathinking-revision": usageForCondition(
      rows,
      "ultrathinking-revision",
      rejectedProbeCallsByCondition["ultrathinking-revision"] ?? 0,
    ),
    "ultrathinking-second-pass": usageForCondition(
      rows,
      "ultrathinking-second-pass",
      rejectedProbeCallsByCondition["ultrathinking-second-pass"] ?? 0,
    ),
  };
}

export interface EasyTokenOverhead {
  noCallOverheadTokens: number | null;
  medianNoCallInputOverheadTokens: number | null;
  callingTrialExtraTokens: number | null;
  cacheAdjustedTokenCost: number | null;
  noCallTrials: number;
  callingTrials: number;
  completePairs: number;
  incompletePairs: number;
  status: "complete" | "inconclusive";
}

type HardCondition = "no-mcp" | "baseline" | "ultrathinking";

export interface HardConditionOutcomeCounts {
  expectedTrials: number;
  observedTrials: number;
  completed: number;
  correct: number;
  incorrect: number;
  ungraded: number;
  failed: number;
  budgetExhausted: number;
  stepLimited: number;
  noAnswer: number;
  missing: number;
  duplicate: number;
}

export interface LunaHardComparisonReport {
  ultrathinkingVsNoMcp: PairedComparisonResult;
  ultrathinkingVsBaseline: PairedComparisonResult;
  outcomesByCondition: Record<HardCondition, HardConditionOutcomeCounts>;
}

function compareHardCondition(
  rows: readonly EvalRunResult[],
  options: {
    taskIds: readonly string[];
    modelSlot: string;
    expectedRepeats: number;
    referenceCondition: "no-mcp" | "baseline";
    superiorityRequiresTwoSidedInterval?: boolean;
  },
): PairedComparisonResult {
  const result = analyzePairedComparison(rows, {
    modelSlot: options.modelSlot,
    candidateCondition: "ultrathinking",
    referenceCondition: options.referenceCondition,
    taskIds: options.taskIds,
    expectedRepeats: options.expectedRepeats,
    purpose: "superiority",
  });
  if (result.standardError === 0) {
    return {
      ...result,
      lower95: null,
      upper95: null,
      oneSidedLower95: null,
      oneSidedUpper95: null,
      status: "inconclusive",
    };
  }
  if (options.superiorityRequiresTwoSidedInterval !== true) return result;

  const complete =
    result.pairedTasks === result.expectedTasks &&
    result.missingRuns === 0 &&
    result.failedRuns === 0 &&
    result.ungradedRuns === 0 &&
    result.duplicateRuns === 0;
  return {
    ...result,
    status: complete && result.lower95 !== null && result.lower95 > 0 ? "superior" : "inconclusive",
  };
}

function outcomeCounts(
  rows: readonly EvalRunResult[],
  options: {
    taskIds: readonly string[];
    modelSlot: string;
    condition: HardCondition;
    expectedRepeats: number;
  },
): HardConditionOutcomeCounts {
  const expectedTaskIds = new Set(options.taskIds);
  const conditionRows = rows.filter(
    (row) =>
      row.phase === "scored" &&
      row.modelSlot === options.modelSlot &&
      row.condition === options.condition &&
      expectedTaskIds.has(row.taskId),
  );
  const rowsByTrial = new Map<string, EvalRunResult[]>();
  for (const row of conditionRows) {
    const key = `${row.taskId}\0${String(row.repeat)}`;
    const trialRows = rowsByTrial.get(key) ?? [];
    trialRows.push(row);
    rowsByTrial.set(key, trialRows);
  }

  const counts: HardConditionOutcomeCounts = {
    expectedTrials: options.taskIds.length * options.expectedRepeats,
    observedTrials: conditionRows.length,
    completed: 0,
    correct: 0,
    incorrect: 0,
    ungraded: 0,
    failed: 0,
    budgetExhausted: 0,
    stepLimited: 0,
    noAnswer: 0,
    missing: 0,
    duplicate: 0,
  };

  for (const taskId of options.taskIds) {
    for (let repeat = 1; repeat <= options.expectedRepeats; repeat += 1) {
      const trialRows = rowsByTrial.get(`${taskId}\0${String(repeat)}`) ?? [];
      if (trialRows.length === 0) {
        counts.missing += 1;
        continue;
      }
      if (trialRows.length > 1) {
        counts.duplicate += trialRows.length - 1;
        continue;
      }
      const row = trialRows[0];
      if (row === undefined) continue;
      switch (row.status) {
        case "completed":
          counts.completed += 1;
          if (row.correct === true) counts.correct += 1;
          else if (row.correct === false) counts.incorrect += 1;
          else counts.ungraded += 1;
          break;
        case "failed":
          counts.failed += 1;
          break;
        case "budget-exhausted":
          counts.budgetExhausted += 1;
          break;
        case "step-limit":
          counts.stepLimited += 1;
          break;
        case "no-answer":
          counts.noAnswer += 1;
          break;
      }
    }
  }

  counts.duplicate += conditionRows.filter(
    (row) => row.repeat < 1 || row.repeat > options.expectedRepeats,
  ).length;
  return counts;
}

export function buildLunaHardComparisonReport(options: {
  rows: readonly EvalRunResult[];
  taskIds: readonly string[];
  modelSlot: string;
  expectedRepeats: number;
}): LunaHardComparisonReport {
  return {
    ultrathinkingVsNoMcp: compareHardCondition(options.rows, {
      taskIds: options.taskIds,
      modelSlot: options.modelSlot,
      expectedRepeats: options.expectedRepeats,
      referenceCondition: "no-mcp",
    }),
    ultrathinkingVsBaseline: compareHardCondition(options.rows, {
      taskIds: options.taskIds,
      modelSlot: options.modelSlot,
      expectedRepeats: options.expectedRepeats,
      referenceCondition: "baseline",
      superiorityRequiresTwoSidedInterval: true,
    }),
    outcomesByCondition: {
      "no-mcp": outcomeCounts(options.rows, { ...options, condition: "no-mcp" }),
      baseline: outcomeCounts(options.rows, { ...options, condition: "baseline" }),
      ultrathinking: outcomeCounts(options.rows, { ...options, condition: "ultrathinking" }),
    },
  };
}

interface RowTokenUsage {
  inputTokens: number;
  totalTokens: number;
  cacheAdjustedTokens: number;
}

function rowTokenUsage(row: EvalRunResult): RowTokenUsage | null {
  if (row.steps.length === 0) return null;
  const usage: RowTokenUsage = { inputTokens: 0, totalTokens: 0, cacheAdjustedTokens: 0 };
  for (const step of row.steps) {
    const inputTokens = step.usage.inputTokens;
    const stepTotal =
      step.usage.totalTokens ??
      (inputTokens !== null && step.usage.outputTokens !== null
        ? inputTokens + step.usage.outputTokens
        : null);
    if (inputTokens === null || stepTotal === null) return null;
    usage.inputTokens += inputTokens;
    usage.totalTokens += stepTotal;
    usage.cacheAdjustedTokens += Math.max(0, stepTotal - (step.usage.cachedInputTokens ?? 0));
  }
  return usage;
}

export function assertAllowedNoMcpCalls(row: EvalRunResult, task: EvalTask): number {
  if (row.condition !== "no-mcp") return 0;
  const calls = row.steps.flatMap((step) => step.toolCalls);
  if (row.toolCallCount !== calls.length) {
    throw new Error("No-MCP result call count does not match its recorded tool calls.");
  }
  if (calls.length === 0) return 0;

  const probeSet =
    task.graderId === "debugging-diagnosis-v1" && task.graderData !== undefined
      ? debuggingProbeSetSchema.safeParse(task.graderData)
      : undefined;
  if (probeSet?.success !== true) {
    throw new Error(
      "The no-MCP Condition permits only task-owned run_probe host calls for debugging tasks.",
    );
  }
  const probeIds = new Set(probeSet.data.probes.map(({ id }) => id));
  let rejectedProbeCalls = 0;
  for (const call of calls) {
    if (call.name !== RUN_PROBE_TOOL_NAME) {
      throw new Error(
        "The no-MCP Condition permits only task-owned run_probe host calls for debugging tasks.",
      );
    }
    const input = runProbeInputSchema.safeParse(call.input);
    if (!input.success || !probeIds.has(input.data.probeId)) rejectedProbeCalls += 1;
  }
  return rejectedProbeCalls;
}

function average(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function easyTokenOverhead(options: {
  rows: readonly EvalRunResult[];
  taskIds: readonly string[];
  modelSlot: string;
  expectedRepeats: number;
}): EasyTokenOverhead {
  if (options.taskIds.length === 0) throw new Error("Easy-token report requires frozen task ids.");
  if (!Number.isSafeInteger(options.expectedRepeats) || options.expectedRepeats < 1) {
    throw new Error("Easy-token report expectedRepeats must be a positive integer.");
  }

  const expectedTasks = new Set(options.taskIds);
  const byTaskRepeat = new Map<
    string,
    Partial<Record<"no-mcp" | "ultrathinking", EvalRunResult[]>>
  >();
  for (const row of options.rows) {
    if (
      row.phase !== "easy" ||
      row.modelSlot !== options.modelSlot ||
      !expectedTasks.has(row.taskId) ||
      (row.condition !== "no-mcp" && row.condition !== "ultrathinking")
    ) {
      continue;
    }
    const key = `${row.taskId}\0${String(row.repeat)}`;
    const pair = byTaskRepeat.get(key) ?? {};
    const conditionRows = pair[row.condition] ?? [];
    conditionRows.push(row);
    pair[row.condition] = conditionRows;
    byTaskRepeat.set(key, pair);
  }

  const noCallOverheads: number[] = [];
  const callingTrialExtras: number[] = [];
  const cacheAdjustedCosts: number[] = [];
  let completePairs = 0;
  let incompletePairs = 0;
  let noCallTrials = 0;
  let callingTrials = 0;

  for (const taskId of options.taskIds) {
    for (let repeat = 1; repeat <= options.expectedRepeats; repeat += 1) {
      const pair = byTaskRepeat.get(`${taskId}\0${String(repeat)}`);
      const noMcpRows = pair?.["no-mcp"] ?? [];
      const ultraRows = pair?.ultrathinking ?? [];
      if (noMcpRows.length !== 1 || ultraRows.length !== 1) {
        incompletePairs += 1;
        continue;
      }
      const noMcp = noMcpRows[0];
      const ultra = ultraRows[0];
      if (noMcp === undefined || ultra === undefined) {
        incompletePairs += 1;
        continue;
      }
      const noMcpUsage = rowTokenUsage(noMcp);
      const ultraUsage = rowTokenUsage(ultra);
      if (noMcpUsage === null || ultraUsage === null) {
        incompletePairs += 1;
        continue;
      }

      completePairs += 1;
      if (ultra.toolCallCount === 0) {
        noCallTrials += 1;
        noCallOverheads.push(ultraUsage.inputTokens - noMcpUsage.inputTokens);
      } else {
        callingTrials += 1;
        callingTrialExtras.push(ultraUsage.totalTokens - noMcpUsage.totalTokens);
      }
      cacheAdjustedCosts.push(ultraUsage.cacheAdjustedTokens - noMcpUsage.cacheAdjustedTokens);
    }
  }

  const expectedPairs = options.taskIds.length * options.expectedRepeats;
  return {
    noCallOverheadTokens: average(noCallOverheads),
    medianNoCallInputOverheadTokens: median(noCallOverheads),
    callingTrialExtraTokens: average(callingTrialExtras),
    cacheAdjustedTokenCost: average(cacheAdjustedCosts),
    noCallTrials,
    callingTrials,
    completePairs,
    incompletePairs,
    status: completePairs === expectedPairs && incompletePairs === 0 ? "complete" : "inconclusive",
  };
}

export function buildLunaUsageReport(options: {
  hardRows: readonly EvalRunResult[];
  easyRows: readonly EvalRunResult[];
  hardRejectedProbeCallsByCondition?: RejectedProbeCallsByCondition;
  easyRejectedProbeCallsByCondition?: RejectedProbeCallsByCondition;
  easyTaskIds: readonly string[];
  modelSlot: string;
  expectedRepeats: number;
}): {
  hardUsageByCondition: Record<Condition, ConditionUsage>;
  easyUsageByCondition: Record<Condition, ConditionUsage>;
  easy: EasyTaskCheckResult;
  easyTokenOverhead: EasyTokenOverhead;
} {
  const tokenOverhead = easyTokenOverhead({
    rows: options.easyRows,
    taskIds: options.easyTaskIds,
    modelSlot: options.modelSlot,
    expectedRepeats: options.expectedRepeats,
  });
  const easy = computeEasyTaskCheck(options.easyRows, {
    modelSlot: options.modelSlot,
    taskIds: options.easyTaskIds,
    expectedRepeats: options.expectedRepeats,
    phase: "easy",
    maximumToolCallRate: LUNA_EASY_POLICY.maximumToolCallRate,
    tokenCriterion: {
      kind: "median-no-call-input-overhead",
      maximum: LUNA_EASY_POLICY.maximumMedianNoCallInputOverheadTokens,
    },
  });
  return {
    hardUsageByCondition: usageByCondition(
      options.hardRows,
      options.hardRejectedProbeCallsByCondition,
    ),
    easyUsageByCondition: usageByCondition(
      options.easyRows,
      options.easyRejectedProbeCallsByCondition,
    ),
    easy: tokenOverhead.status === "complete" ? easy : { ...easy, status: "inconclusive" },
    easyTokenOverhead: tokenOverhead,
  };
}

async function loadRun(
  directory: string,
  cohort: "hard" | "easy",
  files: Record<string, string>,
): Promise<{
  tasks: EvalTask[];
  rows: EvalRunResult[];
  model: ChatGPTPlanSlot;
  phase: EvalRunResult["phase"];
  rejectedProbeCallsByCondition: RejectedProbeCallsByCondition;
}> {
  const configName = `${cohort}.run.json`;
  const configPath = path.join(directory, configName);
  if (sha256(await readFile(configPath)) !== files[configName]) {
    throw new Error(`Changed Luna corpus config: ${configName}`);
  }
  const config = await readEvaluationConfig(configPath);
  const { tasks, contents } = await readTaskFile(path.join(directory, config.taskFile));
  const tasksHash = sha256(contents);
  const resultPath = path.join(directory, config.resultsPath);
  const manifest = await readJsonFile(
    `${resultPath}.manifest.json`,
    runManifestSchema,
    "Luna run manifest",
  );
  if (
    tasksHash !== files[config.taskFile] ||
    tasksHash !== manifest.tasksSha256 ||
    tasks.length !== manifest.taskCount
  ) {
    throw new Error(`Luna task hash or count differs from the corpus or run manifest: ${cohort}`);
  }
  const model = config.models[0];
  const actual = parseEvaluationConfig(manifest.config);
  if (
    model?.provider !== "openai-chatgpt-plan" ||
    config.models.length !== 1 ||
    JSON.stringify(config.models) !== JSON.stringify(actual.models) ||
    JSON.stringify(config.conditions) !== JSON.stringify(actual.conditions) ||
    config.maxSteps !== actual.maxSteps ||
    config.reserveFinalAnswer !== actual.reserveFinalAnswer ||
    config.systemPrompt !== actual.systemPrompt ||
    config.ultrathinkingServer.command !== actual.ultrathinkingServer.command ||
    JSON.stringify(config.ultrathinkingServer.args) !==
      JSON.stringify(actual.ultrathinkingServer.args) ||
    !sameRunRelativeCwd(
      directory,
      config.ultrathinkingServer.cwd,
      config.taskFile,
      actual.taskFile,
      actual.ultrathinkingServer.cwd,
    )
  ) {
    throw new Error(`Luna run settings differ from ${configName}.`);
  }
  const rows = parseJsonLines(
    await readFile(resultPath, "utf8"),
    evalRunResultSchema,
    "Luna result",
  );
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const rejectedProbeCallsByCondition: RejectedProbeCallsByCondition = {};
  for (const row of rows) {
    const task = byId.get(row.taskId);
    if (
      task === undefined ||
      task.prompt !== row.prompt ||
      task.expectedAnswer !== row.expectedAnswer ||
      task.category !== row.category ||
      config.systemPrompt !== row.systemPrompt ||
      config.runId !== row.runId ||
      config.phase !== row.phase ||
      !config.conditions.includes(row.condition) ||
      model.id !== row.modelSlot ||
      model.model !== row.model ||
      model.provider !== row.provider
    ) {
      throw new Error(
        `Luna result does not match the ${cohort} run: ${row.taskId}/${row.condition}/${String(row.repeat)}`,
      );
    }
    const rejectedProbeCalls = assertAllowedNoMcpCalls(row, task);
    if (rejectedProbeCalls > 0) {
      rejectedProbeCallsByCondition[row.condition] =
        (rejectedProbeCallsByCondition[row.condition] ?? 0) + rejectedProbeCalls;
    }
    row.correct =
      row.status === "completed" && row.answer !== null
        ? (await gradeTaskAnswer(task, row.answer)).correct
        : null;
  }
  return { tasks, rows, model, phase: config.phase, rejectedProbeCallsByCondition };
}

async function main(directory: string): Promise<void> {
  const corpusPath = path.join(directory, "corpus.json");
  const corpus = await readJsonFile(corpusPath, corpusSchema, "Luna corpus manifest");
  const grader = await readFile(path.join(import.meta.dirname, "../grading/graders.ts"));
  if (sha256(grader) !== corpus.graderSha256) {
    throw new Error("The Luna grader changed since the corpus was prepared.");
  }
  const [hard, easy] = await Promise.all([
    loadRun(directory, "hard", corpus.files),
    loadRun(directory, "easy", corpus.files),
  ]);
  const usageReport = buildLunaUsageReport({
    hardRows: hard.rows,
    easyRows: easy.rows,
    hardRejectedProbeCallsByCondition: hard.rejectedProbeCallsByCondition,
    easyRejectedProbeCallsByCondition: easy.rejectedProbeCallsByCondition,
    easyTaskIds: easy.tasks.map((task) => task.id),
    modelSlot: easy.model.id,
    expectedRepeats: easy.model.repeats,
  });
  const hardComparison = buildLunaHardComparisonReport({
    rows: hard.rows,
    taskIds: hard.tasks.map((task) => task.id),
    modelSlot: hard.model.id,
    expectedRepeats: hard.model.repeats,
  });
  const compareCategory = (taskIds: string[]): PairedComparisonResult =>
    compareHardCondition(hard.rows, {
      modelSlot: hard.model.id,
      referenceCondition: "no-mcp",
      taskIds,
      expectedRepeats: hard.model.repeats,
    });
  const categories = new Set(hard.tasks.map((task) => task.category));
  const report = {
    version: 1,
    corpusSha256: sha256(await readFile(corpusPath)),
    hard: hardComparison.ultrathinkingVsNoMcp,
    hardVsBaseline: hardComparison.ultrathinkingVsBaseline,
    hardOutcomesByCondition: hardComparison.outcomesByCondition,
    byCategory: Object.fromEntries(
      Array.from(categories, (category) => [
        category,
        compareCategory(
          hard.tasks.filter((task) => task.category === category).map((task) => task.id),
        ),
      ]),
    ),
    easy: usageReport.easy,
    hardUsageByCondition: usageReport.hardUsageByCondition,
    easyUsageByCondition: usageReport.easyUsageByCondition,
    easyTokenOverhead: usageReport.easyTokenOverhead,
  };
  const reportPath = path.join(directory, "comparison.json");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Wrote ${reportPath}\n`);
}

if (import.meta.main) {
  if (process.argv.length > 3)
    throw new Error("Usage: node --import tsx eval/luna/report.ts [output-directory]");
  await main(
    path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "../../tmp/luna-planning-v2")),
  );
}
