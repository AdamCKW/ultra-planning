import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vite-plus/test";

import { runEvaluationCommand } from "../../../eval/cli.js";
import { readEvaluationConfig } from "../../../eval/run/config.js";
import { parseJsonLines } from "../../../eval/shared/json.js";
import { BASELINE_TOOL_NAME, evalRunResultSchema } from "../../../eval/shared/schema.js";
import { INVESTIGATION_TOOL_NAME } from "../../../src/mcp/investigation.js";
import { createTempDirectory } from "../support/temp-directory.js";

it("records Investigation calls and token usage separately in the offline debugging run", async () => {
  await using directory = await createTempDirectory();
  const caseDirectory = fileURLToPath(new URL("../../../eval/debugging/", import.meta.url));
  const config = await readEvaluationConfig(path.join(caseDirectory, "run.json"));
  const configPath = path.join(directory.path, "run.json");
  const resultsPath = path.join(directory.path, "results.jsonl");
  await writeFile(
    configPath,
    JSON.stringify({
      ...config,
      taskFile: path.resolve(caseDirectory, config.taskFile),
      ledgerPath: path.join(directory.path, "ledger.json"),
      resultsPath,
    }),
  );

  const summary = await runEvaluationCommand(["--config", configPath, "--fixture"]);
  const rows = parseJsonLines(await readFile(resultsPath, "utf8"), evalRunResultSchema, "results");
  const expectedCalls = new Map<string, string[]>([
    ["no-mcp", []],
    ["baseline", [BASELINE_TOOL_NAME]],
    ["ultrathinking", [INVESTIGATION_TOOL_NAME]],
  ]);
  expect(summary).toMatchObject({ rows: 12, completed: 12, failed: 0, incorrect: 0 });
  expect(rows).toHaveLength(12);
  for (const row of rows) {
    const calls = row.steps.flatMap((step) => step.toolCalls);
    expect(calls.map((call) => call.name)).toEqual(expectedCalls.get(row.condition));
    expect(row.toolCallCount).toBe(calls.length);
    expect(calls[0]?.input ?? {}).toMatchObject(
      row.condition === "ultrathinking" ? { action: "open" } : {},
    );
    expect(row.steps).toHaveLength(calls.length + 1);
    for (const step of row.steps) {
      expect(step.usage).toMatchObject({ inputTokens: 12, outputTokens: 5 });
    }
  }
  expect(summary).toMatchObject({ inputTokens: 240, outputTokens: 100 });
});
