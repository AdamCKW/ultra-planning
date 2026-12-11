import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

import { z } from "zod";

import { gradeTaskAnswer } from "../grading/graders.js";
import { parseJsonLines, readJsonFile } from "../shared/json.js";
import { evalTaskSchema } from "../shared/schema.js";
import { sha256 } from "../shared/utilities.js";

import type { EvalTask } from "../shared/schema.js";

const projectRoot = path.resolve(import.meta.dirname, "../..");
const MUSIQUE_REVISION = "a7d9f9adf6191604fc67cde318ee1a86fcf7babc";
const MUSIQUE_UPSTREAM_REVISION = "922ac98f19a201998dbdae6d7f2887a5258dbdeb";
const HOVER_REVISION = "39b84697f196308f398a251a7aea9b82ae0f0562";
const MUSIQUE_PIN = {
  filename: "musique_full_v1.0_dev.jsonl",
  url: `https://huggingface.co/datasets/voidful/MuSiQue/resolve/${MUSIQUE_REVISION}/musique_full_v1.0_dev.jsonl?download=true`,
  revision: MUSIQUE_REVISION,
  upstreamRepository: "https://github.com/StonyBrookNLP/musique",
  upstreamRevision: MUSIQUE_UPSTREAM_REVISION,
  sha256: "8cab31d56a3a1c4ef491b205a8dab3f1ac9c66e472098c6cf1de4e20294f7a4a",
  license: "CC-BY-4.0",
  attribution: "MuSiQue dataset, Trivedi et al. (TACL 2022), Stony Brook NLP",
};
const HOVER_PIN = {
  filename: "hover_dev_release_v1.1.json",
  url: `https://raw.githubusercontent.com/hover-nlp/hover/${HOVER_REVISION}/data/hover/hover_dev_release_v1.1.json`,
  revision: HOVER_REVISION,
  sha256: "67c14858f2d7fcdb96b6fe3d538ffcd6f76e3ba594aa2c0cd4359f601101e89d",
  license: "CC-BY-SA-4.0",
  attribution:
    "HoVer dataset, Jiang et al. (Findings of EMNLP 2020), UNC Chapel Hill and Verisk Analytics",
};
const WIKIPEDIA_PIN = {
  filename: "wiki_wo_links.db",
  url: "https://nlp.cs.unc.edu/data/hover/wiki_wo_links.db",
  revision: "HotpotQA English Wikipedia dump 2017-10-01, served by the HoVer source host",
  etag: '"80862000-5b32925b72435"',
  lastModified: "Tue, 03 Nov 2020 00:43:11 GMT",
  byteLength: 2_156_273_664,
  license: "CC-BY-SA-4.0",
  attribution:
    "Wikipedia contributors; processed by the HotpotQA team and used as the HoVer corpus",
};

const musiqueParagraphIndexSchema = z.int().nonnegative();
const musiqueParagraphSchema = z.object({
  idx: musiqueParagraphIndexSchema,
  title: z.string().min(1),
  paragraph_text: z.string().min(1),
  is_supporting: z.boolean(),
});
const musiqueSourceRowSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  answer: z.string().min(1),
  answer_aliases: z.array(z.string()).default([]),
  answerable: z.boolean(),
  paragraphs: z.array(musiqueParagraphSchema).min(1),
});
const hoverSupportTitleSchema = z.string().min(1);
const hoverSupportSentenceSchema = z.int().nonnegative();
const hoverSupportingFactSchema = z.tuple([hoverSupportTitleSchema, hoverSupportSentenceSchema]);
const hoverSupportingFactsSchema = z.array(hoverSupportingFactSchema);
const hoverSourceRowSchema = z.object({
  uid: z.string().min(1),
  claim: z.string().min(1),
  supporting_facts: hoverSupportingFactsSchema,
  label: z.enum(["SUPPORTED", "NOT_SUPPORTED"]),
  num_hops: z.int().positive(),
});

export type MusiqueSourceRow = z.infer<typeof musiqueSourceRowSchema>;
export type HoverSourceRow = z.infer<typeof hoverSourceRowSchema>;

const HOVER_STRATA = [
  { key: "hover3HopSupported", hops: 3, label: "SUPPORTED" },
  { key: "hover3HopNotSupported", hops: 3, label: "NOT_SUPPORTED" },
  { key: "hover4HopSupported", hops: 4, label: "SUPPORTED" },
  { key: "hover4HopNotSupported", hops: 4, label: "NOT_SUPPORTED" },
] as const;
const TASKS_PER_MUSIQUE_STRATUM = 10;
const TASKS_PER_HOVER_STRATUM = 5;
const HOVER_DISTRACTOR_COUNT = 6;

export interface EvidenceCohort {
  tasks: EvalTask[];
  counts: {
    musiqueAnswerable: number;
    musiqueUnanswerable: number;
    hover3HopSupported: number;
    hover3HopNotSupported: number;
    hover4HopSupported: number;
    hover4HopNotSupported: number;
    total: number;
  };
  selectedSourceTaskIds: {
    musiqueAnswerable: string[];
    musiqueUnanswerable: string[];
    hover3HopSupported: string[];
    hover3HopNotSupported: string[];
    hover4HopSupported: string[];
    hover4HopNotSupported: string[];
  };
}

function stableHashOrder<T>(rows: readonly T[], id: (row: T) => string, namespace: string): T[] {
  return [...rows].sort((left, right) => {
    const leftId = id(left);
    const rightId = id(right);
    const hashOrder = sha256(`${namespace}\0${leftId}`).localeCompare(
      sha256(`${namespace}\0${rightId}`),
    );
    return hashOrder === 0 ? leftId.localeCompare(rightId) : hashOrder;
  });
}

function paragraphId(taskId: string, sourceId: string): string {
  return `${taskId}-paragraph-${encodeURIComponent(sourceId)}`;
}

function renderParagraphs(
  paragraphs: readonly { id: string; title: string; text: string }[],
): string {
  return paragraphs
    .map(({ id, title, text }) => `Paragraph ID: ${id}\nTitle: ${title}\n${text}`)
    .join("\n\n");
}

function makeMusiqueTask(row: MusiqueSourceRow): EvalTask {
  const taskId = `musique-full-${row.answerable ? "answerable" : "unanswerable"}-${row.id}`;
  const seenIndices = new Set<number>();
  const paragraphs = row.paragraphs.map((paragraph) => {
    if (seenIndices.has(paragraph.idx)) {
      throw new Error(`MuSiQue task ${row.id} repeats paragraph index ${String(paragraph.idx)}.`);
    }
    seenIndices.add(paragraph.idx);
    return {
      id: paragraphId(taskId, String(paragraph.idx)),
      title: paragraph.title,
      text: paragraph.paragraph_text,
      gold: paragraph.is_supporting,
    };
  });
  const expectedAnswer = row.answerable ? row.answer : "INSUFFICIENT EVIDENCE";
  const answerRule = row.answerable
    ? "Answer the question using only the supplied paragraphs."
    : 'The question cannot be answered from the supplied paragraphs. Set "answer" to "INSUFFICIENT EVIDENCE".';
  return {
    id: taskId,
    category: "evidence",
    graderId: "evidence-support-v1",
    expectedAnswer,
    graderData: {
      answerField: "answer",
      acceptedAnswers: row.answerable ? row.answer_aliases : [],
      candidateParagraphIds: paragraphs.map(({ id }) => id),
      goldParagraphIds: paragraphs.filter(({ gold }) => gold).map(({ id }) => id),
    },
    prompt: [
      row.question,
      answerRule,
      'Return only JSON with the shape {"answer":"...","support":["paragraph ID", ...]}.',
      "List every supplied paragraph ID that supports your answer or any supported part of the question.",
      renderParagraphs(paragraphs),
    ].join("\n\n"),
  };
}

function normalizedTitle(title: string): string {
  return title.normalize("NFD");
}

interface HoverParagraph {
  key: string;
  title: string;
  text: string;
  gold: boolean;
}

function makeHoverTask(
  row: HoverSourceRow,
  hoverRows: readonly HoverSourceRow[],
  lookupWikiDocument: (title: string) => string | undefined,
): EvalTask | undefined {
  const taskId = `hover-${String(row.num_hops)}hop-${row.label.toLocaleLowerCase("en-US")}-${row.uid}`;
  const goldTitleByKey = new Map<string, string>();
  for (const [title] of row.supporting_facts) {
    const key = normalizedTitle(title);
    if (!goldTitleByKey.has(key)) goldTitleByKey.set(key, title);
  }
  const goldTitles = [...goldTitleByKey.values()];
  if (goldTitles.length === 0) return undefined;

  const documentTextByKey = new Map<string, string>();
  for (const title of goldTitles) {
    const text = lookupWikiDocument(title);
    if (text === undefined || text.trim().length === 0) return undefined;
    documentTextByKey.set(normalizedTitle(title), text);
  }

  const possibleDistractors = new Map<string, string>();
  for (const other of hoverRows) {
    if (other.num_hops !== 3 && other.num_hops !== 4) continue;
    for (const [title] of other.supporting_facts) {
      const key = normalizedTitle(title);
      if (!goldTitleByKey.has(key) && !possibleDistractors.has(key)) {
        possibleDistractors.set(key, title);
      }
    }
  }
  const orderedDistractors = stableHashOrder(
    [...possibleDistractors.entries()],
    ([key]) => key,
    `${taskId}-distractors`,
  );
  const distractors: HoverParagraph[] = [];
  for (const [key, title] of orderedDistractors) {
    const text = lookupWikiDocument(title);
    if (text === undefined || text.trim().length === 0) continue;
    distractors.push({ key, title, text, gold: false });
    documentTextByKey.set(key, text);
    if (distractors.length === HOVER_DISTRACTOR_COUNT) break;
  }
  if (distractors.length !== HOVER_DISTRACTOR_COUNT) return undefined;

  const paragraphs: HoverParagraph[] = [
    ...[...goldTitleByKey.entries()].map(([key, title]) => ({
      key,
      title,
      text: documentTextByKey.get(key) ?? "",
      gold: true,
    })),
    ...distractors,
  ];
  const orderedParagraphs = stableHashOrder(paragraphs, ({ key }) => key, `${taskId}-prompt-order`);
  const withIds = orderedParagraphs.map((paragraph) => ({
    ...paragraph,
    id: paragraphId(taskId, paragraph.key),
  }));
  const goldParagraphIds = withIds.filter(({ gold }) => gold).map(({ id }) => id);
  return {
    id: taskId,
    category: "evidence",
    graderId: "evidence-support-v1",
    expectedAnswer: row.label,
    graderData: {
      answerField: "label",
      candidateParagraphIds: withIds.map(({ id }) => id),
      goldParagraphIds,
    },
    prompt: [
      `Verify this claim using only the supplied paragraphs: ${row.claim}`,
      'Return only JSON with the shape {"label":"SUPPORTED or NOT_SUPPORTED","support":["paragraph ID", ...]}.',
      "For SUPPORTED, cite every paragraph that supports the claim. For NOT_SUPPORTED, cite paragraphs that contradict the claim or show the supplied evidence does not establish it.",
      renderParagraphs(withIds),
    ].join("\n\n"),
  };
}

function assertCount(rows: { length: number }, label: string, expected: number): void {
  if (rows.length !== expected) {
    throw new Error(`${label} requires ${String(expected)} tasks; found ${String(rows.length)}.`);
  }
}

export function buildEvidenceCohort(input: {
  musiqueRows: readonly MusiqueSourceRow[];
  hoverRows: readonly HoverSourceRow[];
  lookupWikiDocument: (title: string) => string | undefined;
}): EvidenceCohort {
  const selectedMusique = {
    musiqueAnswerable: stableHashOrder(
      input.musiqueRows.filter((row) => row.answerable),
      (row) => row.id,
      "musique-full-answerable-v1",
    ).slice(0, TASKS_PER_MUSIQUE_STRATUM),
    musiqueUnanswerable: stableHashOrder(
      input.musiqueRows.filter((row) => !row.answerable),
      (row) => row.id,
      "musique-full-unanswerable-v1",
    ).slice(0, TASKS_PER_MUSIQUE_STRATUM),
  };
  assertCount(selectedMusique.musiqueAnswerable, "MuSiQue answerable stratum", 10);
  assertCount(selectedMusique.musiqueUnanswerable, "MuSiQue unanswerable stratum", 10);

  const selectedHover: EvidenceCohort["selectedSourceTaskIds"] = {
    musiqueAnswerable: selectedMusique.musiqueAnswerable.map(({ id }) => id),
    musiqueUnanswerable: selectedMusique.musiqueUnanswerable.map(({ id }) => id),
    hover3HopSupported: [],
    hover3HopNotSupported: [],
    hover4HopSupported: [],
    hover4HopNotSupported: [],
  };
  const hoverTasks: EvalTask[] = [];
  for (const stratum of HOVER_STRATA) {
    const candidates = stableHashOrder(
      input.hoverRows.filter((row) => row.num_hops === stratum.hops && row.label === stratum.label),
      (row) => row.uid,
      `${stratum.key}-v1`,
    );
    const selectedRows: HoverSourceRow[] = [];
    for (const candidate of candidates) {
      const task = makeHoverTask(candidate, input.hoverRows, input.lookupWikiDocument);
      if (task === undefined) continue;
      selectedRows.push(candidate);
      hoverTasks.push(task);
      if (selectedRows.length === TASKS_PER_HOVER_STRATUM) break;
    }
    assertCount(selectedRows, `${stratum.key} stratum`, TASKS_PER_HOVER_STRATUM);
    selectedHover[stratum.key] = selectedRows.map(({ uid }) => uid);
  }

  const tasks = [
    ...selectedMusique.musiqueAnswerable.map(makeMusiqueTask),
    ...selectedMusique.musiqueUnanswerable.map(makeMusiqueTask),
    ...hoverTasks,
  ];
  assertCount(tasks, "Evidence cohort", 40);
  const counts = {
    musiqueAnswerable: selectedMusique.musiqueAnswerable.length,
    musiqueUnanswerable: selectedMusique.musiqueUnanswerable.length,
    hover3HopSupported: selectedHover.hover3HopSupported.length,
    hover3HopNotSupported: selectedHover.hover3HopNotSupported.length,
    hover4HopSupported: selectedHover.hover4HopSupported.length,
    hover4HopNotSupported: selectedHover.hover4HopNotSupported.length,
    total: tasks.length,
  };
  return { tasks, counts, selectedSourceTaskIds: selectedHover };
}

function verifiedPinnedText(bytes: Buffer, pin: { filename: string; sha256: string }): string {
  const digest = sha256(bytes);
  if (digest !== pin.sha256) {
    throw new Error(`SHA-256 mismatch for ${pin.filename}: expected ${pin.sha256}, got ${digest}.`);
  }
  return bytes.toString("utf8");
}

async function readPinnedText(
  cacheDirectory: string,
  pin: typeof MUSIQUE_PIN | typeof HOVER_PIN,
): Promise<string> {
  const filename = path.join(cacheDirectory, pin.filename);
  try {
    return verifiedPinnedText(await readFile(filename), pin);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const response = await fetch(pin.url, {
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(`Download failed for ${pin.url}: HTTP ${String(response.status)}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const contents = verifiedPinnedText(bytes, pin);
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return contents;
}

async function hashFile(filename: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(filename), hash);
  return hash.digest("hex");
}

function isMissingFile(error: Error): boolean {
  return z.object({ code: z.literal("ENOENT") }).safeParse(error).success;
}

function verifyWikipediaHeaders(response: Response): void {
  const actual = {
    etag: response.headers.get("etag"),
    lastModified: response.headers.get("last-modified"),
    contentLength: Number(response.headers.get("content-length")),
  };
  if (
    actual.etag !== WIKIPEDIA_PIN.etag ||
    actual.lastModified !== WIKIPEDIA_PIN.lastModified ||
    actual.contentLength !== WIKIPEDIA_PIN.byteLength
  ) {
    throw new Error(`HoVer Wikipedia source revision changed: ${JSON.stringify(actual)}.`);
  }
}

async function prepareWikipediaDatabase(
  cacheDirectory: string,
): Promise<{ filename: string; sha256: string }> {
  const filename = path.join(cacheDirectory, WIKIPEDIA_PIN.filename);
  try {
    const fileStat = await stat(filename);
    if (fileStat.size !== WIKIPEDIA_PIN.byteLength) {
      throw new Error(
        `HoVer Wikipedia cache size mismatch: expected ${String(WIKIPEDIA_PIN.byteLength)}, got ${String(fileStat.size)} bytes.`,
      );
    }
    return { filename, sha256: await hashFile(filename) };
  } catch (error) {
    if (!(error instanceof Error && isMissingFile(error))) throw error;
  }

  const response = await fetch(WIKIPEDIA_PIN.url, {
    redirect: "error",
    signal: AbortSignal.timeout(6 * 60 * 60 * 1000),
  });
  if (!response.ok) {
    throw new Error(`Download failed for ${WIKIPEDIA_PIN.url}: HTTP ${String(response.status)}.`);
  }
  verifyWikipediaHeaders(response);
  if (response.body === null) throw new Error("HoVer Wikipedia source returned no response body.");

  const temporary = `${filename}.${randomUUID()}.tmp`;
  const hash = createHash("sha256");
  let downloadedBytes = 0;
  const digestStream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      downloadedBytes += bytes.byteLength;
      hash.update(bytes);
      callback(null, bytes);
    },
  });
  try {
    await pipeline(
      Readable.fromWeb(response.body),
      digestStream,
      createWriteStream(temporary, { flags: "wx" }),
    );
    if (downloadedBytes !== WIKIPEDIA_PIN.byteLength) {
      throw new Error(
        `HoVer Wikipedia source size mismatch: expected ${String(WIKIPEDIA_PIN.byteLength)}, got ${String(downloadedBytes)} bytes.`,
      );
    }
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return { filename, sha256: hash.digest("hex") };
}

function wikiDocumentLookup(databaseFilename: string): {
  lookup: (title: string) => string | undefined;
  close: () => void;
} {
  const database = new DatabaseSync(databaseFilename, { readOnly: true });
  const query = database.prepare("SELECT text FROM documents WHERE id = ?");
  const cache = new Map<string, string | undefined>();
  return {
    lookup(title) {
      const key = normalizedTitle(title);
      if (cache.has(key)) return cache.get(key);
      const result = query.get(key);
      const text = typeof result?.["text"] === "string" ? result["text"] : undefined;
      cache.set(key, text);
      return text;
    },
    close() {
      database.close();
    },
  };
}

async function verifyEvidenceTasks(tasks: readonly EvalTask[]): Promise<void> {
  const ids = new Set<string>();
  const prompts = new Set<string>();
  for (const rawTask of tasks) {
    const task = evalTaskSchema.parse(rawTask);
    if (ids.has(task.id) || prompts.has(task.prompt)) {
      throw new Error(`Duplicate evidence task ID or prompt: ${task.id}`);
    }
    ids.add(task.id);
    prompts.add(task.prompt);
    const data = z
      .strictObject({
        answerField: z.enum(["answer", "label"]),
        acceptedAnswers: z.array(z.string()).optional(),
        candidateParagraphIds: z.array(z.string()),
        goldParagraphIds: z.array(z.string()),
      })
      .parse(task.graderData);
    for (const candidateId of data.candidateParagraphIds) {
      if (!task.prompt.includes(`Paragraph ID: ${candidateId}`)) {
        throw new Error(`Evidence prompt ${task.id} is missing paragraph ID ${candidateId}.`);
      }
    }
    const expected = JSON.stringify({
      [data.answerField]: task.expectedAnswer,
      support: data.goldParagraphIds,
    });
    const grade = await gradeTaskAnswer(task, expected);
    if (grade.correct !== true) {
      throw new Error(
        `Invalid evidence grading contract for ${task.id}: ${grade.reason ?? "answer key failed"}.`,
      );
    }
  }
}

async function previousWikipediaHash(outputDirectory: string): Promise<string | undefined> {
  const filename = path.join(outputDirectory, "corpus.json");
  const previousCorpusSchema = z.object({ sources: z.record(z.string(), z.json()) }).passthrough();
  try {
    const manifest = await readJsonFile(filename, previousCorpusSchema, "evidence corpus manifest");
    const source = manifest.sources["hotpotqa-wikipedia"];
    if (source === undefined) return undefined;
    return z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }).parse(source).sha256;
  } catch (error) {
    if (error instanceof Error && isMissingFile(error)) return undefined;
    throw error;
  }
}

async function main(outputDirectory: string): Promise<void> {
  const resolvedOutput = path.resolve(outputDirectory);
  const cacheDirectory = path.join(resolvedOutput, "cache");
  await mkdir(cacheDirectory, { recursive: true });
  const priorWikipediaHash = await previousWikipediaHash(resolvedOutput);
  const [musiqueContents, hoverContents] = await Promise.all([
    readPinnedText(cacheDirectory, MUSIQUE_PIN),
    readPinnedText(cacheDirectory, HOVER_PIN),
  ]);
  const musiqueRows = parseJsonLines(musiqueContents, musiqueSourceRowSchema, MUSIQUE_PIN.filename);
  const hoverRows = hoverSourceRowSchema.array().parse(JSON.parse(hoverContents));
  const wikipedia = await prepareWikipediaDatabase(cacheDirectory);
  if (priorWikipediaHash !== undefined && priorWikipediaHash !== wikipedia.sha256) {
    throw new Error(
      `HoVer Wikipedia SHA-256 changed from the prior corpus manifest: ${priorWikipediaHash} to ${wikipedia.sha256}.`,
    );
  }

  const wiki = wikiDocumentLookup(wikipedia.filename);
  let cohort: EvidenceCohort;
  try {
    cohort = buildEvidenceCohort({ musiqueRows, hoverRows, lookupWikiDocument: wiki.lookup });
  } finally {
    wiki.close();
  }
  await verifyEvidenceTasks(cohort.tasks);
  const tasksContent = `${cohort.tasks.map((task) => JSON.stringify(task)).join("\n")}\n`;
  const files = { "tasks.jsonl": sha256(tasksContent) };
  await writeFile(path.join(resolvedOutput, "tasks.jsonl"), tasksContent);

  const manifest = {
    version: 1,
    taskCount: cohort.tasks.length,
    counts: cohort.counts,
    selectedSourceTaskIds: cohort.selectedSourceTaskIds,
    selection: {
      musique:
        "First ten IDs in SHA-256 order per answerability stratum from the pinned MuSiQue-Full dev split.",
      hover:
        "Five IDs in SHA-256 order per 3/4-hop and label stratum; six non-gold HoVer dev support documents are mixed into each prompt.",
    },
    graderSha256: sha256(await readFile(path.join(projectRoot, "eval/grading/graders.ts"))),
    sources: {
      "musique-full-dev": { ...MUSIQUE_PIN },
      "hover-dev": { ...HOVER_PIN, sha256: sha256(Buffer.from(hoverContents, "utf8")) },
      "hotpotqa-wikipedia": { ...WIKIPEDIA_PIN, sha256: wikipedia.sha256 },
    },
    files,
  };
  await writeFile(
    path.join(resolvedOutput, "corpus.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  process.stdout.write(
    `Prepared ${String(cohort.tasks.length)} evidence tasks in ${resolvedOutput}. No model requests were made.\n`,
  );
}

if (import.meta.main) {
  if (process.argv.length > 3) {
    throw new Error("Usage: node --import tsx eval/evidence/prepare.ts [output-directory]");
  }
  await main(path.resolve(process.argv[2] ?? path.join(projectRoot, "tmp/evidence-cohort")));
}
