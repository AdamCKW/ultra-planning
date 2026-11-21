import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { BBEH_EVALUATOR_REVISION } from "./graders.js";
import { parseJsonLines } from "./json.js";
import { evalTaskSchema, graderIdSchema } from "./types.js";
import { compareStrings, sha256 } from "./utilities.js";

import type { JsonValue } from "./json.js";
import type { EvalRunResult } from "./types.js";

const CORPUS_CATEGORIES = ["math", "logic", "planning", "code", "easy"] as const;
const categorySchema = z.enum(CORPUS_CATEGORIES);
export type CorpusCategory = z.infer<typeof categorySchema>;
const SCORED_CATEGORIES: readonly CorpusCategory[] = ["math", "logic", "planning", "code"];

interface CorpusSourceDefinition {
  title: string;
  url: string;
  licenseId: string;
  additionalLicenseIds?: readonly string[];
  attribution: string;
  category: CorpusCategory;
  redistribution: "allowed-with-attribution" | "external-only" | "noncommercial-review-required";
  rightsConfirmationRequired: boolean;
  referenceCandidateCount?: number;
  graderRevision?: string;
  notes: string;
}

const sources = {
  "aime-2025": {
    title: "MathArena AIME 2025",
    url: "https://huggingface.co/datasets/MathArena/aime_2025",
    licenseId: "CC-BY-NC-SA-4.0",
    attribution: "MathArena AIME 2025; original MAA problem rights must be confirmed.",
    category: "math",
    redistribution: "external-only",
    rightsConfirmationRequired: true,
    notes: "Do not commit problem text. Pin the dataset commit and exact problem ids.",
  },
  "aime-2026": {
    title: "MathArena AIME 2026",
    url: "https://huggingface.co/datasets/MathArena/aime_2026",
    licenseId: "CC-BY-NC-SA-4.0",
    attribution: "MathArena AIME 2026; original MAA problem rights must be confirmed.",
    category: "math",
    redistribution: "external-only",
    rightsConfirmationRequired: true,
    referenceCandidateCount: 30,
    notes: "Do not commit problem text. Pin the dataset commit and exact problem ids.",
  },
  "hmmt-feb-2026": {
    title: "MathArena HMMT February 2026",
    url: "https://huggingface.co/datasets/MathArena/hmmt_feb_2026",
    licenseId: "CC-BY-NC-SA-4.0",
    attribution: "MathArena HMMT February 2026; original HMMT problem rights must be confirmed.",
    category: "math",
    redistribution: "external-only",
    rightsConfirmationRequired: true,
    referenceCandidateCount: 33,
    notes: "Use only explicitly supported answer forms; do not commit problem text.",
  },
  "bbeh-mini": {
    title: "Big Bench Extra Hard mini",
    url: "https://github.com/google-deepmind/bbeh",
    licenseId: "CC-BY-4.0",
    attribution: "Google DeepMind BBEH and cited underlying task sources.",
    category: "logic",
    redistribution: "allowed-with-attribution",
    rightsConfirmationRequired: false,
    referenceCandidateCount: 460,
    graderRevision: `google-deepmind/bbeh@${BBEH_EVALUATOR_REVISION}:bbeh/evaluate.py`,
    notes:
      "Use the faithful local port of the official matcher at graderRevision; software Apache-2.0 and benchmark data CC BY 4.0.",
  },
  "natural-plan-calendar": {
    title: "NATURAL PLAN calendar scheduling",
    url: "https://github.com/google-deepmind/natural-plan",
    licenseId: "CC-BY-4.0",
    attribution: "Google DeepMind NATURAL PLAN.",
    category: "planning",
    redistribution: "allowed-with-attribution",
    rightsConfirmationRequired: false,
    notes: "Recheck selected gold slots and retain the source grader's exact-match limitation.",
  },
  "natural-plan-meeting": {
    title: "NATURAL PLAN meeting planning",
    url: "https://github.com/google-deepmind/natural-plan",
    licenseId: "CC-BY-4.0",
    attribution: "Google DeepMind NATURAL PLAN.",
    category: "planning",
    redistribution: "allowed-with-attribution",
    rightsConfirmationRequired: false,
    notes: "Pin the source validator and verify selected golden meeting counts.",
  },
  "livecodebench-v6": {
    title: "LiveCodeBench release_v6 code generation",
    url: "https://github.com/LiveCodeBench/LiveCodeBench",
    licenseId: "contest-content-rights-unresolved",
    attribution: "LiveCodeBench plus original contest/platform sources.",
    category: "code",
    redistribution: "external-only",
    rightsConfirmationRequired: true,
    referenceCandidateCount: 1055,
    notes:
      "The repository's MIT software license does not establish rights to contest prompts/tests.",
  },
  "gsm8k-platinum-flagged": {
    title: "GSM8K-Platinum verified/revised test annotations",
    url: "https://huggingface.co/datasets/madrylab/gsm8k-platinum",
    licenseId: "MIT",
    additionalLicenseIds: ["CC-BY-SA-4.0"],
    attribution: "OpenAI GSM8K plus GSM8K-Platinum annotation authors.",
    category: "math",
    redistribution: "allowed-with-attribution",
    rightsConfirmationRequired: false,
    referenceCandidateCount: 109,
    notes: "Flagged means cleaning_status is verified or revised; annotation metadata is CC BY-SA.",
  },
  "gsm8k-easy": {
    title: "GSM8K test split, easy-task fallback",
    url: "https://huggingface.co/datasets/openai/gsm8k",
    licenseId: "MIT",
    attribution: "OpenAI GSM8K.",
    category: "easy",
    redistribution: "allowed-with-attribution",
    rightsConfirmationRequired: false,
    referenceCandidateCount: 1319,
    notes: "Pin the dataset commit and use only the test split.",
  },
  "optimal-thinking-bench-easy": {
    title: "OptimalThinkingBench overthinking subset",
    url: "https://huggingface.co/datasets/facebook/optimal_thinking_bench",
    licenseId: "CC-BY-NC-4.0-research-license",
    attribution: "OptimalThinkingBench project and dataset authors.",
    category: "easy",
    redistribution: "noncommercial-review-required",
    rightsConfirmationRequired: true,
    notes: "Use only if the planned evaluation fits the research/noncommercial license.",
  },
} satisfies Record<string, CorpusSourceDefinition>;

export type CorpusSourceId = keyof typeof sources;
export const CORPUS_SOURCES: Readonly<Record<CorpusSourceId, CorpusSourceDefinition>> = sources;

const sourceIdSchema = z.custom<CorpusSourceId>(
  (value) => typeof value === "string" && Object.hasOwn(CORPUS_SOURCES, value),
  "Unknown corpus source id.",
);

export const FROZEN_POLICY = {
  targetPerCategory: 40,
  localMathTaskCount: 40,
  easyTaskCount: 40,
  pilotRepeats: 2,
  easyRepeats: 1,
  alpha: 0.05,
  power: 0.8,
  maximumMargin: 0.1,
  easyMaximumToolCallRate: 0.2,
  easyMaximumMedianTokenRatio: 1.5,
  easyModelSlotCount: 2,
  reasoningRepeats: 1,
  nonReasoningRepeats: 2,
} as const;

export const POLICY_RULES = {
  selectionRule: "deterministic SHA-256 order after no-MCP K=2 mixed-outcome filtering",
  pilotCondition: "no-mcp",
  pilotRepeats: FROZEN_POLICY.pilotRepeats,
  easyRepeats: FROZEN_POLICY.easyRepeats,
  localMathSubstitution: "GSM8K-Platinum cleaning_status verified or revised; math category only",
  easyMaximumToolCallRate: FROZEN_POLICY.easyMaximumToolCallRate,
  easyMaximumMedianTokenRatio: FROZEN_POLICY.easyMaximumMedianTokenRatio,
  easyMostlySkippedThreshold: "at most 8 of 40 ultrathinking runs call a tool (20%)",
  confidenceIntervals: "paired task-cluster mean differences; normal-approximation 95% intervals",
  superiorityRule: "one-sided alpha 0.05; lower confidence bound must exceed zero",
  nonInferiorityRule:
    "one-sided alpha 0.05; lower confidence bound must exceed negative pilot-derived margin",
  nonInferiorityMarginMethod:
    "min(0.10, (z_0.95 + z_0.80) * sqrt(2*p*(1-p)/N)); p from no-MCP K=2 pilot",
  nonInferiorityMaximumMargin: FROZEN_POLICY.maximumMargin,
  alpha: FROZEN_POLICY.alpha,
  mdePower: FROZEN_POLICY.power,
  failedAndUngradedRuns: "reported separately; incomplete required pairs are inconclusive",
  repeatedTaskUnit: "task-id; average repeats within task before comparison",
  failureHandling: "ungraded or incomplete pair makes the claim inconclusive",
  pilotEvidenceIsScoredEvidence: false,
} as const;

const provenanceSchema = z.object({
  revision: z.string(),
  sha256: z.string(),
  licenseId: z.string(),
  additionalLicenseIds: z.array(z.string()).optional(),
  attribution: z.string(),
  rightsConfirmed: z.boolean().optional(),
});
type Provenance = z.infer<typeof provenanceSchema>;

export const sourceArtifactSchema = provenanceSchema
  .extend({ sourceId: sourceIdSchema, localPath: z.string().min(1) })
  .strict();
export type SourceArtifact = z.infer<typeof sourceArtifactSchema>;

const candidateLineSchema = evalTaskSchema.extend({
  category: categorySchema,
  sourceTaskId: z.string().min(1),
  cleaningStatus: z.enum(["consensus", "verified", "revised", "rejected"]).optional(),
});

export interface CorpusCandidate extends z.infer<typeof candidateLineSchema> {
  sourceId: CorpusSourceId;
  sourceRevision: string;
  artifactSha256: string;
  licenseId: string;
  additionalLicenseIds?: string[];
  attribution: string;
  rightsConfirmed?: boolean;
}

const frozenTaskReferenceSchema = z
  .object({
    taskId: z.string(),
    sourceId: sourceIdSchema,
    sourceTaskId: z.string(),
    category: categorySchema,
    sourceRevision: z.string(),
    sourceArtifactSha256: z.string(),
    licenseId: z.string(),
    additionalLicenseIds: z.array(z.string()),
    attribution: z.string(),
    promptSha256: z.string(),
    expectedAnswerSha256: z.string(),
    graderId: graderIdSchema,
    graderRevision: z.string().nullable(),
    graderDataSha256: z.string().nullable(),
  })
  .strict();
export type FrozenTaskReference = z.infer<typeof frozenTaskReferenceSchema>;

const frozenPilotMarginSchema = z
  .object({
    modelSlot: z.string(),
    pilotRunId: z.string(),
    pilotTaskCount: z.number().int().positive(),
    pilotRepeatCount: z.literal(FROZEN_POLICY.pilotRepeats),
    pilotAccuracy: z.number().min(0).max(1),
    targetTaskCount: z.number().int().positive(),
    alpha: z.literal(FROZEN_POLICY.alpha),
    power: z.literal(FROZEN_POLICY.power),
    minimumDetectableEffect: z.number().nonnegative(),
    margin: z.number().min(0).max(FROZEN_POLICY.maximumMargin),
    maximumMargin: z.number().positive().max(FROZEN_POLICY.maximumMargin),
    formula: z.string(),
  })
  .strict();
export type FrozenPilotMargin = z.infer<typeof frozenPilotMarginSchema>;

const frozenPolicySchema = z
  .object({
    targetPerCategory: z.number().int().positive(),
    localMathTaskCount: z.number().int().nonnegative(),
    categories: z.array(categorySchema),
    easyTaskCount: z.number().int().nonnegative(),
    selectionRule: z.literal(POLICY_RULES.selectionRule),
    pilotCondition: z.literal(POLICY_RULES.pilotCondition),
    pilotRepeats: z.literal(POLICY_RULES.pilotRepeats),
    easyRepeats: z.literal(POLICY_RULES.easyRepeats),
    localMathSubstitution: z.literal(POLICY_RULES.localMathSubstitution),
    easyMaximumToolCallRate: z.literal(POLICY_RULES.easyMaximumToolCallRate),
    easyMaximumMedianTokenRatio: z.literal(POLICY_RULES.easyMaximumMedianTokenRatio),
    easyMostlySkippedThreshold: z.literal(POLICY_RULES.easyMostlySkippedThreshold),
    confidenceIntervals: z.literal(POLICY_RULES.confidenceIntervals),
    superiorityRule: z.literal(POLICY_RULES.superiorityRule),
    nonInferiorityRule: z.literal(POLICY_RULES.nonInferiorityRule),
    nonInferiorityMarginMethod: z.literal(POLICY_RULES.nonInferiorityMarginMethod),
    nonInferiorityMaximumMargin: z.literal(POLICY_RULES.nonInferiorityMaximumMargin),
    alpha: z.literal(POLICY_RULES.alpha),
    mdePower: z.literal(POLICY_RULES.mdePower),
    failedAndUngradedRuns: z.literal(POLICY_RULES.failedAndUngradedRuns),
    repeatedTaskUnit: z.literal(POLICY_RULES.repeatedTaskUnit),
    failureHandling: z.literal(POLICY_RULES.failureHandling),
    pilotEvidenceIsScoredEvidence: z.literal(POLICY_RULES.pilotEvidenceIsScoredEvidence),
  })
  .strict();

/* oxlint-disable unicorn/max-nested-calls -- nested Zod schemas make the external JSON contract explicit. */
export const frozenAnalysisManifestSchema = z
  .object({
    version: z.literal(1),
    runId: z.string(),
    easyRunId: z.string(),
    seed: z.string(),
    frozenAt: z.string(),
    scoredTaskIds: z.array(z.string()),
    localMathTaskIds: z.array(z.string()),
    easyTaskIds: z.array(z.string()),
    selectionPilotRunIds: z.array(z.string()),
    tuningRunIds: z.array(z.string()),
    nonReasoningModelSlots: z.array(z.string()),
    reasoningModelSlots: z.array(z.string()),
    easyModelSlots: z.array(z.string()),
    localModelSlot: z.string().nullable(),
    pilotMargins: z.array(frozenPilotMarginSchema),
    taskIdsByModelSlot: z.record(z.string(), z.array(z.string())),
    expectedRepeatsByModelSlot: z.record(z.string(), z.number().int().positive()),
    easyRepeatsByModelSlot: z.record(z.string(), z.literal(FROZEN_POLICY.easyRepeats)),
    readyForScoredRun: z.boolean(),
    preparationIssues: z.array(z.string()),
    tasks: z.array(frozenTaskReferenceSchema),
    policy: frozenPolicySchema,
    sha256: z.string(),
  })
  .strict();
/* oxlint-enable unicorn/max-nested-calls */
export type FrozenAnalysisManifest = z.infer<typeof frozenAnalysisManifestSchema>;

interface PilotFilterOptions {
  seed: string;
  pilotRunId: string;
  pilotModelSlot?: string;
  targetPerCategory?: number;
  categories?: readonly CorpusCategory[];
}

interface CategoryShortfall {
  category: CorpusCategory;
  required: number;
  available: number;
}

interface PilotSelection {
  selectedTasks: CorpusCandidate[];
  mixedOutcomeTaskIds: string[];
  shortfalls: CategoryShortfall[];
  policy: {
    seed: string;
    pilotRunId: string;
    pilotCondition: typeof POLICY_RULES.pilotCondition;
    pilotModelSlot: string;
    pilotRepeats: typeof FROZEN_POLICY.pilotRepeats;
    rule: "one correct and one incorrect complete pilot result";
    targetPerCategory: number;
  };
}

interface EasyTaskSelection {
  selectedTasks: CorpusCandidate[];
  required: number;
  selected: number;
  shortfall: number;
  maximumToolCallRate: typeof FROZEN_POLICY.easyMaximumToolCallRate;
  seed: string;
  sourceId: "gsm8k-easy";
  graderId: "numeric-exact-v1";
}

function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

function isPinnedRevision(value: string): boolean {
  return /^[a-f0-9]{40}$/.test(value);
}

function sortedLicenseIds(ids: readonly string[] | undefined): string[] {
  return [...(ids ?? [])].toSorted(compareStrings);
}

function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const entries = Object.entries(value).toSorted(([left], [right]) => compareStrings(left, right));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

function assertProvenance(sourceId: CorpusSourceId, provenance: Provenance, label: string): void {
  if (!isPinnedRevision(provenance.revision)) {
    throw new Error(`${label} requires a pinned 40-character commit revision.`);
  }
  if (!isSha256(provenance.sha256)) throw new Error(`${label} requires a SHA-256 artifact hash.`);
  const definition = CORPUS_SOURCES[sourceId];
  if (provenance.licenseId !== definition.licenseId) {
    throw new Error(
      `${label} license mismatch: expected ${definition.licenseId}, received ${provenance.licenseId}.`,
    );
  }
  if (provenance.attribution !== definition.attribution) {
    throw new Error(`${label} attribution must match the frozen catalog entry.`);
  }
  if (
    !isDeepStrictEqual(
      sortedLicenseIds(provenance.additionalLicenseIds),
      sortedLicenseIds(definition.additionalLicenseIds),
    )
  ) {
    throw new Error(`${label} additional license metadata is incomplete or incorrect.`);
  }
  if (definition.rightsConfirmationRequired && provenance.rightsConfirmed !== true) {
    throw new Error(`${label} requires explicit rights confirmation before use.`);
  }
}

function deterministicOrder<T extends { id: string }>(seed: string, tasks: readonly T[]): T[] {
  const key = (taskId: string): string => sha256(`${seed}\0${taskId}`);
  return tasks.toSorted((left, right) => {
    const keyComparison = compareStrings(key(left.id), key(right.id));
    return keyComparison === 0 ? compareStrings(left.id, right.id) : keyComparison;
  });
}

function assertUniqueIds(candidates: readonly CorpusCandidate[]): void {
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate.id)) throw new Error(`Duplicate corpus task id: ${candidate.id}`);
    seen.add(candidate.id);
  }
}

function assertSeed(seed: string, label: string): void {
  if (seed.trim().length === 0) throw new Error(`${label} requires a nonempty seed.`);
}

function assertPositiveCount(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
}

function isScoredCandidate(candidate: CorpusCandidate): boolean {
  return (
    SCORED_CATEGORIES.includes(candidate.category) &&
    candidate.sourceId !== "gsm8k-platinum-flagged"
  );
}

function isFlaggedPlatinum(candidate: CorpusCandidate): boolean {
  return (
    candidate.sourceId === "gsm8k-platinum-flagged" &&
    (candidate.cleaningStatus === "verified" || candidate.cleaningStatus === "revised")
  );
}

export function isNoMcpPilotRow(row: EvalRunResult, pilotRunId: string): boolean {
  return row.phase === "pilot" && row.runId === pilotRunId && row.condition === "no-mcp";
}

export function validateSourceArtifact(
  artifact: SourceArtifact,
  contents: string | Buffer,
): SourceArtifact {
  const label = `Source ${artifact.sourceId}`;
  if (!isPinnedRevision(artifact.revision)) {
    throw new Error(`${label} requires a pinned 40-character commit revision.`);
  }
  if (isSha256(artifact.sha256) && artifact.sha256 !== sha256(contents)) {
    throw new Error(`Source artifact hash mismatch for ${artifact.sourceId}.`);
  }
  assertProvenance(artifact.sourceId, artifact, label);
  return artifact;
}

export async function readCorpusCandidates(
  artifacts: readonly SourceArtifact[],
): Promise<CorpusCandidate[]> {
  const candidates: CorpusCandidate[] = [];
  const seenSources = new Set<CorpusSourceId>();
  for (const artifact of artifacts) {
    if (seenSources.has(artifact.sourceId)) {
      throw new Error(`Only one pinned artifact per source is accepted: ${artifact.sourceId}.`);
    }
    seenSources.add(artifact.sourceId);
    const contents = await readFile(artifact.localPath);
    validateSourceArtifact(artifact, contents);
    const definition = CORPUS_SOURCES[artifact.sourceId];
    const lines = parseJsonLines(
      contents.toString("utf8"),
      candidateLineSchema,
      `source candidate in ${artifact.localPath}`,
    );
    for (const candidate of lines) {
      if (candidate.category !== definition.category) {
        throw new Error(
          `Candidate ${candidate.id} category ${candidate.category} does not match source category ${definition.category}.`,
        );
      }
      candidates.push({
        ...candidate,
        sourceId: artifact.sourceId,
        sourceRevision: artifact.revision,
        artifactSha256: artifact.sha256,
        licenseId: artifact.licenseId,
        ...(artifact.additionalLicenseIds !== undefined && {
          additionalLicenseIds: [...artifact.additionalLicenseIds],
        }),
        attribution: artifact.attribution,
        ...(artifact.rightsConfirmed !== undefined && {
          rightsConfirmed: artifact.rightsConfirmed,
        }),
      });
    }
  }
  assertUniqueIds(candidates);
  return candidates;
}

function mixedOutcomeTaskIds(pilotRows: readonly EvalRunResult[]): Set<string> {
  const rowsByTask = Map.groupBy(pilotRows, (row) => row.taskId);
  const mixed = new Set<string>();
  for (const [taskId, rows] of rowsByTask) {
    const outcomes = rows.filter((row) => row.status === "completed" && row.correct !== null);
    if (
      rows.length !== FROZEN_POLICY.pilotRepeats ||
      outcomes.length !== FROZEN_POLICY.pilotRepeats ||
      new Set(outcomes.map((row) => row.repeat)).size !== FROZEN_POLICY.pilotRepeats
    )
      continue;
    const correctCount = outcomes.filter((row) => row.correct === true).length;
    if (correctCount > 0 && correctCount < FROZEN_POLICY.pilotRepeats) mixed.add(taskId);
  }
  return mixed;
}

export function selectPilotFilteredTasks(
  candidates: readonly CorpusCandidate[],
  pilotRows: readonly EvalRunResult[],
  options: PilotFilterOptions,
): PilotSelection {
  assertUniqueIds(candidates);
  assertSeed(options.seed, "Pilot selection");
  if (options.pilotRunId.trim().length === 0)
    throw new Error("Pilot selection requires a pinned pilot run id.");
  const targetPerCategory = options.targetPerCategory ?? FROZEN_POLICY.targetPerCategory;
  assertPositiveCount(targetPerCategory, "targetPerCategory");
  const categoryById = new Map(candidates.map((candidate) => [candidate.id, candidate.category]));
  const eligibleRows = pilotRows.filter(
    (row) =>
      isNoMcpPilotRow(row, options.pilotRunId) && categoryById.get(row.taskId) === row.category,
  );
  const pilotModelSlots = [...new Set(eligibleRows.map((row) => row.modelSlot))];
  const pilotModelSlot = options.pilotModelSlot ?? pilotModelSlots[0];
  if (pilotModelSlot === undefined) throw new Error("Pilot selection requires no-MCP pilot rows.");
  if (options.pilotModelSlot === undefined && pilotModelSlots.length !== 1) {
    throw new Error("Specify pilotModelSlot when pilot results contain multiple model slots.");
  }
  if (!pilotModelSlots.includes(pilotModelSlot)) {
    throw new Error(`Pilot model slot has no eligible no-MCP rows: ${pilotModelSlot}`);
  }

  const mixedIds = mixedOutcomeTaskIds(
    eligibleRows.filter((row) => row.modelSlot === pilotModelSlot),
  );
  const mixedCandidates = candidates.filter(
    (candidate) => mixedIds.has(candidate.id) && isScoredCandidate(candidate),
  );
  const selectedTasks: CorpusCandidate[] = [];
  const shortfalls: CategoryShortfall[] = [];
  const categories = options.categories ?? SCORED_CATEGORIES;
  for (const category of categories) {
    const eligible = deterministicOrder(
      options.seed,
      mixedCandidates.filter((candidate) => candidate.category === category),
    );
    selectedTasks.push(...eligible.slice(0, targetPerCategory));
    if (eligible.length < targetPerCategory) {
      shortfalls.push({ category, required: targetPerCategory, available: eligible.length });
    }
  }

  return {
    selectedTasks,
    mixedOutcomeTaskIds: [...mixedIds].toSorted(compareStrings),
    shortfalls,
    policy: {
      seed: options.seed,
      pilotRunId: options.pilotRunId,
      pilotCondition: POLICY_RULES.pilotCondition,
      pilotModelSlot,
      pilotRepeats: FROZEN_POLICY.pilotRepeats,
      rule: "one correct and one incorrect complete pilot result",
      targetPerCategory,
    },
  };
}

export function selectGsm8kPlatinumFlaggedTasks(
  candidates: readonly CorpusCandidate[],
): CorpusCandidate[] {
  assertUniqueIds(candidates);
  return candidates
    .filter((candidate) => isFlaggedPlatinum(candidate))
    .toSorted((left, right) => compareStrings(left.sourceTaskId, right.sourceTaskId));
}

export function selectLocalMathSubstitutionTasks(
  candidates: readonly CorpusCandidate[],
  options: { seed: string; targetCount?: number },
): CorpusCandidate[] {
  assertSeed(options.seed, "Local math substitution");
  const targetCount = options.targetCount ?? FROZEN_POLICY.localMathTaskCount;
  assertPositiveCount(targetCount, "Local math substitution targetCount");
  return deterministicOrder(options.seed, selectGsm8kPlatinumFlaggedTasks(candidates)).slice(
    0,
    targetCount,
  );
}

export function selectEasyTasks(
  candidates: readonly CorpusCandidate[],
  options: { seed: string },
): EasyTaskSelection {
  assertUniqueIds(candidates);
  assertSeed(options.seed, "Easy-task selection");
  const required = FROZEN_POLICY.easyTaskCount;
  const eligible = deterministicOrder(
    options.seed,
    candidates.filter((candidate) => candidate.sourceId === "gsm8k-easy"),
  );
  const selectedTasks = eligible.slice(0, required);
  return {
    selectedTasks,
    required,
    selected: selectedTasks.length,
    shortfall: Math.max(0, required - selectedTasks.length),
    maximumToolCallRate: FROZEN_POLICY.easyMaximumToolCallRate,
    seed: options.seed,
    sourceId: "gsm8k-easy",
    graderId: "numeric-exact-v1",
  };
}

function frozenReference(task: CorpusCandidate): FrozenTaskReference {
  return {
    taskId: task.id,
    sourceId: task.sourceId,
    sourceTaskId: task.sourceTaskId,
    category: task.category,
    sourceRevision: task.sourceRevision,
    sourceArtifactSha256: task.artifactSha256,
    licenseId: task.licenseId,
    additionalLicenseIds: sortedLicenseIds(task.additionalLicenseIds),
    attribution: task.attribution,
    promptSha256: sha256(task.prompt),
    expectedAnswerSha256: sha256(task.expectedAnswer),
    graderId: task.graderId,
    graderRevision: CORPUS_SOURCES[task.sourceId].graderRevision ?? null,
    graderDataSha256: task.graderData === undefined ? null : sha256(canonicalJson(task.graderData)),
  };
}

export function isSameFrozenTask(task: CorpusCandidate, reference: FrozenTaskReference): boolean {
  return isDeepStrictEqual(frozenReference(task), reference);
}

function frozenSelection(
  tasks: readonly CorpusCandidate[],
  candidatesById: ReadonlyMap<string, CorpusCandidate>,
  isInList: (task: CorpusCandidate) => boolean,
  listName: string,
): FrozenTaskReference[] {
  return tasks.map((selected) => {
    const candidate = candidatesById.get(selected.id);
    if (candidate === undefined)
      throw new Error(`Selected task is missing from candidate inventory: ${selected.id}`);
    assertProvenance(
      selected.sourceId,
      {
        revision: selected.sourceRevision,
        sha256: selected.artifactSha256,
        licenseId: selected.licenseId,
        ...(selected.additionalLicenseIds !== undefined && {
          additionalLicenseIds: selected.additionalLicenseIds,
        }),
        attribution: selected.attribution,
        ...(selected.rightsConfirmed !== undefined && {
          rightsConfirmed: selected.rightsConfirmed,
        }),
      },
      `Selected task ${selected.id}`,
    );
    const reference = frozenReference(selected);
    if (
      !isSameFrozenTask(candidate, reference) ||
      candidate.cleaningStatus !== selected.cleaningStatus
    ) {
      throw new Error(`Selected task ${selected.id} differs from the frozen candidate inventory.`);
    }
    if (selected.category !== CORPUS_SOURCES[selected.sourceId].category) {
      throw new Error(`Selected task ${selected.id} category does not match source metadata.`);
    }
    if (!isInList(selected)) {
      throw new Error(`Selected task ${selected.id} does not belong in the ${listName} tasks.`);
    }
    return reference;
  });
}

function sortedUnique(values: readonly string[] | undefined): string[] {
  return [...new Set(values)].toSorted(compareStrings);
}

export function createFrozenAnalysisManifest(options: {
  runId: string;
  seed: string;
  candidateTasks: readonly CorpusCandidate[];
  selectedTasks: readonly CorpusCandidate[];
  localMathTasks?: readonly CorpusCandidate[];
  easyTasks?: readonly CorpusCandidate[];
  pilotRunIds: readonly string[];
  tuningRunIds: readonly string[];
  nonReasoningModelSlots?: readonly string[];
  reasoningModelSlots?: readonly string[];
  localModelSlot?: string;
  easyModelSlots?: readonly string[];
  easyRunId?: string;
  pilotMargins?: readonly FrozenPilotMargin[];
  frozenAt?: string;
  targetPerCategory?: number;
  localMathTaskCount?: number;
  easyTaskCount?: number;
  categories?: readonly CorpusCategory[];
}): FrozenAnalysisManifest {
  assertUniqueIds(options.candidateTasks);
  if (options.runId.trim().length === 0 || options.seed.trim().length === 0) {
    throw new Error("Frozen analysis requires a run id and deterministic seed.");
  }
  const frozenAt = options.frozenAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(frozenAt))) throw new TypeError("frozenAt must be an ISO date-time.");
  const pilotRunIds = sortedUnique(options.pilotRunIds);
  const tuningRunIds = sortedUnique(options.tuningRunIds);
  const easyRunId = options.easyRunId ?? `${options.runId}-easy`;
  const forbiddenRunIds = new Set([...pilotRunIds, ...tuningRunIds]);
  if (forbiddenRunIds.has(options.runId) || forbiddenRunIds.has(easyRunId)) {
    throw new Error("Pilot/tuning run ids cannot be reused as the scored run id.");
  }

  const localMathTasks = options.localMathTasks ?? [];
  const easyTasks = options.easyTasks ?? [];
  assertUniqueIds([...options.selectedTasks, ...localMathTasks, ...easyTasks]);
  const candidatesById = new Map(options.candidateTasks.map((task) => [task.id, task]));
  const scored = frozenSelection(
    options.selectedTasks,
    candidatesById,
    isScoredCandidate,
    "scored",
  );
  const localMath = frozenSelection(
    localMathTasks,
    candidatesById,
    isFlaggedPlatinum,
    "local math",
  );
  const easy = frozenSelection(
    easyTasks,
    candidatesById,
    (task) => task.category === "easy",
    "easy",
  );

  const categories = [...(options.categories ?? SCORED_CATEGORIES)].toSorted(compareStrings);
  const targetPerCategory = options.targetPerCategory ?? FROZEN_POLICY.targetPerCategory;
  const expectedLocalMathCount = options.localMathTaskCount ?? FROZEN_POLICY.localMathTaskCount;
  const expectedEasyCount = options.easyTaskCount ?? FROZEN_POLICY.easyTaskCount;
  const preparationIssues: string[] = [];
  for (const category of categories) {
    const available = scored.filter((task) => task.category === category).length;
    if (available !== targetPerCategory) {
      preparationIssues.push(
        `${category}: selected ${String(available)} of ${String(targetPerCategory)}.`,
      );
    }
  }
  if (localMath.length !== expectedLocalMathCount) {
    preparationIssues.push(
      `local math: selected ${String(localMath.length)} of ${String(expectedLocalMathCount)} flagged GSM8K-Platinum tasks.`,
    );
  }
  if (easy.length !== expectedEasyCount) {
    preparationIssues.push(
      `easy: selected ${String(easy.length)} of ${String(expectedEasyCount)} tasks.`,
    );
  }

  const nonReasoningModelSlots = sortedUnique(options.nonReasoningModelSlots);
  const reasoningModelSlots = sortedUnique(options.reasoningModelSlots);
  if (nonReasoningModelSlots.length !== (options.nonReasoningModelSlots ?? []).length) {
    throw new Error("Non-reasoning model slots must be unique.");
  }
  if (reasoningModelSlots.length !== (options.reasoningModelSlots ?? []).length) {
    throw new Error("Reasoning model slots must be unique.");
  }
  for (const slot of nonReasoningModelSlots) {
    if (reasoningModelSlots.includes(slot))
      throw new Error(`Model slot cannot be both reasoning and non-reasoning: ${slot}.`);
  }
  const easyModelSlots = sortedUnique(
    options.easyModelSlots ??
      nonReasoningModelSlots.filter((slot) => slot !== options.localModelSlot),
  );
  if (
    easyModelSlots.some(
      (slot) => !nonReasoningModelSlots.includes(slot) || slot === options.localModelSlot,
    )
  ) {
    throw new Error(
      "Easy-task model slots must be non-reasoning API slots and exclude the local slot.",
    );
  }
  if (easyModelSlots.length !== (options.easyModelSlots ?? easyModelSlots).length) {
    throw new Error("Easy-task model slots must be unique.");
  }
  if (easyModelSlots.length !== FROZEN_POLICY.easyModelSlotCount) {
    preparationIssues.push(
      "easy-task comparison requires the two configured non-reasoning API slots.",
    );
  }
  const pilotMargins = [...(options.pilotMargins ?? [])].toSorted((left, right) =>
    compareStrings(left.modelSlot, right.modelSlot),
  );
  const pilotMarginSlots = new Set(pilotMargins.map((margin) => margin.modelSlot));
  if (pilotMarginSlots.size !== pilotMargins.length) {
    throw new Error("Frozen pilot margins must contain one record per model slot.");
  }
  for (const modelSlot of reasoningModelSlots) {
    if (!pilotMarginSlots.has(modelSlot)) {
      preparationIssues.push(`reasoning slot ${modelSlot} has no frozen pilot MDE margin.`);
    }
  }
  for (const margin of pilotMargins) {
    if (!pilotRunIds.includes(margin.pilotRunId)) {
      throw new Error(
        `Pilot MDE run ${margin.pilotRunId} is absent from the frozen pilot run ids.`,
      );
    }
  }
  const allModelSlots = sortedUnique([...nonReasoningModelSlots, ...reasoningModelSlots]);
  if (allModelSlots.length === 0)
    preparationIssues.push("no evaluation model slots are configured.");
  if (options.localModelSlot !== undefined && !allModelSlots.includes(options.localModelSlot)) {
    throw new Error(
      `Local substitution slot is not in the configured model slots: ${options.localModelSlot}.`,
    );
  }
  const taskIds = (references: readonly FrozenTaskReference[]): string[] =>
    references.map((task) => task.taskId).toSorted(compareStrings);
  const scoredTaskIds = taskIds(scored);
  const localMathTaskIds = taskIds(localMath);
  const localSlotTaskIds = taskIds([
    ...scored.filter((task) => task.category !== "math"),
    ...localMath,
  ]);

  const payload: Omit<FrozenAnalysisManifest, "sha256"> = {
    version: 1,
    runId: options.runId,
    easyRunId,
    seed: options.seed,
    frozenAt,
    scoredTaskIds,
    localMathTaskIds,
    easyTaskIds: taskIds(easy),
    selectionPilotRunIds: pilotRunIds,
    tuningRunIds,
    nonReasoningModelSlots,
    reasoningModelSlots,
    easyModelSlots,
    localModelSlot: options.localModelSlot ?? null,
    pilotMargins,
    taskIdsByModelSlot: Object.fromEntries(
      allModelSlots.map((slot) => [
        slot,
        slot === options.localModelSlot ? localSlotTaskIds : scoredTaskIds,
      ]),
    ),
    expectedRepeatsByModelSlot: Object.fromEntries(
      allModelSlots.map((slot) => [
        slot,
        reasoningModelSlots.includes(slot)
          ? FROZEN_POLICY.reasoningRepeats
          : FROZEN_POLICY.nonReasoningRepeats,
      ]),
    ),
    easyRepeatsByModelSlot: Object.fromEntries(
      easyModelSlots.map((slot) => [slot, FROZEN_POLICY.easyRepeats]),
    ),
    readyForScoredRun: preparationIssues.length === 0,
    preparationIssues,
    tasks: [...scored, ...localMath, ...easy].toSorted((left, right) =>
      compareStrings(left.taskId, right.taskId),
    ),
    policy: {
      targetPerCategory,
      localMathTaskCount: expectedLocalMathCount,
      categories,
      easyTaskCount: expectedEasyCount,
      ...POLICY_RULES,
    },
  };
  return { ...payload, sha256: computeFrozenManifestSha256({ ...payload, sha256: "" }) };
}

function computeFrozenManifestSha256(manifest: FrozenAnalysisManifest): string {
  const { sha256: _sha256, ...payload } = manifest;
  return sha256(canonicalJson(payload));
}

export function isFrozenAnalysisManifestValid(manifest: FrozenAnalysisManifest): boolean {
  return isSha256(manifest.sha256) && computeFrozenManifestSha256(manifest) === manifest.sha256;
}
