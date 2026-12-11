import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { assessEvidenceSupportAnswer } from "../grading/graders.js";
import { readTaskFile } from "../run/config.js";
import { parseJsonLines } from "../shared/json.js";
import { evalRunResultSchema } from "../shared/schema.js";

import type { Condition, EvalRunResult, EvalTask } from "../shared/schema.js";

export type EvidenceCondition = Condition | "ultrathinking-prompted";

export interface EvidenceConditionReport {
  trials: number;
  completedTrials: number;
  uncompletedTrials: number;
  ungradedTrials: number;
  answerTrials: number;
  answerOnlyCorrect: number;
  answerOnlyAccuracy: number | null;
  supportTruePositives: number;
  supportFalsePositives: number;
  supportFalseNegatives: number;
  supportPrecision: number | null;
  supportRecall: number | null;
  trialsWithInvestigationCalls: number;
  investigationCalls: number;
  investigationCallRate: number | null;
  completeTokenTrials: number;
  incompleteTokenTrials: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface EvidenceReport {
  taskCount: number;
  resultRows: number;
  byModelSlot: Record<
    string,
    { conditions: Partial<Record<EvidenceCondition, EvidenceConditionReport>> }
  >;
}

interface CompleteTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

function conditionForRow(row: EvalRunResult): EvidenceCondition {
  return row.phase === "hint" && row.condition === "ultrathinking"
    ? "ultrathinking-prompted"
    : row.condition;
}

function completeTokenUsage(row: EvalRunResult): CompleteTokenUsage | null {
  if (row.steps.length === 0) return null;
  const totals: CompleteTokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  for (const step of row.steps) {
    const { inputTokens, outputTokens, totalTokens } = step.usage;
    if (inputTokens === null || outputTokens === null) return null;
    totals.inputTokens += inputTokens;
    totals.outputTokens += outputTokens;
    totals.totalTokens += totalTokens ?? inputTokens + outputTokens;
  }
  return totals;
}

function emptyConditionReport(): EvidenceConditionReport {
  return {
    trials: 0,
    completedTrials: 0,
    uncompletedTrials: 0,
    ungradedTrials: 0,
    answerTrials: 0,
    answerOnlyCorrect: 0,
    answerOnlyAccuracy: null,
    supportTruePositives: 0,
    supportFalsePositives: 0,
    supportFalseNegatives: 0,
    supportPrecision: null,
    supportRecall: null,
    trialsWithInvestigationCalls: 0,
    investigationCalls: 0,
    investigationCallRate: null,
    completeTokenTrials: 0,
    incompleteTokenTrials: 0,
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
  };
}

function finishConditionReport(report: EvidenceConditionReport): EvidenceConditionReport {
  report.answerOnlyAccuracy =
    report.answerTrials === 0 ? null : report.answerOnlyCorrect / report.answerTrials;
  const cited = report.supportTruePositives + report.supportFalsePositives;
  const gold = report.supportTruePositives + report.supportFalseNegatives;
  report.supportPrecision = cited === 0 ? null : report.supportTruePositives / cited;
  report.supportRecall = gold === 0 ? null : report.supportTruePositives / gold;
  report.investigationCallRate =
    report.trials === 0 ? null : report.trialsWithInvestigationCalls / report.trials;
  return report;
}

export function buildEvidenceReport(input: {
  tasks: readonly EvalTask[];
  rows: readonly EvalRunResult[];
}): EvidenceReport {
  const taskById = new Map<string, EvalTask>();
  for (const task of input.tasks) {
    if (taskById.has(task.id)) throw new Error(`Duplicate evidence task ID: ${task.id}`);
    if (task.category !== "evidence" || task.graderId !== "evidence-support-v1") {
      throw new Error(`Task ${task.id} is not an evidence-support-v1 task.`);
    }
    taskById.set(task.id, task);
  }

  const resultKeys = new Set<string>();
  const reports: EvidenceReport["byModelSlot"] = {};
  for (const row of input.rows) {
    const rowKey = JSON.stringify([
      row.runId,
      row.modelSlot,
      row.taskId,
      row.condition,
      row.repeat,
    ]);
    if (resultKeys.has(rowKey)) throw new Error(`Duplicate evidence result row: ${rowKey}`);
    resultKeys.add(rowKey);
    const task = taskById.get(row.taskId);
    if (task === undefined)
      throw new Error(`Evidence result references unknown task ${row.taskId}.`);
    if (
      row.category !== task.category ||
      row.prompt !== task.prompt ||
      row.expectedAnswer !== task.expectedAnswer
    ) {
      throw new Error(`Evidence result does not match task ${row.taskId}.`);
    }

    const modelReport = (reports[row.modelSlot] ??= { conditions: {} });
    const condition = conditionForRow(row);
    const report = (modelReport.conditions[condition] ??= emptyConditionReport());
    report.trials += 1;

    const calls = row.steps
      .flatMap((step) => step.toolCalls)
      .filter((call) => call.name === "investigation");
    report.investigationCalls += calls.length;
    if (calls.length > 0) report.trialsWithInvestigationCalls += 1;

    const tokenUsage = completeTokenUsage(row);
    if (tokenUsage === null) {
      report.incompleteTokenTrials += 1;
    } else {
      report.completeTokenTrials += 1;
      report.inputTokens = (report.inputTokens ?? 0) + tokenUsage.inputTokens;
      report.outputTokens = (report.outputTokens ?? 0) + tokenUsage.outputTokens;
      report.totalTokens = (report.totalTokens ?? 0) + tokenUsage.totalTokens;
    }

    if (row.status !== "completed" || row.answer === null) {
      report.uncompletedTrials += 1;
      continue;
    }
    report.completedTrials += 1;
    const assessment = assessEvidenceSupportAnswer(task, row.answer);
    if (assessment.status === "ungraded" || assessment.answerCorrect === null) {
      report.ungradedTrials += 1;
      continue;
    }
    if (row.correct !== assessment.correct) {
      throw new Error(`Evidence grader mismatch for task ${task.id}, row ${rowKey}.`);
    }
    report.answerTrials += 1;
    if (assessment.answerCorrect) report.answerOnlyCorrect += 1;
    report.supportTruePositives += assessment.truePositives;
    report.supportFalsePositives += assessment.falsePositives;
    report.supportFalseNegatives += assessment.falseNegatives;
  }

  for (const modelReport of Object.values(reports)) {
    for (const conditionReport of Object.values(modelReport.conditions)) {
      finishConditionReport(conditionReport);
    }
  }
  return { taskCount: input.tasks.length, resultRows: input.rows.length, byModelSlot: reports };
}

function reportArguments(args: readonly string[]): {
  taskFile: string;
  resultFiles: string[];
  outputFile: string;
} {
  let taskFile: string | undefined;
  let outputFile: string | undefined;
  const resultFiles: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const option = args[index];
    const value = args[index + 1];
    if (option === "--tasks" && value !== undefined) {
      taskFile = value;
      index += 1;
    } else if (option === "--results" && value !== undefined) {
      resultFiles.push(value);
      index += 1;
    } else if (option === "--output" && value !== undefined) {
      outputFile = value;
      index += 1;
    } else {
      throw new Error(`Unexpected report argument: ${String(option)}.`);
    }
  }
  if (taskFile === undefined || resultFiles.length === 0) {
    throw new Error(
      "Usage: node --import tsx eval/evidence/report.ts --tasks tasks.jsonl --results run.results.jsonl [--results prompted.results.jsonl] [--output comparison.json]",
    );
  }
  return {
    taskFile,
    resultFiles,
    outputFile: outputFile ?? path.join(path.dirname(taskFile), "comparison.json"),
  };
}

async function main(args: readonly string[]): Promise<void> {
  const options = reportArguments(args);
  const { tasks } = await readTaskFile(options.taskFile);
  const rows = [];
  for (const resultFile of options.resultFiles) {
    const contents = await readFile(resultFile, "utf8");
    rows.push(...parseJsonLines(contents, evalRunResultSchema, resultFile));
  }
  const report = buildEvidenceReport({ tasks, rows });
  await mkdir(path.dirname(options.outputFile), { recursive: true });
  await writeFile(options.outputFile, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(
    `Wrote evidence metrics for ${String(rows.length)} result rows to ${options.outputFile}.\n`,
  );
}

if (import.meta.main) await main(process.argv.slice(2));
