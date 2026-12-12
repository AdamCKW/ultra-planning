import { readFile } from "node:fs/promises";

import { z } from "zod";

import { codeSandboxConfigSchema } from "../grading/code-sandbox.js";
import { jsonObjectSchema, parseJson, parseJsonLines, parseWith } from "../shared/json.js";
import { conditionSchema, evalTaskSchema, phaseSchema, providerSchema } from "../shared/schema.js";
import { sha256 } from "../shared/utilities.js";

import { MAX_BUDGET_USD } from "./spend.js";

import type { JsonValue } from "../shared/json.js";
import type { EvalTask } from "../shared/schema.js";

const MAX_STEPS = 25;

const serverSchema = z
  .object({
    command: z.string().min(1),
    args: z.array(z.string()),
    cwd: z.string().optional(),
    env: z.record(z.string(), z.string()).optional(),
  })
  .strict();
export type StdioServerConfig = z.infer<typeof serverSchema>;

const baselineServerSchema = serverSchema.extend({
  package: z.literal("@modelcontextprotocol/server-sequential-thinking"),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
});

export function pinnedBaselinePackage(server: { package: string; version: string }): string {
  return `${server.package}@${server.version}`;
}

function isLocalModelEndpoint(baseURL: string | undefined): boolean {
  if (baseURL === undefined) return false;
  const hostname = new URL(baseURL).hostname.toLowerCase();
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  );
}

const modelFields = {
  id: z.string().min(1),
  model: z.string().min(1),
  repeats: z.number().int().positive(),
};

const apiModelSchema = z.strictObject({
  ...modelFields,
  provider: providerSchema.exclude(["openai-chatgpt-plan"]),
  inputUsdPerMillion: z.number().nonnegative(),
  outputUsdPerMillion: z.number().nonnegative(),
  maxOutputTokens: z.number().int().positive(),
  baseURL: z.url().optional(),
  credentialEnv: z.string().min(1).optional(),
  providerOptions: z.record(z.string(), jsonObjectSchema).optional(),
});

const chatGPTPlanModelSchema = z.strictObject({
  ...modelFields,
  provider: z.literal("openai-chatgpt-plan"),
  reasoningEffort: z.enum(["none", "low", "medium", "high", "xhigh", "max"]),
});

const modelSchema = z
  .discriminatedUnion("provider", [apiModelSchema, chatGPTPlanModelSchema])
  .superRefine((model, context) => {
    if (model.provider === "openai-chatgpt-plan") return;
    if (model.provider === "openai-compatible" && model.baseURL === undefined) {
      context.addIssue({ code: "custom", message: "openai-compatible slots require baseURL." });
    }
    if (model.provider !== "openai-compatible" && model.baseURL !== undefined) {
      context.addIssue({
        code: "custom",
        message: "baseURL is only valid for openai-compatible slots.",
      });
    }
    const isLocalModel = model.provider === "fixture" || isLocalModelEndpoint(model.baseURL);
    if (!isLocalModel && (model.inputUsdPerMillion === 0 || model.outputUsdPerMillion === 0)) {
      context.addIssue({
        code: "custom",
        message: "Non-local model slots must configure positive input and output prices.",
      });
    }
  });
export type ModelSlot = z.infer<typeof modelSchema>;
export type ChatGPTPlanSlot = z.infer<typeof chatGPTPlanModelSchema>;
export type ApiModelSlot = z.infer<typeof apiModelSchema>;

const configSchema = z
  .object({
    version: z.literal(1),
    runId: z.string().min(1),
    fixtureScenario: z.literal("investigation").optional(),
    phase: phaseSchema,
    systemPrompt: z.string().min(1),
    conditions: z.array(conditionSchema).min(1),
    models: z.array(modelSchema).min(1),
    taskFile: z.string().min(1),
    reserveFinalAnswer: z.boolean().optional(),
    maxSteps: z.number().int().min(1).max(MAX_STEPS),
    budgetLimitUsd: z.number().positive().max(MAX_BUDGET_USD),
    baselineServer: baselineServerSchema,
    ultrathinkingServer: serverSchema,
    ledgerPath: z.string().min(1),
    resultsPath: z.string().min(1),
    codeSandbox: codeSandboxConfigSchema.optional(),
  })
  .strict()
  .superRefine((config, context) => {
    if (new Set(config.conditions).size !== config.conditions.length) {
      context.addIssue({ code: "custom", message: "conditions cannot contain duplicates." });
    }
    const modelIds = config.models.map((model) => model.id);
    if (new Set(modelIds).size !== modelIds.length) {
      context.addIssue({ code: "custom", message: "model slot ids must be unique." });
    }
    const pinnedArgument = pinnedBaselinePackage(config.baselineServer);
    if (!config.baselineServer.args.includes(pinnedArgument)) {
      context.addIssue({
        code: "custom",
        message: `baselineServer.args must include the pinned package ${pinnedArgument}.`,
      });
    }
  });
export type EvaluationConfig = z.infer<typeof configSchema>;

export function parseEvaluationConfig(value: JsonValue): EvaluationConfig {
  return parseWith(configSchema, value, "evaluation config");
}

export async function readEvaluationConfigSnapshot(path: string): Promise<{
  config: EvaluationConfig;
  sha256: string;
}> {
  const contents = await readFile(path);
  const parsed = parseJson(contents.toString("utf8"), `evaluation config ${path}`);
  const config = parseEvaluationConfig(parsed);
  return { config, sha256: sha256(contents) };
}

export async function readEvaluationConfig(path: string): Promise<EvaluationConfig> {
  return (await readEvaluationConfigSnapshot(path)).config;
}

export async function readTaskFile(path: string): Promise<{ tasks: EvalTask[]; contents: string }> {
  const contents = await readFile(path, "utf8");
  const tasks = parseJsonLines(contents, evalTaskSchema, "task");
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.id)) throw new Error(`Duplicate task id: ${task.id}`);
    seen.add(task.id);
  }
  if (tasks.length === 0) throw new Error(`Task file contains no tasks: ${path}`);
  return { tasks, contents };
}
