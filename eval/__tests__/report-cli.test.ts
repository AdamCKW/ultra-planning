import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { CORPUS_SOURCES } from "../corpus.js";
import { jsonObjectSchema } from "../json.js";
import { runReportCommand } from "../report-cli.js";
import { sha256 } from "../utilities.js";

import { frozenFixtureManifest, manifestRows } from "./records.js";

import type { SourceArtifact } from "../corpus.js";

describe("frozen analysis report CLI", () => {
  it("reloads hash-verified local corpus artifacts, grades result rows, and binds the report to the frozen SHA", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "ultrathinking-report-"));
    const scoredTask = {
      id: "synthetic-math-1",
      sourceTaskId: "local-math-1",
      category: "math" as const,
      prompt: "Synthetic arithmetic task: 2 + 2?",
      expectedAnswer: "4",
      graderId: "aime-integer-v1" as const,
    };
    const easyTask = {
      id: "synthetic-easy-1",
      sourceTaskId: "local-easy-1",
      category: "easy" as const,
      prompt: "Synthetic easy task: 3 + 2?",
      expectedAnswer: "5",
      graderId: "numeric-exact-v1" as const,
    };
    const scoredContents = Buffer.from(`${JSON.stringify(scoredTask)}\n`, "utf8");
    const easyContents = Buffer.from(`${JSON.stringify(easyTask)}\n`, "utf8");
    const scoredArtifactPath = path.join(directory, "synthetic-math.jsonl");
    const easyArtifactPath = path.join(directory, "synthetic-easy.jsonl");
    const scoredArtifact: SourceArtifact = {
      sourceId: "aime-2026",
      revision: "a".repeat(40),
      sha256: sha256(scoredContents),
      licenseId: CORPUS_SOURCES["aime-2026"].licenseId,
      attribution: CORPUS_SOURCES["aime-2026"].attribution,
      localPath: scoredArtifactPath,
      rightsConfirmed: true,
    };
    const easyArtifact: SourceArtifact = {
      sourceId: "gsm8k-easy",
      revision: "b".repeat(40),
      sha256: sha256(easyContents),
      licenseId: CORPUS_SOURCES["gsm8k-easy"].licenseId,
      attribution: CORPUS_SOURCES["gsm8k-easy"].attribution,
      localPath: easyArtifactPath,
    };
    const scoredRowsPath = path.join(directory, "scored-results.jsonl");
    const easyRowsPath = path.join(directory, "easy-results.jsonl");
    const manifestPath = path.join(directory, "frozen.json");
    const scoredRunManifestPath = path.join(directory, "scored-run.json");
    const easyRunManifestPath = path.join(directory, "easy-run.json");
    const reportPath = path.join(directory, "report.json");
    const gradedRowsPath = path.join(directory, "graded-results.jsonl");
    const configPath = path.join(directory, "analysis.json");

    const scoredCandidate = {
      ...scoredTask,
      sourceId: "aime-2026" as const,
      sourceRevision: scoredArtifact.revision,
      artifactSha256: scoredArtifact.sha256,
      licenseId: scoredArtifact.licenseId,
      attribution: scoredArtifact.attribution,
      rightsConfirmed: true,
    };
    const easyCandidate = {
      ...easyTask,
      sourceId: "gsm8k-easy" as const,
      sourceRevision: easyArtifact.revision,
      artifactSha256: easyArtifact.sha256,
      licenseId: easyArtifact.licenseId,
      attribution: easyArtifact.attribution,
    };
    const frozen = frozenFixtureManifest("scored-run", [scoredCandidate], [easyCandidate]);
    const rows = manifestRows(frozen, [scoredCandidate, easyCandidate], () => true);
    const [firstScored, ...otherScored] = rows.scoredRows;
    if (firstScored === undefined) throw new Error("Fixture must produce scored rows.");
    const scoredRows = [{ ...firstScored, answer: "5", correct: true }, ...otherScored];
    const { easyRows } = rows;

    try {
      await Promise.all([
        writeFile(scoredArtifactPath, scoredContents),
        writeFile(easyArtifactPath, easyContents),
        writeFile(scoredRowsPath, `${scoredRows.map((row) => JSON.stringify(row)).join("\n")}\n`),
        writeFile(easyRowsPath, `${easyRows.map((row) => JSON.stringify(row)).join("\n")}\n`),
        writeFile(manifestPath, `${JSON.stringify(frozen, null, 2)}\n`),
        writeFile(
          scoredRunManifestPath,
          JSON.stringify({
            config: {
              runId: "scored-run",
              phase: "scored",
              models: [
                { id: "api-a", repeats: 2 },
                { id: "api-b", repeats: 2 },
                { id: "reasoning", repeats: 1 },
              ],
            },
          }),
        ),
        writeFile(
          easyRunManifestPath,
          JSON.stringify({
            config: {
              runId: frozen.easyRunId,
              phase: "easy",
              models: [
                { id: "api-a", repeats: 1 },
                { id: "api-b", repeats: 1 },
              ],
            },
          }),
        ),
        writeFile(
          configPath,
          JSON.stringify({
            version: 1,
            frozenManifestPath: "frozen.json",
            sourceArtifacts: [
              { ...scoredArtifact, localPath: "synthetic-math.jsonl" },
              { ...easyArtifact, localPath: "synthetic-easy.jsonl" },
            ],
            scoredRunManifestPath: "scored-run.json",
            easyRunManifestPath: "easy-run.json",
            scoredRowsPath: "scored-results.jsonl",
            easyRowsPath: "easy-results.jsonl",
            reportPath: "report.json",
            gradedRowsPath: "graded-results.jsonl",
          }),
        ),
      ]);

      const summary = await runReportCommand(["--config", configPath]);
      const report = jsonObjectSchema.parse(JSON.parse(await readFile(reportPath, "utf8")));
      const gradedRows = await readFile(gradedRowsPath, "utf8");
      const easyTaskChecks = report["easyTaskChecks"];
      if (!Array.isArray(easyTaskChecks))
        throw new TypeError("Report must contain easy-task checks.");

      expect(summary).toMatchObject({
        overallStatus: "inconclusive",
        gradedRows: scoredRows.length + easyRows.length,
        ungradedRows: 0,
        failedRows: 0,
        incorrectRows: 1,
        absentRows: 0,
      });
      expect(report["frozenManifestSha256"]).toBe(frozen.sha256);
      expect(easyTaskChecks).toHaveLength(2);
      expect(easyTaskChecks.map((check) => jsonObjectSchema.parse(check)["status"])).toEqual([
        "passed",
        "passed",
      ]);
      expect(gradedRows.split("\n", 1)[0]).toContain('"correct":false');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
