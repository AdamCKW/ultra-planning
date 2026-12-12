import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
  buildDebuggingInvestigationReport,
  readRecoveryMetadata,
  renderDebuggingInvestigationMarkdown,
  reportDebuggingInvestigation,
} from "../../../eval/luna/debugging-report.js";
import { buildDebuggingTasks } from "../../../eval/luna/debugging.js";
import { sha256 } from "../../../eval/shared/utilities.js";
import { evaluationConfig, runRow } from "../support/records.js";
import { createTempDirectory } from "../support/temp-directory.js";

import type { EvalRunResult, EvalTask, StepLog } from "../../../eval/shared/schema.js";

const tasks: EvalTask[] = [
  {
    id: "debug-a",
    category: "debugging",
    graderId: "debugging-diagnosis-v1",
    prompt: "Diagnose the first fixture.",
    expectedAnswer: "answer-a",
    graderData: { probes: [] },
  },
  {
    id: "debug-b",
    category: "debugging",
    graderId: "debugging-diagnosis-v1",
    prompt: "Diagnose the second fixture.",
    expectedAnswer: "answer-b",
    graderData: { probes: [] },
  },
];

function fixtureRow(options: {
  task: EvalTask;
  condition: EvalRunResult["condition"];
  repeat: number;
  correct: boolean | null;
  investigation?: boolean;
  prompted?: boolean;
  isErrorCount?: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
}): EvalRunResult {
  const { task, condition, repeat } = options;
  const systemPrompt =
    options.prompted === true
      ? "Record the Probe result in an Investigation before answering."
      : "Solve the debugging task. Use tools only when useful.";
  const calls = [
    ...(condition === "no-mcp" ? [{ name: "run_probe", input: { probeId: "probe" } }] : []),
    ...(options.investigation === true
      ? [{ name: "investigation", input: { action: "open" } }]
      : []),
  ];
  const source = runRow({
    runId: options.prompted === true ? "prompted-run" : "available-run",
    phase: "scored",
    modelSlot: "gpt-6-luna-none",
    provider: "openai-chatgpt-plan",
    model: "gpt-6-luna",
    taskId: task.id,
    category: task.category,
    prompt: task.prompt,
    expectedAnswer: task.expectedAnswer,
    condition,
    repeat,
    correct: options.correct,
    answer: options.correct === null ? null : options.correct ? task.expectedAnswer : "wrong",
    systemPrompt,
    toolCallCount: calls.length,
    toolCalled: calls.length > 0,
    isErrorCount: options.isErrorCount ?? 0,
  });
  const originalStep = source.steps[0];
  if (originalStep === undefined) throw new Error("Expected the fixture step.");
  const step: StepLog = {
    ...originalStep,
    toolCalls: calls,
    isErrorCount: options.isErrorCount ?? 0,
    usage: {
      inputTokens: options.inputTokens === undefined ? 100 : options.inputTokens,
      outputTokens: options.outputTokens === undefined ? 10 : options.outputTokens,
      totalTokens: options.totalTokens === undefined ? 110 : options.totalTokens,
      cachedInputTokens: null,
      reasoningTokens: null,
    },
  };
  return { ...source, steps: [step] };
}

function rowsFor(
  condition: EvalRunResult["condition"],
  correctness: readonly [boolean, boolean][],
  investigationByRepeat: readonly [boolean, boolean][],
  options: { isErrorAt?: string; missingUsageAt?: string } = {},
  prompted = false,
): EvalRunResult[] {
  return tasks.flatMap((task, taskIndex) =>
    [1, 2].map((repeat) => {
      const correct = correctness[taskIndex]?.[repeat - 1];
      const investigation = investigationByRepeat[taskIndex]?.[repeat - 1];
      if (correct === undefined || investigation === undefined)
        throw new Error("Fixture rows need a result for each task and repeat.");
      const key = `${task.id}/${String(repeat)}`;
      const incomplete = options.missingUsageAt === key;
      return fixtureRow({
        task,
        condition,
        repeat,
        correct,
        investigation,
        prompted,
        isErrorCount: options.isErrorAt === key ? 1 : 0,
        ...(incomplete && { inputTokens: null, totalTokens: null }),
      });
    }),
  );
}

describe("debugging Investigation report", () => {
  it("rejects run substitutions and regrades the saved answers before reporting", async () => {
    await using directory = await createTempDirectory();
    const corpus = buildDebuggingTasks();
    const task = corpus[0];
    if (task === undefined) throw new Error("Expected a debugging task.");
    const taskContents = `${corpus.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
    await writeFile(path.join(directory.path, "tasks.jsonl"), taskContents);
    const model = {
      id: "gpt-6-luna-none",
      provider: "openai-chatgpt-plan",
      model: "gpt-6-luna",
      reasoningEffort: "none",
      repeats: 2,
    } as const;
    const base = evaluationConfig({
      phase: "scored",
      taskFile: "tasks.jsonl",
      models: [model],
      maxSteps: 8,
      reserveFinalAnswer: true,
      budgetLimitUsd: 1,
      ultrathinkingServer: {
        command: "node",
        args: ["dist/index.js"],
        cwd: "../..",
        env: { ULTRATHINKING_TOOLS: "work_through,investigation" },
      },
      codeSandbox: {
        image:
          "node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f",
      },
    });
    const available = {
      ...base,
      runId: "available",
      conditions: ["no-mcp", "ultrathinking"],
      systemPrompt: "Solve the task and give a concise answer. Use tools only when useful.",
      resultsPath: "available.results.jsonl",
    };
    const prompted = {
      ...base,
      runId: "prompted",
      conditions: ["ultrathinking"],
      systemPrompt:
        "Solve the task and give a concise answer. For debugging, open an Investigation, run any available Probe, and record its result as an Observation before answering.",
      resultsPath: "prompted.results.jsonl",
    };
    for (const config of [available, prompted]) {
      const configText = JSON.stringify(config);
      await writeFile(path.join(directory.path, `${config.runId}.run.json`), configText);
      await writeFile(
        path.join(directory.path, `${config.resultsPath}.manifest.json`),
        JSON.stringify({
          config: { runId: config.runId },
          configSha256: sha256(configText),
          tasksSha256: sha256(taskContents),
          taskCount: corpus.length,
          executionMode: "chatgpt-plan",
        }),
      );
      await writeFile(path.join(directory.path, config.resultsPath), "");
    }
    const savedRow = runRow({
      runId: available.runId,
      systemPrompt: available.systemPrompt,
      modelSlot: model.id,
      model: model.model,
      provider: model.provider,
      taskId: task.id,
      category: task.category,
      prompt: task.prompt,
      expectedAnswer: task.expectedAnswer,
      condition: "no-mcp",
      answer: "wrong",
      correct: true,
    });
    const resultsPath = path.join(directory.path, available.resultsPath);
    const reportPath = path.join(directory.path, "comparison.partial.json");
    await writeFile(resultsPath, `${JSON.stringify(savedRow)}\n`);
    await reportDebuggingInvestigation(directory.path);
    const reportText = await readFile(reportPath, "utf8");
    expect(JSON.parse(reportText)).toMatchObject({
      arms: { "no-mcp": { correctTrials: 0, gradedTrials: 1 } },
    });

    const availableConfigPath = path.join(directory.path, "available.run.json");
    await writeFile(
      availableConfigPath,
      JSON.stringify({
        ...available,
        baselineServer: { ...available.baselineServer, env: { CHANGED_SERVER_SETTING: "on" } },
      }),
    );
    await expect(reportDebuggingInvestigation(directory.path)).rejects.toThrow(/manifest/i);
    expect(await readFile(reportPath, "utf8")).toBe(reportText);
    await writeFile(availableConfigPath, JSON.stringify(available));

    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("runId", "model", "provider", "systemPrompt", "condition"),
        async (field) => {
          await writeFile(
            resultsPath,
            `${JSON.stringify({ ...savedRow, [field]: field === "provider" ? "fixture" : "baseline" })}\n`,
          );
          await expect(reportDebuggingInvestigation(directory.path)).rejects.toThrow();
          expect(await readFile(reportPath, "utf8")).toBe(reportText);
        },
      ),
      { numRuns: 20 },
    );
  });

  it("reports Condition accuracy, actual Investigation calls, MCP errors, tokens, and comparisons", () => {
    const noMcpRows = rowsFor(
      "no-mcp",
      [
        [true, true],
        [true, true],
      ],
      [
        [false, false],
        [false, false],
      ],
    );
    const availableRows = rowsFor(
      "ultrathinking",
      [
        [true, true],
        [false, false],
      ],
      [
        [true, false],
        [true, true],
      ],
      { isErrorAt: "debug-b/1" },
    );
    const promptedRows = rowsFor(
      "ultrathinking",
      [
        [true, true],
        [true, false],
      ],
      [
        [true, true],
        [true, true],
      ],
      { isErrorAt: "debug-a/1" },
      true,
    );

    const report = buildDebuggingInvestigationReport({
      tasks,
      noMcpRows,
      availableRows,
      promptedRows,
      modelSlot: "gpt-6-luna-none",
      expectedRepeats: 2,
    });

    expect(report.arms["no-mcp"]).toMatchObject({
      correctTrials: 4,
      gradedTrials: 4,
      accuracy: 1,
      investigation: { calls: 0, trialsWithCall: 0, callRate: 0 },
      mcp: { calls: 0, isErrorResults: 0, isErrorRate: null },
    });
    expect(report.arms["investigation-available"]).toMatchObject({
      correctTrials: 2,
      gradedTrials: 4,
      accuracy: 0.5,
      investigation: { calls: 3, trialsWithCall: 3, callRate: 0.75 },
      mcp: { calls: 3, isErrorResults: 1, isErrorRate: 1 / 3 },
      tokens: {
        inputTokens: { observed: 400, requestsMissingValue: 0 },
        outputTokens: { observed: 40, requestsMissingValue: 0 },
        totalTokens: { observed: 440, requestsMissingValue: 0 },
      },
    });
    expect(report.arms["investigation-prompted"]).toMatchObject({
      correctTrials: 3,
      gradedTrials: 4,
      accuracy: 0.75,
      investigation: { calls: 4, trialsWithCall: 4, callRate: 1 },
      mcp: { calls: 4, isErrorResults: 1, isErrorRate: 0.25 },
    });
    expect(report.comparisons.availabilityVsNoMcp).toMatchObject({
      expectedTasks: 2,
      pairedTasks: 2,
      meanDifference: -0.5,
    });
    expect(report.comparisons.promptedVsNoMcp).toMatchObject({
      expectedTasks: 2,
      pairedTasks: 2,
      meanDifference: -0.25,
    });
    expect(report.exploratoryInterpretation).toMatchObject({ decision: "inconclusive" });
    expect(report.completeness).toMatchObject({ trialsComplete: true, tokenUsageComplete: true });
    const markdown = renderDebuggingInvestigationMarkdown(report);
    expect(markdown).toContain("This synthetic no-MCP comparison is exploratory under ADR 0002");
    expect(markdown).toContain("does not support a product claim");
    expect(markdown).toContain("## Results by Condition");
    expect(markdown).not.toMatch(/\barm\b/i);
  });

  it("keeps missing trials and incomplete token usage visible", () => {
    const noMcpRows = rowsFor(
      "no-mcp",
      [
        [true, true],
        [true, true],
      ],
      [
        [false, false],
        [false, false],
      ],
    );
    const availableRows = rowsFor(
      "ultrathinking",
      [
        [true, true],
        [true, true],
      ],
      [
        [false, false],
        [false, false],
      ],
    );
    const promptedRows = rowsFor(
      "ultrathinking",
      [
        [true, true],
        [true, true],
      ],
      [
        [true, true],
        [true, true],
      ],
      { missingUsageAt: "debug-a/1" },
      true,
    ).filter((row) => !(row.taskId === "debug-b" && row.repeat === 2));

    const report = buildDebuggingInvestigationReport({
      tasks,
      noMcpRows,
      availableRows,
      promptedRows,
      modelSlot: "gpt-6-luna-none",
      expectedRepeats: 2,
    });

    expect(report.arms["investigation-prompted"]).toMatchObject({
      missingTrials: 1,
      tokens: {
        inputTokens: { observed: 200, requestsMissingValue: 1 },
        totalTokens: { observed: 220, requestsMissingValue: 1 },
        incompleteUsageTrials: 1,
      },
    });
    expect(report.comparisons.promptedVsNoMcp).toMatchObject({
      pairedTasks: 1,
      missingRuns: 1,
    });
    expect(report.exploratoryInterpretation.decision).toBe("inconclusive");
    expect(report.completeness).toMatchObject({ trialsComplete: false, tokenUsageComplete: false });
  });

  it("keeps usage unknown for recovered trial attempts visible", () => {
    const noMcpRows = rowsFor(
      "no-mcp",
      [
        [true, true],
        [true, true],
      ],
      [
        [false, false],
        [false, false],
      ],
    );
    const availableRows = rowsFor(
      "ultrathinking",
      [
        [true, true],
        [true, true],
      ],
      [
        [false, false],
        [false, false],
      ],
    );
    const promptedRows = rowsFor(
      "ultrathinking",
      [
        [true, true],
        [true, true],
      ],
      [
        [true, true],
        [true, true],
      ],
      {},
      true,
    );

    const report = buildDebuggingInvestigationReport({
      tasks,
      noMcpRows,
      availableRows,
      promptedRows,
      modelSlot: "gpt-6-luna-none",
      expectedRepeats: 2,
      recoveryAttempts: [
        {
          runId: "available-run",
          failedTrialsWithoutRows: 1,
          savedRowsAtCheckpoint: 98,
          reportedInputTokensAtCheckpoint: 159_464,
          reportedOutputTokensAtCheckpoint: 5_917,
          failureDetail: null,
        },
        {
          runId: "prompted-run",
          failedTrialsWithoutRows: 1,
          savedRowsAtCheckpoint: 39,
          reportedInputTokensAtCheckpoint: 278_284,
          reportedOutputTokensAtCheckpoint: 11_022,
          failureDetail: "HTTP 504",
        },
      ],
    });

    expect(report.recovery).toMatchObject({
      failedTrialsWithoutRows: 2,
      trialsWithUnknownUsage: 2,
    });
    expect(report.completeness).toMatchObject({ trialsComplete: true, tokenUsageComplete: false });
    expect(renderDebuggingInvestigationMarkdown(report)).toContain(
      "Failed attempts without persisted rows: 2; token usage unknown for 2.",
    );
    expect(renderDebuggingInvestigationMarkdown(report)).toContain(
      "Recovery metadata file: provided.",
    );
  });

  it("accepts an omitted recovery file, reports its absence, and rejects invalid files", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "debugging-recovery-"));
    const recoveryPath = path.join(directory, "recovery.json");
    try {
      await expect(readRecoveryMetadata(recoveryPath)).resolves.toEqual({
        provided: false,
        attempts: [],
      });
      const report = buildDebuggingInvestigationReport({
        tasks,
        noMcpRows: rowsFor(
          "no-mcp",
          [
            [true, true],
            [true, true],
          ],
          [
            [false, false],
            [false, false],
          ],
        ),
        availableRows: rowsFor(
          "ultrathinking",
          [
            [true, true],
            [true, true],
          ],
          [
            [false, false],
            [false, false],
          ],
        ),
        promptedRows: rowsFor(
          "ultrathinking",
          [
            [true, true],
            [true, true],
          ],
          [
            [true, true],
            [true, true],
          ],
          {},
          true,
        ),
        modelSlot: "gpt-6-luna-none",
        expectedRepeats: 2,
      });
      expect(report.recovery.metadataProvided).toBe(false);
      expect(renderDebuggingInvestigationMarkdown(report)).toContain(
        "Recovery metadata file: not provided.",
      );

      await writeFile(recoveryPath, "not json");
      await expect(readRecoveryMetadata(recoveryPath)).rejects.toThrow();
      await writeFile(recoveryPath, JSON.stringify({ attempts: [{ runId: "invalid" }] }));
      await expect(readRecoveryMetadata(recoveryPath)).rejects.toThrow();
      await writeFile(recoveryPath, JSON.stringify({ version: 1, attempts: [] }));
      await expect(readRecoveryMetadata(recoveryPath)).resolves.toEqual({
        provided: true,
        attempts: [],
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("labels an exploratory positive signal only when the fully-used paired interval is above zero", () => {
    const noMcpRows = rowsFor(
      "no-mcp",
      [
        [false, false],
        [false, false],
      ],
      [
        [false, false],
        [false, false],
      ],
    );
    const availableRows = rowsFor(
      "ultrathinking",
      [
        [false, false],
        [false, false],
      ],
      [
        [false, false],
        [false, false],
      ],
    );
    const promptedRows = rowsFor(
      "ultrathinking",
      [
        [true, true],
        [true, true],
      ],
      [
        [true, true],
        [true, true],
      ],
      {},
      true,
    );

    const report = buildDebuggingInvestigationReport({
      tasks,
      noMcpRows,
      availableRows,
      promptedRows,
      modelSlot: "gpt-6-luna-none",
      expectedRepeats: 2,
    });

    expect(report.comparisons.promptedUsedVsNoMcp).toMatchObject({
      expectedTasks: 2,
      pairedTasks: 2,
      meanDifference: 1,
      confidenceInterval95: { lower: 1, upper: 1 },
    });
    expect(report.comparisonScope).toBe("exploratory-synthetic-no-mcp");
    expect(report.exploratoryInterpretation).toMatchObject({
      decision: "positive-signal",
      pairedTasks: 2,
    });
  });
});
