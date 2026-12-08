import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { analyzePairedComparison, computeEasyTaskCheck } from "../analysis/scoring.js";
import { gradeTaskAnswer } from "../grading/graders.js";
import { parseEvaluationConfig, readEvaluationConfig, readTaskFile } from "../run/config.js";
import { jsonValueSchema, parseJsonLines, readJsonFile } from "../shared/json.js";
import { evalRunResultSchema } from "../shared/schema.js";
import { sha256 } from "../shared/utilities.js";

import type { PairedComparisonResult } from "../analysis/scoring.js";
import type { ChatGPTPlanSlot } from "../run/config.js";
import type { EvalRunResult, EvalTask } from "../shared/schema.js";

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

interface ConditionUsage {
  trials: number;
  trialsWithToolCalls: number;
  toolCallRate: number | null;
  toolCalls: number;
  requestsLogged: number;
  inputTokens: number;
  requestsWithInputTokens: number;
  outputTokens: number;
  requestsWithOutputTokens: number;
}

function usageByCondition(rows: readonly EvalRunResult[]): Record<string, ConditionUsage> {
  return Object.fromEntries(
    (["no-mcp", "ultrathinking"] as const).map((condition) => {
      const conditionRows = rows.filter((row) => row.condition === condition);
      const steps = conditionRows.flatMap((row) => row.steps);
      const toolTrials = conditionRows.filter((row) => row.toolCallCount > 0).length;
      return [
        condition,
        {
          trials: conditionRows.length,
          trialsWithToolCalls: toolTrials,
          toolCallRate: conditionRows.length === 0 ? null : toolTrials / conditionRows.length,
          toolCalls: conditionRows.reduce((sum, row) => sum + row.toolCallCount, 0),
          requestsLogged: steps.length,
          inputTokens: steps.reduce((sum, step) => sum + (step.usage.inputTokens ?? 0), 0),
          requestsWithInputTokens: steps.filter((step) => step.usage.inputTokens !== null).length,
          outputTokens: steps.reduce((sum, step) => sum + (step.usage.outputTokens ?? 0), 0),
          requestsWithOutputTokens: steps.filter((step) => step.usage.outputTokens !== null).length,
        },
      ];
    }),
  );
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
    path.resolve(directory, config.ultrathinkingServer.cwd ?? ".") !==
      actual.ultrathinkingServer.cwd
  ) {
    throw new Error(`Luna run settings differ from ${configName}.`);
  }
  const rows = parseJsonLines(
    await readFile(resultPath, "utf8"),
    evalRunResultSchema,
    "Luna result",
  );
  const byId = new Map(tasks.map((task) => [task.id, task]));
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
      model.provider !== row.provider ||
      (row.condition === "no-mcp" && row.toolCallCount !== 0)
    ) {
      throw new Error(
        `Luna result does not match the ${cohort} run: ${row.taskId}/${row.condition}/${String(row.repeat)}`,
      );
    }
    row.correct =
      row.status === "completed" && row.answer !== null
        ? (await gradeTaskAnswer(task, row.answer)).correct
        : null;
  }
  return { tasks, rows, model, phase: config.phase };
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
  const compare = (taskIds: string[]): PairedComparisonResult => {
    const result = analyzePairedComparison(hard.rows, {
      modelSlot: hard.model.id,
      candidateCondition: "ultrathinking",
      referenceCondition: "no-mcp",
      taskIds,
      expectedRepeats: hard.model.repeats,
      purpose: "superiority",
    });
    if (result.standardError !== 0) return result;
    return {
      ...result,
      lower95: null,
      upper95: null,
      oneSidedLower95: null,
      oneSidedUpper95: null,
      status: "inconclusive",
    };
  };
  const categories = new Set(hard.tasks.map((task) => task.category));
  const report = {
    version: 1,
    corpusSha256: sha256(await readFile(corpusPath)),
    hard: compare(hard.tasks.map((task) => task.id)),
    byCategory: Object.fromEntries(
      Array.from(categories, (category) => [
        category,
        compare(hard.tasks.filter((task) => task.category === category).map((task) => task.id)),
      ]),
    ),
    easy: computeEasyTaskCheck(easy.rows, {
      modelSlot: easy.model.id,
      taskIds: easy.tasks.map((task) => task.id),
      phase: easy.phase,
      expectedRepeats: easy.model.repeats,
      maximumToolCallRate: 0.2,
      maximumMedianTokenRatio: 1.5,
    }),
    hardUsageByCondition: usageByCondition(hard.rows),
    easyUsageByCondition: usageByCondition(easy.rows),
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
