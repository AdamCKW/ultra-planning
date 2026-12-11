import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  buildDebuggingInvestigationReport,
  readRecoveryMetadata,
  renderDebuggingInvestigationMarkdown,
} from "../../../eval/luna/debugging-report.js";
import { runRow } from "../support/records.js";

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
