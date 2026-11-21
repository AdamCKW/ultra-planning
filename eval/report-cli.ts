import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import { codeSandboxConfigSchema } from "./code-sandbox.js";
import {
  frozenAnalysisManifestSchema,
  isSameFrozenTask,
  readCorpusCandidates,
  sourceArtifactSchema,
} from "./corpus.js";
import { gradeTaskAnswer } from "./graders.js";
import { parseJsonLines, readJsonFile } from "./json.js";
import { assertRowsMatchManifest, buildFrozenEvaluationReport } from "./scoring.js";
import { CONDITIONS, EASY_CONDITIONS, evalRunResultSchema, phaseSchema } from "./types.js";

import type { CodeSandboxConfig } from "./code-sandbox.js";
import type { CorpusCandidate, FrozenAnalysisManifest } from "./corpus.js";
import type { EvalRunResult } from "./types.js";

const reportConfigSchema = z
  .object({
    version: z.literal(1),
    frozenManifestPath: z.string().min(1),
    sourceArtifacts: z.array(sourceArtifactSchema).min(1),
    scoredRunManifestPath: z.string().min(1),
    easyRunManifestPath: z.string().optional(),
    scoredRowsPath: z.string().min(1),
    easyRowsPath: z.string().optional(),
    codeSandbox: codeSandboxConfigSchema.optional(),
    reportPath: z.string().min(1),
    gradedRowsPath: z.string().min(1),
    summaryPath: z.string().optional(),
  })
  .strict();

/* oxlint-disable unicorn/max-nested-calls -- nested Zod schemas make the external JSON contract explicit. */
const runManifestSchema = z.object({
  config: z.object({
    runId: z.string(),
    phase: phaseSchema,
    models: z.array(z.object({ id: z.string(), repeats: z.number().int().positive() })),
  }),
});
/* oxlint-enable unicorn/max-nested-calls */
type RunManifest = z.infer<typeof runManifestSchema>;

function usage(): string {
  return "Usage: pnpm eval:report -- --config <analysis.json>";
}

function parseArguments(argumentsList: readonly string[]): string {
  const arguments_ = argumentsList[0] === "--" ? argumentsList.slice(1) : argumentsList;
  if (arguments_.length !== 2 || arguments_[0] !== "--config" || arguments_[1] === undefined) {
    throw new Error(usage());
  }
  return arguments_[1];
}

function assertRunManifest(
  runManifest: RunManifest,
  manifest: FrozenAnalysisManifest,
  kind: "scored" | "easy",
): void {
  const run = runManifest.config;
  const expectedRunId = kind === "scored" ? manifest.runId : manifest.easyRunId;
  const expectedPhase = kind;
  if (run.runId !== expectedRunId || run.phase !== expectedPhase) {
    throw new Error(
      `${kind} run manifest must have runId ${expectedRunId} and phase ${expectedPhase}.`,
    );
  }
  const expectedSlots =
    kind === "scored"
      ? [...manifest.nonReasoningModelSlots, ...manifest.reasoningModelSlots]
      : manifest.easyModelSlots;
  const expectedRepeats =
    kind === "scored" ? manifest.expectedRepeatsByModelSlot : manifest.easyRepeatsByModelSlot;
  const observedSlots = new Set(run.models.map((model) => model.id));
  if (
    observedSlots.size !== run.models.length ||
    observedSlots.size !== expectedSlots.length ||
    expectedSlots.some((slot) => !observedSlots.has(slot))
  ) {
    throw new Error(`${kind} run manifest model slots do not match the frozen analysis manifest.`);
  }
  for (const model of run.models) {
    if (model.repeats !== expectedRepeats[model.id]) {
      throw new Error(
        `${kind} run repeat count for ${model.id} does not match the frozen analysis manifest.`,
      );
    }
  }
}

function assertCandidatesMatchManifest(
  manifest: FrozenAnalysisManifest,
  candidateById: ReadonlyMap<string, CorpusCandidate>,
): void {
  for (const frozen of manifest.tasks) {
    const candidate = candidateById.get(frozen.taskId);
    if (candidate === undefined)
      throw new Error(`Frozen task ${frozen.taskId} is absent from the reloaded source artifacts.`);
    if (!isSameFrozenTask(candidate, frozen)) {
      throw new Error(
        `Frozen task ${frozen.taskId} does not match the reloaded corpus artifact and grader metadata.`,
      );
    }
  }
}

function assertRowsMatchCandidates(
  rows: readonly EvalRunResult[],
  manifest: FrozenAnalysisManifest,
  candidateById: ReadonlyMap<string, CorpusCandidate>,
): void {
  const frozenTaskIds = new Set(manifest.tasks.map((task) => task.taskId));
  for (const row of rows) {
    const candidate = candidateById.get(row.taskId);
    if (candidate === undefined || !frozenTaskIds.has(row.taskId)) {
      throw new Error(
        `Result row references task ${row.taskId}, which is not in the frozen corpus manifest.`,
      );
    }
    if (
      row.prompt !== candidate.prompt ||
      row.expectedAnswer !== candidate.expectedAnswer ||
      row.category !== candidate.category
    ) {
      throw new Error(
        `Result row ${row.runId}/${row.taskId} prompt, expected answer, or category differs from the frozen corpus task.`,
      );
    }
  }
}

async function readRows(pathname: string): Promise<EvalRunResult[]> {
  return parseJsonLines(
    await readFile(pathname, "utf8"),
    evalRunResultSchema,
    `result row in ${pathname}`,
  );
}

async function gradeRows(
  rows: readonly EvalRunResult[],
  candidateById: ReadonlyMap<string, CorpusCandidate>,
  codeSandbox: CodeSandboxConfig | undefined,
): Promise<EvalRunResult[]> {
  const graded: EvalRunResult[] = [];
  for (const row of rows) {
    const candidate = candidateById.get(row.taskId);
    if (candidate === undefined || row.status !== "completed" || row.answer === null) {
      graded.push({ ...row, gradingStatus: "ungraded", gradingError: null });
      continue;
    }
    const result = await gradeTaskAnswer(candidate, row.answer, { codeSandbox });
    graded.push({
      ...row,
      correct: result.correct,
      gradingStatus: result.status,
      gradingError: result.reason,
    });
  }
  return graded;
}

function countAbsentRows(
  manifest: FrozenAnalysisManifest,
  scoredRows: readonly EvalRunResult[],
  easyRows: readonly EvalRunResult[],
): number {
  const present = new Set(
    [...scoredRows, ...easyRows].map((row) =>
      [row.runId, row.modelSlot, row.taskId, row.condition, row.repeat].join("\0"),
    ),
  );
  let missing = 0;
  for (const modelSlot of [...manifest.nonReasoningModelSlots, ...manifest.reasoningModelSlots]) {
    const runId = manifest.runId;
    const taskIds = manifest.taskIdsByModelSlot[modelSlot] ?? [];
    const repeats = manifest.expectedRepeatsByModelSlot[modelSlot] ?? 0;
    for (const taskId of taskIds) {
      for (let repeat = 1; repeat <= repeats; repeat += 1) {
        for (const condition of CONDITIONS) {
          if (!present.has([runId, modelSlot, taskId, condition, repeat].join("\0"))) missing += 1;
        }
      }
    }
  }
  for (const modelSlot of manifest.easyModelSlots) {
    const repeats = manifest.easyRepeatsByModelSlot[modelSlot] ?? 0;
    for (const taskId of manifest.easyTaskIds) {
      for (let repeat = 1; repeat <= repeats; repeat += 1) {
        for (const condition of EASY_CONDITIONS) {
          if (!present.has([manifest.easyRunId, modelSlot, taskId, condition, repeat].join("\0")))
            missing += 1;
        }
      }
    }
  }
  return missing;
}

export async function runReportCommand(argumentsList: readonly string[]): Promise<{
  overallStatus: ReturnType<typeof buildFrozenEvaluationReport>["overallStatus"];
  gradedRows: number;
  ungradedRows: number;
  failedRows: number;
  incorrectRows: number;
  absentRows: number;
}> {
  const configPath = path.resolve(parseArguments(argumentsList));
  const configDirectory = path.dirname(configPath);
  const config = await readJsonFile(configPath, reportConfigSchema, "report config");
  const resolvePath = (relativePath: string): string => path.resolve(configDirectory, relativePath);
  const manifest = await readJsonFile(
    resolvePath(config.frozenManifestPath),
    frozenAnalysisManifestSchema,
    "frozen manifest",
  );

  const readRunManifest = async (pathname: string): Promise<RunManifest> =>
    await readJsonFile(resolvePath(pathname), runManifestSchema, "run manifest");
  assertRunManifest(await readRunManifest(config.scoredRunManifestPath), manifest, "scored");
  if (manifest.easyTaskIds.length > 0) {
    if (config.easyRunManifestPath === undefined) {
      throw new Error("An easyRunManifestPath is required for frozen easy-task evidence.");
    }
    assertRunManifest(await readRunManifest(config.easyRunManifestPath), manifest, "easy");
  }

  const candidates = await readCorpusCandidates(
    config.sourceArtifacts.map((artifact) => ({
      ...artifact,
      localPath: resolvePath(artifact.localPath),
    })),
  );
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  assertCandidatesMatchManifest(manifest, candidateById);
  const scoredRows = await readRows(resolvePath(config.scoredRowsPath));
  const easyRows =
    config.easyRowsPath === undefined ? [] : await readRows(resolvePath(config.easyRowsPath));
  assertRowsMatchManifest(manifest, scoredRows, easyRows);
  assertRowsMatchCandidates([...scoredRows, ...easyRows], manifest, candidateById);
  const rows = await gradeRows([...scoredRows, ...easyRows], candidateById, config.codeSandbox);
  const gradedScoredRows = rows.filter((row) => row.phase === "scored");
  const gradedEasyRows = rows.filter((row) => row.phase === "easy");
  const report = buildFrozenEvaluationReport(manifest, gradedScoredRows, {
    easyRows: gradedEasyRows,
  });
  const summary = {
    overallStatus: report.overallStatus,
    gradedRows: rows.filter((row) => row.status === "completed" && row.gradingStatus === "graded")
      .length,
    ungradedRows: rows.filter(
      (row) => row.status === "completed" && row.gradingStatus === "ungraded",
    ).length,
    failedRows: rows.filter((row) => row.status !== "completed").length,
    incorrectRows: rows.filter((row) => row.status === "completed" && row.correct === false).length,
    absentRows: countAbsentRows(manifest, gradedScoredRows, gradedEasyRows),
  };
  const reportPath = resolvePath(config.reportPath);
  const gradedRowsPath = resolvePath(config.gradedRowsPath);
  const summaryPath =
    config.summaryPath === undefined
      ? `${gradedRowsPath}.summary.json`
      : resolvePath(config.summaryPath);
  await Promise.all([
    mkdir(path.dirname(reportPath), { recursive: true }),
    mkdir(path.dirname(gradedRowsPath), { recursive: true }),
    mkdir(path.dirname(summaryPath), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 }),
    writeFile(
      gradedRowsPath,
      rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length === 0 ? "" : "\n"),
      { mode: 0o600 },
    ),
    writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 }),
  ]);
  return summary;
}

async function main(argumentsList: readonly string[]): Promise<void> {
  try {
    process.stderr.write(`${JSON.stringify(await runReportCommand(argumentsList), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(
      `Report generation failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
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
