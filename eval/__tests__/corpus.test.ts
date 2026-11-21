import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  CORPUS_SOURCES,
  createFrozenAnalysisManifest,
  selectEasyTasks,
  selectGsm8kPlatinumFlaggedTasks,
  selectLocalMathSubstitutionTasks,
  selectPilotFilteredTasks,
  readCorpusCandidates,
  validateSourceArtifact,
} from "../corpus.js";

import { corpusCandidate, runRow } from "./records.js";

import type { SourceArtifact } from "../corpus.js";
import type { EvalRunResult } from "../types.js";

function pilotRow(taskId: string, repeat: number, isCorrect: boolean): EvalRunResult {
  return runRow({ runId: "pilot-fixture", phase: "pilot", taskId, repeat, correct: isCorrect });
}

describe("corpus provenance and selection", () => {
  it("accepts a pinned, hash-verified, licensed source artifact", () => {
    const contents = Buffer.from("synthetic fixture source\n", "utf8");
    const artifact: SourceArtifact = {
      sourceId: "gsm8k-easy",
      revision: "a".repeat(40),
      sha256: createHash("sha256").update(contents).digest("hex"),
      licenseId: "MIT",
      attribution: CORPUS_SOURCES["gsm8k-easy"].attribution,
      localPath: "/tmp/fixture.jsonl",
    };

    expect(() => validateSourceArtifact(artifact, contents)).not.toThrow();
  });

  it("imports candidates only after hashing the external artifact bytes and checking source categories", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "ultrathinking-corpus-"));
    const localPath = path.join(directory, "source.jsonl");
    const contents = Buffer.from(
      `${JSON.stringify({
        id: "fixture-bbeh-1",
        sourceTaskId: "fixture-task-1",
        category: "logic",
        prompt: "Synthetic fixture prompt.",
        expectedAnswer: "A",
      })}\n`,
      "utf8",
    );
    const artifact: SourceArtifact = {
      sourceId: "bbeh-mini",
      revision: "c".repeat(40),
      sha256: createHash("sha256").update(contents).digest("hex"),
      licenseId: "CC-BY-4.0",
      attribution: "Google DeepMind BBEH and cited underlying task sources.",
      localPath,
    };

    try {
      await writeFile(localPath, contents);
      await expect(readCorpusCandidates([artifact])).resolves.toMatchObject([
        {
          id: "fixture-bbeh-1",
          sourceId: "bbeh-mini",
          sourceRevision: "c".repeat(40),
          artifactSha256: artifact.sha256,
        },
      ]);
      const wrongCategoryContents = Buffer.from(
        `${JSON.stringify({
          id: "wrong-category",
          sourceTaskId: "fixture-task-2",
          category: "math",
          prompt: "Synthetic fixture prompt.",
          expectedAnswer: "A",
        })}\n`,
        "utf8",
      );
      await writeFile(localPath, wrongCategoryContents);
      await expect(
        readCorpusCandidates([
          {
            ...artifact,
            sha256: createHash("sha256").update(wrongCategoryContents).digest("hex"),
          },
        ]),
      ).rejects.toThrow(/category/i);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects floating revisions, hash mismatches, and unresolved contest-content rights", () => {
    const artifact: SourceArtifact = {
      sourceId: "aime-2026",
      revision: "main",
      sha256: "b".repeat(64),
      licenseId: "CC-BY-NC-SA-4.0",
      attribution: "MathArena AIME 2026",
      localPath: "/tmp/aime.jsonl",
      rightsConfirmed: false,
    };

    expect(() => validateSourceArtifact(artifact, Buffer.from("fixture"))).toThrow(/revision/i);
    expect(() =>
      validateSourceArtifact({ ...artifact, revision: "a".repeat(40) }, Buffer.from("fixture")),
    ).toThrow(/hash/i);
    expect(() =>
      validateSourceArtifact(
        {
          ...artifact,
          revision: "a".repeat(40),
          sha256: createHash("sha256").update("fixture").digest("hex"),
          attribution: "MathArena AIME 2026; original MAA problem rights must be confirmed.",
        },
        Buffer.from("fixture"),
      ),
    ).toThrow(/rights/i);
  });

  it("selects only mixed-outcome K=2 no-MCP pilot tasks", () => {
    const candidates = [
      corpusCandidate("math-01", "aime-2026"),
      corpusCandidate("math-02", "aime-2026"),
      corpusCandidate("logic-01", "bbeh-mini"),
    ];
    const pilotRows = [
      pilotRow("math-01", 1, true),
      pilotRow("math-01", 2, false),
      pilotRow("math-02", 1, true),
      pilotRow("math-02", 2, true),
      { ...pilotRow("logic-01", 1, true), category: "logic" },
      { ...pilotRow("logic-01", 2, false), category: "logic" },
    ];
    const noise = [
      { ...pilotRow("math-01", 1, false), runId: "scored-noise", phase: "scored" as const },
      { ...pilotRow("math-01", 2, true), condition: "ultrathinking" as const },
    ];
    const selection = selectPilotFilteredTasks(candidates, [...pilotRows, ...noise], {
      seed: "freeze-1",
      pilotRunId: "pilot-fixture",
      categories: ["math", "logic"],
      targetPerCategory: 1,
    });

    expect(selection.shortfalls).toEqual([]);
    expect(
      selection.selectedTasks
        .map((task) => task.id)
        .toSorted((left, right) => left.localeCompare(right)),
    ).toEqual(["logic-01", "math-01"]);
  });

  it("refuses to reuse a pilot or tuning run id as scored evidence", () => {
    const candidates = [corpusCandidate("math-01", "aime-2026")];
    const freeze = (runId: string): void => {
      createFrozenAnalysisManifest({
        runId,
        seed: "freeze-1",
        candidateTasks: candidates,
        selectedTasks: candidates,
        pilotRunIds: ["pilot-fixture"],
        tuningRunIds: ["tuning-fixture"],
      });
    };

    expect(() => {
      freeze("pilot-fixture");
    }).toThrow(/cannot be reused/);
    expect(() => {
      freeze("tuning-fixture");
    }).toThrow(/cannot be reused/);
    expect(() => {
      freeze("scored-1");
    }).not.toThrow();
  });

  it("reports category shortfalls instead of silently filling from non-mixed tasks", () => {
    const candidates = [corpusCandidate("math-01", "aime-2026")];
    const result = selectPilotFilteredTasks(
      candidates,
      [pilotRow("math-01", 1, true), pilotRow("math-01", 2, true)],
      {
        seed: "seed",
        pilotRunId: "pilot-fixture",
        targetPerCategory: 1,
        categories: ["math"],
      },
    );

    expect(result.selectedTasks).toEqual([]);
    expect(result.shortfalls).toEqual([{ category: "math", required: 1, available: 0 }]);
  });

  it("selects only verified/revised GSM8K-Platinum tasks and GSM8K easy tasks", () => {
    const platinum = [
      corpusCandidate("gsm-p-1", "gsm8k-platinum-flagged", { cleaningStatus: "verified" }),
      corpusCandidate("gsm-p-2", "gsm8k-platinum-flagged", { cleaningStatus: "revised" }),
      corpusCandidate("gsm-p-3", "gsm8k-platinum-flagged", { cleaningStatus: "consensus" }),
    ];
    const easy = [
      ...Array.from({ length: 39 }, (_, index) =>
        corpusCandidate(`easy-${String(index)}`, "gsm8k-easy"),
      ),
      corpusCandidate("other-easy", "optimal-thinking-bench-easy"),
    ];

    expect(selectGsm8kPlatinumFlaggedTasks(platinum).map((task) => task.id)).toEqual([
      "gsm-p-1",
      "gsm-p-2",
    ]);
    const localMath = selectLocalMathSubstitutionTasks(platinum, { seed: "local-math-v1" });
    expect(
      localMath.map((task) => task.id).toSorted((left, right) => left.localeCompare(right)),
    ).toEqual(["gsm-p-1", "gsm-p-2"]);
    expect(
      selectLocalMathSubstitutionTasks(platinum, { seed: "local-math-v1", targetCount: 1 }),
    ).toHaveLength(1);

    const easySelection = selectEasyTasks(easy, { seed: "easy-v1" });
    expect(easySelection.selectedTasks.every((task) => task.sourceId === "gsm8k-easy")).toBe(true);
    expect(easySelection).toMatchObject({ selected: 39, shortfall: 1 });
  });
});
