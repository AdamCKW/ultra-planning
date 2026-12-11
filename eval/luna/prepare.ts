import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { gradeTaskAnswer } from "../grading/graders.js";
import { readTaskFile } from "../run/config.js";
import { EASY_CONDITIONS, SCORED_CONDITIONS, evalTaskSchema } from "../shared/schema.js";
import { sha256 } from "../shared/utilities.js";

import { buildConstraintTasks, CONSTRAINT_SEED } from "./constraints.js";
import { buildDebuggingTasks } from "./debugging.js";
import { loadPublicTasks } from "./public.js";

import type { EvaluationConfig } from "../run/config.js";
import type { EvalTask } from "../shared/schema.js";

const projectRoot = path.resolve(import.meta.dirname, "../..");
const hardCategories = ["logic", "planning", "constraints", "debugging"] as const;
const systemPrompt = "Solve the task and give a concise answer. Use tools only when useful.";
const promptedSystemPrompt =
  "Solve the task and give a concise answer. Before giving your final answer, use the Ultra Planning MCP tool to work through or check your reasoning. Follow the task's requested answer format.";
const debuggingCodeSandbox = {
  image:
    "node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f",
};

export function createLunaRunConfig(cohort: "hard" | "easy" | "prompted"): EvaluationConfig {
  return {
    version: 1,
    runId: `luna-planning-v2-${cohort}`,
    phase: cohort === "hard" ? "scored" : cohort === "easy" ? "easy" : "hint",
    systemPrompt: cohort === "prompted" ? promptedSystemPrompt : systemPrompt,
    conditions:
      cohort === "prompted"
        ? ["ultrathinking"]
        : cohort === "hard"
          ? [...SCORED_CONDITIONS]
          : [...EASY_CONDITIONS],
    models: [
      {
        id: "gpt-6-luna-none",
        provider: "openai-chatgpt-plan",
        model: "gpt-6-luna",
        reasoningEffort: "none",
        repeats: cohort === "hard" ? 2 : 1,
      },
    ],
    taskFile: `${cohort}.jsonl`,
    maxSteps: 8,
    reserveFinalAnswer: true,
    budgetLimitUsd: 1,
    baselineServer: {
      package: "@modelcontextprotocol/server-sequential-thinking",
      version: "2.0.0",
      command: "pnpm",
      args: ["dlx", "--yes", "@modelcontextprotocol/server-sequential-thinking@2.0.0"],
    },
    ultrathinkingServer: {
      command: "node",
      args: ["dist/index.js"],
      cwd: "server",
    },
    ledgerPath: `${cohort}.ledger.json`,
    resultsPath: `${cohort}.results.jsonl`,
    ...(cohort === "hard" && { codeSandbox: debuggingCodeSandbox }),
  };
}

async function verifyTasks(tasks: readonly EvalTask[]): Promise<void> {
  const ids = new Set<string>();
  const prompts = new Set<string>();
  for (const task of tasks) {
    evalTaskSchema.parse(task);
    if (ids.has(task.id) || prompts.has(task.prompt)) {
      throw new Error(`Duplicate Luna corpus task or prompt: ${task.id}`);
    }
    ids.add(task.id);
    prompts.add(task.prompt);
    const key = await gradeTaskAnswer(task, task.expectedAnswer);
    const unrelated = await gradeTaskAnswer(task, "No answer provided.");
    if (key.correct !== true || unrelated.correct === true) {
      throw new Error(
        `Invalid Luna grading contract for ${task.id}: ${key.reason ?? "check failed"}`,
      );
    }
  }
}

async function main(outputDirectory: string): Promise<void> {
  await mkdir(outputDirectory, { recursive: true });
  const { tasks: publicTasks, sources } = await loadPublicTasks(
    path.join(outputDirectory, "cache"),
  );
  const tasks = [...publicTasks, ...buildConstraintTasks(), ...buildDebuggingTasks()];
  const counts = Object.fromEntries(
    [...hardCategories, "easy"].map((category) => [
      category,
      tasks.filter((task) => task.category === category).length,
    ]),
  );
  if (tasks.length !== 200 || Object.values(counts).some((count) => count !== 40)) {
    throw new Error(
      `Luna corpus requires 40 tasks in each category. Got ${JSON.stringify(counts)}.`,
    );
  }

  const { tasks: prompted, contents: promptedSource } = await readTaskFile(
    path.join(projectRoot, "eval/revision/tasks.jsonl"),
  );
  await verifyTasks([...tasks, ...prompted]);
  const cohorts = {
    hard: tasks.filter((task) => task.category !== "easy"),
    easy: tasks.filter((task) => task.category === "easy"),
    prompted,
  };
  const files: Record<string, string> = {};
  async function writeArtifact(name: string, content: string): Promise<void> {
    files[name] = sha256(content);
    await writeFile(path.join(outputDirectory, name), content);
  }

  let scoredTrials = 0;
  for (const cohort of ["hard", "easy", "prompted"] as const) {
    const config = createLunaRunConfig(cohort);
    const cohortTasks = cohorts[cohort];
    if (cohort !== "prompted") {
      scoredTrials +=
        cohortTasks.length *
        config.conditions.length *
        config.models.reduce((sum, model) => sum + model.repeats, 0);
    }
    await writeArtifact(
      config.taskFile,
      `${cohortTasks.map((task) => JSON.stringify(task)).join("\n")}\n`,
    );
    await writeArtifact(`${cohort}.run.json`, `${JSON.stringify(config, null, 2)}\n`);
  }

  const graderSha256 = sha256(await readFile(path.join(projectRoot, "eval/grading/graders.ts")));
  const manifest = {
    version: 1,
    counts,
    scoredTrials,
    promptedTasks: prompted.length,
    promptedSourceSha256: sha256(promptedSource),
    constraintSeed: CONSTRAINT_SEED,
    graderSha256,
    sources,
    files,
  };
  await writeFile(
    path.join(outputDirectory, "corpus.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  process.stdout.write(
    `Prepared ${String(tasks.length)} paired Luna tasks (${String(scoredTrials)} scored trials) and ${String(prompted.length)} prompted-use tasks in ${outputDirectory}.\n`,
  );
}

if (import.meta.main) {
  if (process.argv.length > 3)
    throw new Error("Usage: node --import tsx eval/luna/prepare.ts [output-directory]");
  await main(path.resolve(process.argv[2] ?? path.join(projectRoot, "tmp/luna-planning-v2")));
}
