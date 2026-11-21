import { execFileSync } from "node:child_process";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  baselineFixtureServer,
  investigationFixtureServer,
  nudgeFixtureServer,
} from "./fixtures/servers.js";
import { readEvaluationConfig, readTaskFile } from "./run/config.js";
import { createProviderModel } from "./run/providers.js";
import { formatError, runEvaluation } from "./run/runner.js";
import { FileBudgetLedger } from "./run/spend.js";
import { sha256 } from "./shared/utilities.js";

import type { EvaluationConfig, ModelSlot, StdioServerConfig } from "./run/config.js";
import type { EvaluationSummary } from "./run/runner.js";
import type { JsonValue } from "./shared/json.js";

type ExecutionMode = "fixture" | "live";

interface EvaluationManifest {
  config: EvaluationConfig;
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
}

const projectRoot = path.resolve(import.meta.dirname, "..");

function usage(): string {
  return "Usage: pnpm eval -- --config <run.json> (--fixture | --execute)";
}

function parseArguments(argumentsList: readonly string[]): CliArguments {
  const cliArguments = argumentsList[0] === "--" ? argumentsList.slice(1) : argumentsList;
  let configPath: string | undefined;
  let mode: ExecutionMode | undefined;

  for (let index = 0; index < cliArguments.length; index += 1) {
    const argument = cliArguments[index];
    if (argument === "--config") {
      const next = cliArguments[index + 1];
      if (next === undefined || next.startsWith("--"))
        throw new Error(`${usage()}\n--config needs a path.`);
      if (configPath !== undefined) throw new Error("--config can only be supplied once.");
      configPath = next;
      index += 1;
      continue;
    }
    if (argument === "--fixture" || argument === "--execute") {
      if (mode !== undefined) throw new Error("Choose exactly one of --fixture or --execute.");
      mode = argument === "--fixture" ? "fixture" : "live";
      continue;
    }
    throw new Error(`Unknown argument: ${String(argument)}\n${usage()}`);
  }

  if (configPath === undefined || mode === undefined) throw new Error(usage());
  return { configPath, mode };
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

  if (config.models.some((slot) => slot.provider === "fixture")) {
    throw new Error("--execute does not accept fixture model slots.");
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
  options: NonNullable<ModelSlot["providerOptions"]>,
): NonNullable<ModelSlot["providerOptions"]> {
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
    ...(slot.providerOptions !== undefined && {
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
  const sourceConfig = await readEvaluationConfig(configFilePath);
  const resolvedConfig = resolveConfigPaths(sourceConfig, configDirectory);
  const config = configForMode(resolvedConfig, argumentsParsed.mode);
  const { tasks, contents: taskContents } = await readTaskFile(config.taskFile);
  const resultsPath = config.resultsPath;
  const manifestPath = `${resultsPath}.manifest.json`;
  const summaryPath = `${resultsPath}.summary.json`;

  await mkdir(path.dirname(resultsPath), { recursive: true });
  const ledger = await FileBudgetLedger.open(config.ledgerPath, config.budgetLimitUsd);
  try {
    const manifest: EvaluationManifest = {
      config: manifestConfig(config),
      tasksSha256: sha256(taskContents),
      taskCount: tasks.length,
      integrationCommit: gitCommit(),
      baselinePackage: config.baselineServer.package,
      baselineVersion: config.baselineServer.version,
      executionMode: argumentsParsed.mode,
      fixtureMechanicsOnly: argumentsParsed.mode === "fixture",
      createdAt: new Date().toISOString(),
    };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    await writeFile(resultsPath, "", { mode: 0o600 });

    const fixtures =
      argumentsParsed.mode === "fixture" ? await import("./fixtures/model.js") : undefined;
    const evaluation = await runEvaluation({
      config,
      tasks,
      ledger,
      createModel:
        fixtures === undefined
          ? createProviderModel
          : (slot, context) => fixtures.createFixtureModel(slot, context, config.fixtureScenario),
      onResult: async (row) => {
        await appendFile(resultsPath, `${JSON.stringify(row)}\n`, { mode: 0o600 });
      },
    });
    await writeFile(summaryPath, `${JSON.stringify(evaluation.summary, null, 2)}\n`, {
      mode: 0o600,
    });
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
