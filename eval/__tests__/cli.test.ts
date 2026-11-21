import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { runEvaluationCommand } from "../cli.js";

import { evaluationConfig, fixtureSlot } from "./records.js";

describe("evaluation CLI task-to-result path", () => {
  it("runs mechanics fixtures and writes a redacted manifest, JSONL results, and durable summary", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "ultrathinking-eval-cli-"));
    const configPath = path.join(directory, "run.json");
    const taskPath = path.join(directory, "tasks.jsonl");
    const resultsPath = path.join(directory, "results.jsonl");
    const ledgerPath = path.join(directory, "budget.json");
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

    try {
      await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);
      await writeFile(
        taskPath,
        '{"id":"cli-math-1","category":"math","prompt":"What is 2 + 2?","expectedAnswer":"4"}\n',
      );

      const summary = await runEvaluationCommand(["--config", configPath, "--fixture"]);
      const results = await readFile(resultsPath, "utf8");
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
      expect(results.split(/\r?\n/).filter((line) => line.length > 0)).toHaveLength(3);
      expect(results).toContain('"condition":"no-mcp"');
      expect(results).toContain('"condition":"baseline"');
      expect(results).toContain('"condition":"ultrathinking"');
      expect(persistedSummary.rows).toBe(3);
      expect(ledger.spentUsd).toBe(0);
      expect(manifestText).toContain('"reasoningEffort": "low"');
      expect(manifestText).toContain('"authorization": "[REDACTED]"');
      expect(manifestText).not.toContain("mechanics-only-secret-marker");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
