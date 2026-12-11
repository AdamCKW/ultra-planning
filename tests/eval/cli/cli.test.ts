import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { runEvaluationCommand, shouldPersistResultRow } from "../../../eval/cli.js";
import { jsonObjectSchema, parseJsonLines } from "../../../eval/shared/json.js";
import { evalRunResultSchema } from "../../../eval/shared/schema.js";
import { evaluationConfig, fixtureSlot, runRow } from "../support/records.js";
import { createTempDirectory } from "../support/temp-directory.js";

describe("evaluation CLI task-to-result path", () => {
  it("leaves transient ChatGPT plan failures unsaved so resume can retry them", () => {
    const failedPlanRow = runRow({
      provider: "openai-chatgpt-plan",
      status: "failed",
      answer: null,
      correct: null,
      error: "Temporary provider failure",
      errorKind: "Error",
    });

    expect(shouldPersistResultRow("chatgpt-plan", failedPlanRow)).toBe(false);
    expect(
      shouldPersistResultRow("chatgpt-plan", {
        ...failedPlanRow,
        errorKind: "ProviderPolicyBlock",
      }),
    ).toBe(true);
    expect(shouldPersistResultRow("fixture", failedPlanRow)).toBe(true);
    expect(shouldPersistResultRow("chatgpt-plan", { ...failedPlanRow, status: "completed" })).toBe(
      true,
    );
  });

  it("requires explicit plan mode before a ChatGPT plan slot can start", async () => {
    await using directory = await createTempDirectory();
    const configPath = path.join(directory.path, "run.json");
    const config = evaluationConfig({
      models: [
        {
          id: "luna-plan",
          provider: "openai-chatgpt-plan",
          model: "gpt-6-luna",
          reasoningEffort: "none",
          repeats: 1,
        },
      ],
    });
    await writeFile(configPath, JSON.stringify(config));

    await expect(runEvaluationCommand(["--config", configPath, "--execute"])).rejects.toThrow(
      "ChatGPT plan slots require --chatgpt-plan.",
    );
  });

  it("runs mechanics fixtures and writes a redacted manifest, JSONL results, and durable summary", async () => {
    await using directory = await createTempDirectory();
    const configPath = path.join(directory.path, "run.json");
    const taskPath = path.join(directory.path, "tasks.jsonl");
    const resultsPath = path.join(directory.path, "results.jsonl");
    const ledgerPath = path.join(directory.path, "budget.json");
    const config = evaluationConfig({
      runId: "cli-fixture-run",
      models: [
        {
          ...fixtureSlot,
          repeats: 1,
          providerOptions: {
            openai: {
              reasoningEffort: "low",
              authorization: "mechanics-only-secret-marker",
            },
          },
        },
      ],
      taskFile: taskPath,
      ledgerPath,
      resultsPath,
    });

    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
    await writeFile(
      taskPath,
      '{"id":"cli-math-1","category":"math","prompt":"What is 2 + 2?","expectedAnswer":"4"}\n',
    );

    const summary = await runEvaluationCommand(["--config", configPath, "--fixture"]);
    const results = parseJsonLines(
      await readFile(resultsPath, "utf8"),
      evalRunResultSchema,
      "fixture results",
    );
    const manifestText = await readFile(`${resultsPath}.manifest.json`, "utf8");
    const persistedSummary = z
      .object({ rows: z.number() })
      .parse(JSON.parse(await readFile(`${resultsPath}.summary.json`, "utf8")));
    const ledger = z
      .object({ spentUsd: z.number() })
      .parse(JSON.parse(await readFile(ledgerPath, "utf8")));
    const manifestSchema = z.object({
      executionMode: z.literal("fixture"),
      fixtureMechanicsOnly: z.literal(true),
      taskCount: z.literal(1),
      tasksSha256: z.string().length(64),
    });
    manifestSchema.parse(JSON.parse(manifestText));

    expect(summary).toMatchObject({
      rows: 3,
      completed: 3,
      failed: 0,
      incorrect: 0,
      markedNudges: 1,
    });
    expect(summary.toolCallRate).toBeCloseTo(2 / 3);
    expect(results.map(({ condition, taskId, status }) => ({ condition, taskId, status }))).toEqual(
      [
        { condition: "no-mcp", taskId: "cli-math-1", status: "completed" },
        { condition: "baseline", taskId: "cli-math-1", status: "completed" },
        { condition: "ultrathinking", taskId: "cli-math-1", status: "completed" },
      ],
    );
    expect(persistedSummary.rows).toBe(3);
    expect(ledger.spentUsd).toBe(0);
    expect(manifestText).toContain('"reasoningEffort": "low"');
    expect(manifestText).toContain('"authorization": "[REDACTED]"');
    expect(manifestText).not.toContain("mechanics-only-secret-marker");
  });

  it("resumes a partial legacy result file without rewriting its saved row", async () => {
    await using directory = await createTempDirectory();
    const configPath = path.join(directory.path, "run.json");
    const taskPath = path.join(directory.path, "tasks.jsonl");
    const resultsPath = path.join(directory.path, "results.jsonl");
    const config = evaluationConfig({
      models: [{ ...fixtureSlot, repeats: 1 }],
      taskFile: taskPath,
      ledgerPath: path.join(directory.path, "budget.json"),
      resultsPath,
    });
    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
    await writeFile(
      taskPath,
      '{"id":"resume-math-1","category":"math","prompt":"What is 2 + 2?","expectedAnswer":"4"}\n',
    );

    await runEvaluationCommand(["--config", configPath, "--fixture"]);
    const rows = (await readFile(resultsPath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => jsonObjectSchema.parse(JSON.parse(line)));
    const first = rows[0];
    if (first === undefined) throw new Error("Expected the initial result row.");
    const {
      toolDefinitionTokens: _tokens,
      toolDefinitionsSha256: _hash,
      toolDefinitionBasis: _basis,
      isErrorCount: _errors,
      ...legacy
    } = first;
    const savedSteps = legacy["steps"];
    if (!Array.isArray(savedSteps)) throw new Error("Expected saved steps.");
    legacy["steps"] = savedSteps.map((savedStep) => {
      if (savedStep === null || typeof savedStep !== "object" || Array.isArray(savedStep)) {
        throw new Error("Expected a saved step object.");
      }
      const {
        toolDefinitionTokens: _stepTokens,
        toolDefinitionsSha256: _stepHash,
        toolDefinitionBasis: _stepBasis,
        isErrorCount: _stepErrors,
        ...legacyStep
      } = savedStep;
      return legacyStep;
    });
    const legacyLine = JSON.stringify(legacy);
    await writeFile(resultsPath, `${legacyLine}\n`);

    await runEvaluationCommand(["--config", configPath, "--fixture", "--resume"]);

    const resultLines = (await readFile(resultsPath, "utf8")).trim().split("\n");
    const resumed = parseJsonLines(
      await readFile(resultsPath, "utf8"),
      evalRunResultSchema,
      "resumed results",
    );
    expect(resultLines[0]).toBe(legacyLine);
    expect(resumed).toHaveLength(3);
    expect(resumed[0]).toMatchObject({
      toolDefinitionTokens: null,
      toolDefinitionsSha256: null,
      isErrorCount: null,
      steps: [
        {
          toolDefinitionTokens: null,
          toolDefinitionsSha256: null,
          toolDefinitionBasis: null,
          isErrorCount: null,
        },
      ],
    });
    expect(resumed.slice(1).every((row) => row.toolDefinitionsSha256 !== null)).toBe(true);
  });

  it("rejects resuming a result manifest from a different integration revision", async () => {
    await using directory = await createTempDirectory();
    const configPath = path.join(directory.path, "run.json");
    const taskPath = path.join(directory.path, "tasks.jsonl");
    const resultsPath = path.join(directory.path, "results.jsonl");
    const config = evaluationConfig({
      models: [{ ...fixtureSlot, repeats: 1 }],
      taskFile: taskPath,
      ledgerPath: path.join(directory.path, "budget.json"),
      resultsPath,
    });
    await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
    await writeFile(
      taskPath,
      '{"id":"resume-revision-1","category":"math","prompt":"What is 2 + 2?","expectedAnswer":"4"}\n',
    );

    await runEvaluationCommand(["--config", configPath, "--fixture"]);
    const manifestPath = `${resultsPath}.manifest.json`;
    const manifest = jsonObjectSchema.parse(JSON.parse(await readFile(manifestPath, "utf8")));
    manifest["integrationCommit"] = "0".repeat(40);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

    await expect(
      runEvaluationCommand(["--config", configPath, "--fixture", "--resume"]),
    ).rejects.toThrow("Cannot resume after changing the run manifest.");
  });
});
