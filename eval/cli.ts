import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import {
  baselineFixtureServer,
  investigationFixtureServer,
  nudgeFixtureServer,
} from "./fixtures/servers.js";
import { readEvaluationConfigSnapshot, readTaskFile } from "./run/config.js";
import { createProviderModel, openChatGPTPlan } from "./run/providers.js";
import { formatError, runEvaluation } from "./run/runner.js";
import { FileBudgetLedger } from "./run/spend.js";
import { parseJsonLines } from "./shared/json.js";
import { evalRunResultSchema, type EvalRunResult } from "./shared/schema.js";
import { sha256 } from "./shared/utilities.js";

import type { ApiModelSlot, EvaluationConfig, ModelSlot, StdioServerConfig } from "./run/config.js";
import type { EvaluationSummary } from "./run/runner.js";
import type { JsonValue } from "./shared/json.js";

export type ExecutionMode = "fixture" | "live" | "chatgpt-plan";

export function shouldPersistResultRow(mode: ExecutionMode, row: EvalRunResult): boolean {
  return !(
    mode === "chatgpt-plan" &&
    row.status === "failed" &&
    row.errorKind !== "ProviderPolicyBlock"
  );
}

interface EvaluationManifest {
  config: EvaluationConfig;
  configSha256: string;
  tasksSha256: string;
  taskCount: number;
  integrationCommit: string;
  baselinePackage: string;
  baselineVersion: string;
  executionMode: ExecutionMode;
  fixtureMechanicsOnly: boolean;
  createdAt: string;
}

interface CliArguments {
  configPath: string;
  mode: ExecutionMode;
  resume: boolean;
  blockedTaskId?: string;
}

const projectRoot = path.resolve(import.meta.dirname, "..");

function usage(): string {
  return "Usage: pnpm eval -- --config <run.json> (--fixture | --execute | --chatgpt-plan) [--resume [--skip-blocked-task <id>]]";
}

function parseArguments(argumentsList: readonly string[]): CliArguments {
  const cliArguments = argumentsList[0] === "--" ? argumentsList.slice(1) : argumentsList;
  let configPath: string | undefined;
  let mode: ExecutionMode | undefined;
  let resume = false;
  let blockedTaskId: string | undefined;

  for (let index = 0; index < cliArguments.length; index += 1) {
    const argument = cliArguments[index];
    if (argument === "--skip-blocked-task") {
      const id = cliArguments[index + 1];
      if (id === undefined || id.startsWith("--") || blockedTaskId !== undefined)
        throw new Error(usage());
      blockedTaskId = id;
      index += 1;
      continue;
    }
    if (argument === "--resume") {
      resume = true;
      continue;
    }
    if (argument === "--config") {
      const next = cliArguments[index + 1];
      if (next === undefined || next.startsWith("--"))
        throw new Error(`${usage()}\n--config needs a path.`);
      if (configPath !== undefined) throw new Error("--config can only be supplied once.");
      configPath = next;
      index += 1;
      continue;
    }
    if (argument === "--fixture" || argument === "--execute" || argument === "--chatgpt-plan") {
      if (mode !== undefined) {
        throw new Error("Choose exactly one of --fixture, --execute, or --chatgpt-plan.");
      }
      if (argument === "--execute") mode = "live";
      else mode = argument === "--fixture" ? "fixture" : "chatgpt-plan";
      continue;
    }
    throw new Error(`Unknown argument: ${String(argument)}\n${usage()}`);
  }

  if (
    configPath === undefined ||
    mode === undefined ||
    (blockedTaskId !== undefined && (!resume || mode !== "chatgpt-plan"))
  )
    throw new Error(usage());
  return { configPath, mode, resume, ...(blockedTaskId !== undefined && { blockedTaskId }) };
}

function resolveServerPaths<Server extends StdioServerConfig>(
  server: Server,
  configDirectory: string,
): Server {
  return {
    ...server,
    cwd: path.resolve(configDirectory, server.cwd ?? "."),
  };
}

function resolveConfigPaths(config: EvaluationConfig, configDirectory: string): EvaluationConfig {
  return {
    ...config,
    taskFile: path.resolve(configDirectory, config.taskFile),
    ledgerPath: path.resolve(configDirectory, config.ledgerPath),
    resultsPath: path.resolve(configDirectory, config.resultsPath),
    baselineServer: resolveServerPaths(config.baselineServer, configDirectory),
    ultrathinkingServer: resolveServerPaths(config.ultrathinkingServer, configDirectory),
  };
}

function configForMode(config: EvaluationConfig, mode: ExecutionMode): EvaluationConfig {
  if (mode === "fixture") {
    if (config.models.some((slot) => slot.provider !== "fixture")) {
      throw new Error('--fixture accepts only model slots with provider "fixture".');
    }
    return {
      ...config,
      baselineServer: baselineFixtureServer(config.baselineServer),
      ultrathinkingServer:
        config.fixtureScenario === "investigation"
          ? investigationFixtureServer
          : nudgeFixtureServer,
    };
  }

  if (mode === "chatgpt-plan") {
    if (config.models.some((slot) => slot.provider !== "openai-chatgpt-plan")) {
      throw new Error(
        '--chatgpt-plan accepts only model slots with provider "openai-chatgpt-plan".',
      );
    }
    return config;
  }

  if (config.models.some((slot) => slot.provider === "fixture")) {
    throw new Error("--execute does not accept fixture model slots.");
  }
  if (config.models.some((slot) => slot.provider === "openai-chatgpt-plan")) {
    throw new Error("ChatGPT plan slots require --chatgpt-plan.");
  }
  return config;
}

function redactProviderOption(key: string, value: JsonValue): JsonValue {
  if (
    /(?:api[-_]?key|authorization|password|secret|credential|(?:access|refresh|auth)?[-_]?token$)/i.test(
      key,
    )
  ) {
    return "[REDACTED]";
  }
  if (Array.isArray(value)) return value.map((item) => redactProviderOption("", item));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([optionKey, optionValue]) => [
      optionKey,
      redactProviderOption(optionKey, optionValue),
    ]),
  );
}

function redactProviderOptions(
  options: NonNullable<ApiModelSlot["providerOptions"]>,
): NonNullable<ApiModelSlot["providerOptions"]> {
  return Object.fromEntries(
    Object.entries(options).map(([providerName, providerOptions]) => [
      providerName,
      Object.fromEntries(
        Object.entries(providerOptions).map(([optionKey, optionValue]) => [
          optionKey,
          redactProviderOption(optionKey, optionValue),
        ]),
      ),
    ]),
  );
}

function manifestConfig(config: EvaluationConfig): EvaluationConfig {
  const models: ModelSlot[] = config.models.map((slot) => ({
    ...slot,
    ...(slot.provider !== "openai-chatgpt-plan" &&
      slot.providerOptions !== undefined && {
        providerOptions: redactProviderOptions(slot.providerOptions),
      }),
  }));
  const { env: _baselineEnvironment, ...baselineServer } = config.baselineServer;
  const { env: _ultrathinkingEnvironment, ...ultrathinkingServer } = config.ultrathinkingServer;
  return {
    ...config,
    models,
    baselineServer,
    ultrathinkingServer,
  };
}

function gitCommit(): string {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: projectRoot,
    encoding: "utf8",
  }).trim();
}

export async function runEvaluationCommand(
  argumentsList: readonly string[],
): Promise<EvaluationSummary> {
  const argumentsParsed = parseArguments(argumentsList);
  const configFilePath = path.resolve(argumentsParsed.configPath);
  const configDirectory = path.dirname(configFilePath);
  const { config: sourceConfig, sha256: configSha256 } =
    await readEvaluationConfigSnapshot(configFilePath);
  const resolvedConfig = resolveConfigPaths(sourceConfig, configDirectory);
  const config = configForMode(resolvedConfig, argumentsParsed.mode);
  const { tasks, contents: taskContents } = await readTaskFile(config.taskFile);
  let createPlanModel: Awaited<ReturnType<typeof openChatGPTPlan>> | undefined;
  if (argumentsParsed.mode === "chatgpt-plan") {
    const slots = config.models.filter((slot) => slot.provider === "openai-chatgpt-plan");
    const maxRequests =
      tasks.length *
      config.conditions.length *
      config.maxSteps *
      slots.reduce((sum, slot) => sum + slot.repeats, 0);
    process.stderr.write(
      `Chronovex MCP will send scenario prompts and local tool results to OpenAI using your ChatGPT plan, with up to ${String(maxRequests)} model requests. ` +
        "OpenAI's preview does not accept an output-token limit. The session and results are stored locally.\n" +
        "Manage plan usage at https://chatgpt.com/settings/usage. Review https://openai.com/policies/sign-in-with-chatgpt-terms/.\n",
    );
    const { signInWithChatGPT } = await import("./run/siwc-auth.js");
    createPlanModel = await openChatGPTPlan(await signInWithChatGPT(), slots);
  }
  const resultsPath = config.resultsPath;
  const manifestPath = `${resultsPath}.manifest.json`;
  const summaryPath = `${resultsPath}.summary.json`;

  await mkdir(path.dirname(resultsPath), { recursive: true });
  const ledger = await FileBudgetLedger.open(config.ledgerPath, config.budgetLimitUsd);
  try {
    const manifest: EvaluationManifest = {
      config: manifestConfig(config),
      configSha256,
      tasksSha256: sha256(taskContents),
      taskCount: tasks.length,
      integrationCommit: gitCommit(),
      baselinePackage: config.baselineServer.package,
      baselineVersion: config.baselineServer.version,
      executionMode: argumentsParsed.mode,
      fixtureMechanicsOnly: argumentsParsed.mode === "fixture",
      createdAt: new Date().toISOString(),
    };
    const previousRows = argumentsParsed.resume
      ? parseJsonLines(await readFile(resultsPath, "utf8"), evalRunResultSchema, "saved result")
      : [];
    if (argumentsParsed.resume) {
      const saved = z
        .object({ createdAt: z.string() })
        .passthrough()
        .parse(JSON.parse(await readFile(manifestPath, "utf8")));
      if (
        !isDeepStrictEqual(saved, {
          ...manifest,
          createdAt: saved.createdAt,
        })
      ) {
        throw new Error("Cannot resume after changing the run manifest.");
      }
    } else {
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
      await writeFile(resultsPath, "", { mode: 0o600 });
    }

    const fixtures =
      argumentsParsed.mode === "fixture" ? await import("./fixtures/model.js") : undefined;
    const evaluation = await runEvaluation({
      config,
      tasks,
      previousRows,
      ...(argumentsParsed.blockedTaskId !== undefined && {
        blockedTaskId: argumentsParsed.blockedTaskId,
      }),
      ledger,
      createModel:
        fixtures === undefined
          ? (slot, modelContext) =>
              slot.provider === "openai-chatgpt-plan" && createPlanModel !== undefined
                ? createPlanModel(slot, modelContext.onProviderRequestTools)
                : createProviderModel(slot, modelContext.onProviderRequestTools)
          : (slot, context) => fixtures.createFixtureModel(slot, context, config.fixtureScenario),
      onResult: async (row) => {
        if (!shouldPersistResultRow(argumentsParsed.mode, row)) return;
        await appendFile(resultsPath, `${JSON.stringify(row)}\n`, { mode: 0o600 });
      },
    });
    await writeFile(summaryPath, `${JSON.stringify(evaluation.summary, null, 2)}\n`, {
      mode: 0o600,
    });
    const last = evaluation.rows.at(-1);
    if (
      argumentsParsed.mode === "chatgpt-plan" &&
      last?.status === "failed" &&
      last.errorKind !== "ProviderPolicyBlock"
    ) {
      throw new Error(
        evaluation.rows.at(-1)?.error ?? "ChatGPT plan run stopped after a failed request.",
      );
    }
    return evaluation.summary;
  } finally {
    await ledger.close();
  }
}

async function main(argumentsList: readonly string[]): Promise<void> {
  try {
    const summary = await runEvaluationCommand(argumentsList);
    process.stderr.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Evaluation failed: ${formatError(error).message}\n`);
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  pathToFileURL(path.resolve(invokedPath)).href === import.meta.url
) {
  await main(process.argv.slice(2));
}
