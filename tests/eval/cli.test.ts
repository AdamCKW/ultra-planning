import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { runEvaluationCommand } from "../../eval/cli.js";
import { parseJsonLines } from "../../eval/shared/json.js";
import { evalRunResultSchema } from "../../eval/shared/schema.js";

import { evaluationConfig, fixtureSlot } from "./support/records.js";
import { createTempDirectory } from "./support/temp-directory.js";

describe("evaluation CLI task-to-result path", () => {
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
});
