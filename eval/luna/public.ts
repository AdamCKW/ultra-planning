import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { BBEH_EVALUATOR_REVISION } from "../grading/graders.js";
import { parseJsonLines } from "../shared/json.js";
import { sha256 } from "../shared/utilities.js";

import type { JsonValue } from "../shared/json.js";
import type { EvalTask } from "../shared/schema.js";

const bbehRoot = `https://raw.githubusercontent.com/google-deepmind/bbeh/${BBEH_EVALUATOR_REVISION}`;
const naturalPlanRevision = "ca76db336072ff8931db43bc1ca8d381038cf073";
const naturalPlanRoot = `https://raw.githubusercontent.com/google-deepmind/natural-plan/${naturalPlanRevision}`;
const gsm8kRevision = "3101c7d5072418e28b9008a6636bde82a006892c";
const pins = {
  bbeh: {
    filename: "bbeh-mini.json",
    url: `${bbehRoot}/bbeh/mini/data.json`,
    revision: BBEH_EVALUATOR_REVISION,
    sha256: "14e77b3d6be68faa008d268abf53b1f8d2420ffdd762504a304dafc3f8d43026",
    license: "CC-BY-4.0",
    attribution: "Google DeepMind, Big-Bench Extra Hard Mini",
    upstreamGraderUrl: `${bbehRoot}/bbeh/evaluate.py`,
  },
  meeting: {
    filename: "natural-plan-meeting.json",
    url: `${naturalPlanRoot}/data/meeting_planning.json`,
    revision: naturalPlanRevision,
    sha256: "cabd5537667e97d15faf0c3f0187b8eefc720abf0e03fedf8e52dd01c596d53a",
    license: "CC-BY-4.0",
    attribution: "Google DeepMind, NATURAL PLAN Meeting Planning",
    upstreamGraderUrl: `${naturalPlanRoot}/evaluate_meeting_planning.py`,
  },
  gsm8k: {
    filename: "gsm8k-test.jsonl",
    url: `https://raw.githubusercontent.com/openai/grade-school-math/${gsm8kRevision}/grade_school_math/data/test.jsonl`,
    revision: gsm8kRevision,
    sha256: "3730d312f6e3440559ace48831e51066acaca737f6eabec99bccb9e4b3c39d14",
    license: "MIT",
    attribution: "OpenAI, GSM8K",
  },
};

// Mini omits task-family labels. These indices were matched by prompt against the
// corresponding bbeh/benchmark_tasks/bbeh_<family>/task.json at the same revision.
const bbehRowsByFamily = {
  buggy_tables: [43, 52, 63, 92, 107, 154, 197, 199],
  dyck_languages: [2, 5, 42, 49, 86, 117, 118, 137],
  shuffled_objects: [7, 19, 26, 47, 58, 78, 98, 164],
  temporal_sequence: [50, 79, 82, 100, 105, 182, 214, 262],
  zebra_puzzles: [1, 4, 25, 44, 120, 136, 151, 152],
};

// Five examples spread across each of the 3- to 10-participant strata.
const meetingRows = Array.from({ length: 8 }, (_, stratum) =>
  [0, 19, 38, 57, 76].map((offset) => (stratum + 2) * 100 + offset),
).flat();

// Manually reviewed test rows with short prompts and two worked calculations.
const gsm8kRows = [
  1, 3, 21, 23, 32, 33, 34, 48, 55, 56, 59, 69, 79, 82, 83, 92, 96, 105, 113, 126, 127, 131, 134,
  139, 140, 142, 167, 168, 179, 185, 190, 194, 195, 196, 197, 215, 217, 222, 223, 248,
];

const bbehRowSchema = z.object({ input: z.string().min(1), target: z.string().min(1) });
const bbehSchema = z.object({ examples: z.array(bbehRowSchema) });
const gsm8kRowSchema = z.object({ question: z.string().min(1), answer: z.string().min(1) });
const timePattern = /^(1[0-2]|[1-9]):([0-5]\d)(AM|PM)$/;
const timeSchema = z.string().regex(timePattern).transform(toMinute);
const availabilitySchema = z
  .string()
  .transform((value) => value.split(" to "))
  .pipe(z.tuple([timeSchema, timeSchema]));
const arrivalSchema = z.tuple([z.string().min(1), timeSchema]);
const friendSchema = z.tuple([
  z.string().min(1),
  z.string().min(1),
  availabilitySchema,
  z.int().positive(),
]);
const travelFromLocationSchema = z.record(z.string(), z.int().nonnegative());
const meetingRowSchema = z.object({
  constraints: z.tuple([arrivalSchema]).rest(friendSchema),
  dist_matrix: z.record(z.string(), travelFromLocationSchema),
  prompt_0shot: z.string().min(1),
  golden_plan: z.array(z.string().min(1)),
  num_people: z.int().positive(),
});

type SourcePin = (typeof pins)[keyof typeof pins];
type LoadedSource = { tasks: EvalTask[]; source: JsonValue };

function verifiedSource(bytes: Buffer, pin: SourcePin): string {
  const digest = sha256(bytes);
  if (digest !== pin.sha256) {
    throw new Error(`SHA-256 mismatch for ${pin.filename}: expected ${pin.sha256}, got ${digest}.`);
  }
  return bytes.toString("utf8");
}

async function readSource(cacheDirectory: string, pin: SourcePin): Promise<string> {
  const filename = path.join(cacheDirectory, pin.filename);
  try {
    return verifiedSource(await readFile(filename), pin);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }

  const response = await fetch(pin.url, { redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (!response.ok)
    throw new Error(`Download failed for ${pin.url}: HTTP ${String(response.status)}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const content = verifiedSource(bytes, pin);
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return content;
}

function toMinute(time: string): number {
  const hour = Number(time.slice(0, -5));
  const minute = Number(time.slice(-4, -2));
  return (hour % 12) * 60 + minute + (time.endsWith("PM") ? 720 : 0);
}

function readBbeh(content: string): LoadedSource {
  const { examples } = bbehSchema.parse(JSON.parse(content));
  const rows = Object.entries(bbehRowsByFamily).flatMap(([family, indices]) =>
    indices.map((index) => {
      const row = examples[index];
      if (row === undefined) throw new Error(`BBEH Mini row ${String(index)} is missing.`);
      const task: EvalTask = {
        id: `bbeh-mini-${String(index)}`,
        category: "logic",
        prompt: row.input,
        graderId: "bbeh-match-v1",
        expectedAnswer: row.target,
      };
      return { task, origin: { taskId: task.id, rowIndex: index, family } };
    }),
  );
  return {
    tasks: rows.map(({ task }) => task),
    source: {
      ...pins.bbeh,
      selection: "Eight Mini rows per selected family. Row indices are zero-based.",
      rows: rows.map(({ origin }) => origin),
    },
  };
}

const originalMeetingResponseInstruction = "Your response should start with 'SOLUTION:'.";
const meetingResponseInstruction =
  'Return only a JSON array in chronological order. Each entry must have exactly the keys "meetingId" (the friend’s name as written above), "startMinute", and "endMinute" (integer minutes since midnight in local time, such as 540 for 9:00AM). Use the listed direct travel time between successive meeting locations and from the arrival location to the first meeting.';

function readMeetings(content: string): LoadedSource {
  const source = z.record(z.string(), z.json()).parse(JSON.parse(content));
  const rows = meetingRows.map((index) => {
    const upstreamId = `meeting_planning_example_${String(index)}`;
    const row = meetingRowSchema.parse(source[upstreamId]);
    const [[startLocation, dayStart], ...people] = row.constraints;
    const schedule = row.golden_plan
      .filter((step) => step.startsWith("You meet "))
      .map((step) => {
        const match = /^You meet (.+) for \d+ minutes from (\S+) to (\S+)\.$/.exec(step);
        const result = z
          .tuple([z.string().min(1), timeSchema, timeSchema])
          .safeParse(match?.slice(1));
        if (!result.success)
          throw new Error(`Unsupported golden meeting in ${upstreamId}: ${step}`);
        const [meetingId, startMinute, endMinute] = result.data;
        return { meetingId, startMinute, endMinute };
      });
    if (
      people.length !== row.num_people ||
      !row.prompt_0shot.endsWith(originalMeetingResponseInstruction)
    ) {
      throw new Error(`Unexpected zero-shot meeting row: ${upstreamId}.`);
    }
    const task: EvalTask = {
      id: `natural-plan-meeting-${String(index)}`,
      category: "planning",
      prompt: row.prompt_0shot.replace(
        originalMeetingResponseInstruction,
        meetingResponseInstruction,
      ),
      graderId: "natural-plan-meeting-v2",
      expectedAnswer: JSON.stringify(schedule),
      graderData: {
        dayStart,
        dayEnd: 1440,
        startLocation,
        travelMinutes: row.dist_matrix,
        meetings: people.map(([id, location, [earliestStart, latestEnd], durationMinutes]) => ({
          id,
          location,
          earliestStart,
          latestEnd,
          durationMinutes,
        })),
        targetMeetingCount: schedule.length,
      },
    };
    return { task, origin: { taskId: task.id, upstreamId, participants: row.num_people } };
  });
  return {
    tasks: rows.map(({ task }) => task),
    source: {
      ...pins.meeting,
      selection: "Five test rows per stratum from three through ten participants.",
      adaptation: "Zero-shot scheduling prompts with a JSON answer contract and direct travel.",
      rows: rows.map(({ origin }) => origin),
    },
  };
}

function readGsm8k(content: string): LoadedSource {
  const examples = parseJsonLines(content, gsm8kRowSchema, "GSM8K test split");
  const rows = gsm8kRows.map((index) => {
    const row = examples[index];
    const answer = /(?:^|\n)#### (-?\d+(?:,\d{3})*(?:\.\d+)?)\s*$/.exec(row?.answer ?? "")?.[1];
    if (row === undefined || answer === undefined) {
      throw new Error(`Missing GSM8K question or numeric answer on row ${String(index)}.`);
    }
    const task: EvalTask = {
      id: `gsm8k-easy-${String(index)}`,
      category: "easy",
      prompt: `${row.question}\n\nReturn only the numeric answer, without units.`,
      graderId: "numeric-exact-v1",
      expectedAnswer: answer,
    };
    return { task, origin: { taskId: task.id, rowIndex: index } };
  });
  return {
    tasks: rows.map(({ task }) => task),
    source: {
      ...pins.gsm8k,
      selection: "Short test questions with two worked calculations. Row indices are zero-based.",
      adaptation: "Prompts request a bare numeric final answer.",
      rows: rows.map(({ origin }) => origin),
    },
  };
}

export async function loadPublicTasks(
  cacheDirectory: string,
): Promise<{ tasks: EvalTask[]; sources: JsonValue }> {
  await mkdir(cacheDirectory, { recursive: true });
  const [bbeh, meeting, gsm8k] = await Promise.all([
    readSource(cacheDirectory, pins.bbeh).then(readBbeh),
    readSource(cacheDirectory, pins.meeting).then(readMeetings),
    readSource(cacheDirectory, pins.gsm8k).then(readGsm8k),
  ]);
  return {
    tasks: [...bbeh.tasks, ...meeting.tasks, ...gsm8k.tasks],
    sources: {
      "bbeh-mini": bbeh.source,
      "natural-plan-meeting": meeting.source,
      "gsm8k-easy": gsm8k.source,
    },
  };
}
