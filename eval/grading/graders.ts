import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { jsonObjectSchema } from "../shared/json.js";

import { gradeCodeCandidate } from "./code-sandbox.js";

import type { EvalTask, RevisionCheck } from "../shared/schema.js";
import type { CodeExecutor, CodeSandboxConfig } from "./code-sandbox.js";

type GradableTask = Pick<EvalTask, "graderId" | "expectedAnswer" | "graderData">;

export interface TaskGrade {
  status: "graded" | "ungraded";
  correct: boolean | null;
  reason: string | null;
}

interface GradeTaskOptions {
  codeSandbox?: CodeSandboxConfig | undefined;
  codeExecutor?: CodeExecutor;
}

interface CalendarSlot {
  day: string;
  start: number;
  end: number;
}

interface Rational {
  numerator: bigint;
  denominator: bigint;
}

const finalAnswerMarkers = ["####", "the answer is", "answer:", "final answer:"];
export const BBEH_EVALUATOR_REVISION = "80d12ca916b7158f22293fcf3144f4d3d854d4be";

const diagnosisSchema = z.strictObject({ cause: z.string().min(1), observation: jsonObjectSchema });

function parseDiagnosis(text: string): z.infer<typeof diagnosisSchema> | undefined {
  const json = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1");
  try {
    const result = diagnosisSchema.safeParse(JSON.parse(json));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

function normalizeAnswer(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replaceAll(/^```(?:\w+)?\s*|\s*```$/g, "")
    .replaceAll(/\s+/g, " ")
    .replaceAll(/[.!?]+$/g, "")
    .toLocaleLowerCase("en-US");
}

function finalAnswer(value: string): string | null {
  let lastBoxed: string | null = null;
  for (const boxed of value.matchAll(/\\boxed\{([^{}]+)\}/g)) {
    lastBoxed = boxed[1] ?? null;
  }
  if (lastBoxed !== null) return lastBoxed.trim();
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line === undefined) continue;
    const normalizedLine = line.toLocaleLowerCase("en-US");
    for (const marker of finalAnswerMarkers) {
      const markerIndex = normalizedLine.lastIndexOf(marker);
      if (markerIndex === -1) continue;
      const answer = line
        .slice(markerIndex + marker.length)
        .replace(/^\s*[:=]?\s*/, "")
        .trim();
      if (answer.length > 0) return answer;
    }
  }
  return lines.at(-1) ?? null;
}

function gcd(left: bigint, right: bigint): bigint {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return a === 0n ? 1n : a;
}

function rational(numerator: bigint, denominator: bigint): Rational | null {
  if (denominator === 0n) return null;
  const sign = denominator < 0n ? -1n : 1n;
  const divisor = gcd(numerator, denominator);
  return {
    numerator: (numerator / divisor) * sign,
    denominator: (denominator / divisor) * sign,
  };
}

function parseRational(value: string): Rational | null {
  const cleaned = value
    .trim()
    .replaceAll("$", "")
    .replaceAll(/\\[()[\]]/g, "")
    .replaceAll(/\\text\{[^{}]*\}/g, "")
    .replaceAll(",", "")
    .trim();
  const latexFraction = /^\\frac\{(-?\d+)\}\{(-?\d+)\}$/.exec(cleaned);
  if (latexFraction?.[1] !== undefined && latexFraction[2] !== undefined) {
    return rational(BigInt(latexFraction[1]), BigInt(latexFraction[2]));
  }
  const fraction = /^(-?\d+)\s*\/\s*(-?\d+)$/.exec(cleaned);
  if (fraction?.[1] !== undefined && fraction[2] !== undefined) {
    return rational(BigInt(fraction[1]), BigInt(fraction[2]));
  }
  const decimal = /^(-?)(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (decimal?.[2] === undefined) return null;
  const sign = decimal[1] === "-" ? -1n : 1n;
  const fractionDigits = decimal[3] ?? "";
  const denominator = 10n ** BigInt(fractionDigits.length);
  const numerator = BigInt(`${decimal[2]}${fractionDigits}`) * sign;
  return rational(numerator, denominator);
}

type RevisionCheckResult =
  | { status: "pass" }
  | { status: "fail" | "inconclusive"; evidence: string };

export function checkRevisionAnswer(check: RevisionCheck, candidate: string): RevisionCheckResult {
  const final = finalAnswer(candidate);
  const value = final
    ?.replace(/\.$/, "")
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .trim();
  const parsed =
    value === undefined ||
    /\\text\{/.test(value) ||
    (value.includes(",") && !/^\$?-?\d{1,3}(?:,\d{3})+(?:\.\d+)?\$?$/.test(value))
      ? null
      : parseRational(value);
  if (parsed === null) {
    return {
      status: "inconclusive",
      evidence: "Could not extract a supported numeric answer.",
    };
  }
  if (parsed.denominator !== 1n) {
    return {
      status: "fail",
      evidence: `The answer ${parsed.numerator.toString()}/${parsed.denominator.toString()} must be an integer.`,
    };
  }

  const answer = parsed.numerator;
  const { minimum, maximum, multipleOf } = check;
  const violations: string[] = [];
  if (minimum !== undefined && answer < BigInt(minimum)) {
    violations.push(`The answer is ${answer.toString()}, below the minimum of ${String(minimum)}.`);
  }
  if (maximum !== undefined && answer > BigInt(maximum)) {
    violations.push(`The answer is ${answer.toString()}, above the maximum of ${String(maximum)}.`);
  }
  if (multipleOf !== undefined && answer % BigInt(multipleOf) !== 0n) {
    violations.push(`${answer.toString()} is not a multiple of ${String(multipleOf)}.`);
  }
  return violations.length === 0
    ? { status: "pass" }
    : { status: "fail", evidence: violations.join(" ") };
}

function isSameRational(left: Rational, right: Rational): boolean {
  return left.numerator === right.numerator && left.denominator === right.denominator;
}

function sameRational(left: string, right: string): boolean | null {
  const leftRational = parseRational(left);
  const rightRational = parseRational(right);
  return leftRational === null || rightRational === null
    ? null
    : isSameRational(leftRational, rightRational);
}

function stripOfficialBbehLatex(response: string): string {
  let result = response;
  if (result.startsWith("$") && result.endsWith("$")) result = result.slice(1, -1);
  if (result.includes("boxed{") && result.endsWith("}")) {
    result = result.split("boxed{", 2)[1]?.slice(0, -1) ?? result;
  }
  if (result.includes("text{") && result.endsWith("}")) {
    result = result.split("text{", 2)[1]?.slice(0, -1) ?? result;
  }
  if (result.includes("texttt{") && result.endsWith("}")) {
    result = result.split("texttt{", 2)[1]?.slice(0, -1) ?? result;
  }
  return result;
}

function extractOfficialBbehAnswer(sample: string): string {
  const answerPrefixes = [
    "The answer is:",
    "The final answer is ",
    "The final answer is: ",
    "The answer is ",
  ];
  let answer = sample;
  for (const prefix of answerPrefixes) {
    if (answer.includes(prefix)) answer = answer.split(prefix).at(-1)?.trim() ?? answer;
  }
  if (answer.endsWith(".")) answer = answer.slice(0, -1);
  return stripOfficialBbehLatex(answer);
}

function parsePythonFloat(value: string): number {
  if (/^[+-]?(?:inf|infinity)$/i.test(value)) return value.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(value)) return NaN;
  return Number(value);
}

function isPythonFloatEquality(left: string, right: string): boolean {
  const pythonFloatPattern =
    /^[+-]?(?:nan|inf(?:inity)?|(?:(?:\d+\.?\d*)|(?:\.\d+))(?:e[+-]?\d+)?)$/i;
  return (
    pythonFloatPattern.test(left) &&
    pythonFloatPattern.test(right) &&
    parsePythonFloat(left) === parsePythonFloat(right)
  );
}

function isOfficialBbehFuzzyMatch(prediction: string, reference: string): boolean {
  if (prediction === reference) return true;
  if (prediction.length === 3 && prediction.startsWith("(") && prediction.endsWith(")")) {
    return prediction[1] === reference;
  }
  if (reference.length === 3 && reference.startsWith("(") && reference.endsWith(")")) {
    return reference[1] === prediction;
  }
  if (
    isPythonFloatEquality(prediction, reference) ||
    prediction.replaceAll("'", "") === reference.replaceAll("'", "") ||
    `[${reference}]` === prediction ||
    `[${prediction}]` === reference
  )
    return true;
  return prediction.endsWith("?") && prediction.slice(0, -1) === reference;
}

/** Matches bbeh/evaluate.py at BBEH_EVALUATOR_REVISION. */
export function isBbehOfficialAnswerCorrect(sample: string, reference: string): boolean {
  let prediction = extractOfficialBbehAnswer(sample.trim()).toLocaleLowerCase("en-US");
  prediction = prediction.replaceAll(", ", ",").replaceAll("**", "");
  prediction = prediction.split("\n", 1)[0] ?? "";
  if (prediction.endsWith(".")) prediction = prediction.slice(0, -1);
  const normalizedReference = reference.trim().toLocaleLowerCase("en-US").replaceAll(", ", ",");
  return isOfficialBbehFuzzyMatch(prediction, normalizedReference);
}

function gradeNumeric(answer: string, expected: string, isAimeRange: boolean): TaskGrade {
  const final = finalAnswer(answer);
  const expectedFinal = finalAnswer(expected);
  if (final === null || expectedFinal === null) {
    return ungraded("Could not extract a final numeric answer.");
  }
  const answerRational = parseRational(final);
  const expectedRational = parseRational(expectedFinal);
  if (answerRational === null || expectedRational === null) {
    return ungraded("Numeric answer format is unsupported by the deterministic grader.");
  }
  const isAimeAnswer =
    answerRational.denominator === 1n &&
    answerRational.numerator >= 0n &&
    answerRational.numerator <= 999n;
  return isAimeRange && !isAimeAnswer
    ? graded(false, "AIME answers must be integers from 0 through 999.")
    : graded(isSameRational(answerRational, expectedRational));
}

function parseCalendarSlot(value: string): CalendarSlot | null {
  const match =
    /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s*,\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\b/i.exec(
      value,
    );
  if (
    match?.[1] === undefined ||
    match[2] === undefined ||
    match[3] === undefined ||
    match[4] === undefined ||
    match[5] === undefined
  ) {
    return null;
  }
  const startHour = Number(match[2]);
  const startMinute = Number(match[3]);
  const endHour = Number(match[4]);
  const endMinute = Number(match[5]);
  if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59) return null;
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  return end <= start ? null : { day: match[1].slice(0, 3).toLocaleLowerCase("en-US"), start, end };
}

const travelMinutesByDestinationSchema = z.record(z.string(), z.number().int().nonnegative());
const meetingConstraintSchema = z.object({
  id: z.string().min(1),
  location: z.string().min(1),
  durationMinutes: z.number().int().positive(),
  earliestStart: z.number().int().min(0).max(1439),
  latestEnd: z.number().int().min(1).max(1440),
});

const meetingConstraintsSchema = z
  .object({
    dayStart: z.number().int().min(0).max(1439),
    dayEnd: z.number().int().min(1).max(1440),
    startLocation: z.string().min(1),
    travelMinutes: z.record(z.string(), travelMinutesByDestinationSchema),
    meetings: z.array(meetingConstraintSchema),
    targetMeetingCount: z.number().int().nonnegative(),
  })
  .strict();

const meetingScheduleSchema = z.array(
  z
    .object({
      meetingId: z.string().min(1),
      startMinute: z.number().int().min(0).max(1439),
      endMinute: z.number().int().min(1).max(1440),
    })
    .strict(),
);
const codeTestSchema = z.object({ input: z.string(), expectedOutput: z.string() }).strict();

const codeGraderDataSchema = z.object({
  tests: z.array(codeTestSchema).min(1),
});

type MeetingConstraints = z.infer<typeof meetingConstraintsSchema>;
type MeetingSchedule = z.infer<typeof meetingScheduleSchema>;

function parseMeetingConstraints(value: EvalTask["graderData"]): MeetingConstraints | null {
  const parsed = meetingConstraintsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function parseMeetingSchedule(value: string): MeetingSchedule | null {
  const trimmed = value.trim().replaceAll(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    const parsed = meetingScheduleSchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function validMeetingCount(schedule: MeetingSchedule, constraints: MeetingConstraints): number {
  const byId = new Map(constraints.meetings.map((meeting) => [meeting.id, meeting]));
  const scheduled = new Set<string>();
  let previousEnd = constraints.dayStart;
  let previousLocation = constraints.startLocation;
  let validCount = 0;
  for (const item of schedule) {
    const meeting = byId.get(item.meetingId);
    if (meeting === undefined || scheduled.has(item.meetingId)) continue;
    const travel = constraints.travelMinutes[previousLocation]?.[meeting.location];
    if (travel === undefined) continue;
    const hasRoomForTravel = item.startMinute >= previousEnd + travel;
    const isInsideWindow =
      item.startMinute >= meeting.earliestStart && item.endMinute <= meeting.latestEnd;
    const hasDuration = item.endMinute - item.startMinute === meeting.durationMinutes;
    const isInsideDay =
      item.startMinute >= constraints.dayStart && item.endMinute <= constraints.dayEnd;
    const isNoOverlap = item.startMinute >= previousEnd;
    scheduled.add(item.meetingId);
    if (!(hasRoomForTravel && isInsideWindow && hasDuration && isInsideDay && isNoOverlap))
      continue;
    validCount += 1;
    previousEnd = item.endMinute;
    previousLocation = meeting.location;
  }
  return validCount;
}

function isValidMeetingSchedule(
  schedule: MeetingSchedule,
  constraints: MeetingConstraints,
): boolean {
  if (schedule.length !== constraints.targetMeetingCount) return false;
  const byId = new Map(constraints.meetings.map((meeting) => [meeting.id, meeting]));
  const scheduled = new Set<string>();
  let previousEnd = constraints.dayStart;
  let previousLocation = constraints.startLocation;
  for (const item of schedule) {
    const meeting = byId.get(item.meetingId);
    if (meeting === undefined || scheduled.has(item.meetingId)) return false;
    const travel =
      previousLocation === meeting.location
        ? 0
        : constraints.travelMinutes[previousLocation]?.[meeting.location];
    if (travel === undefined) return false;
    const hasRoomForTravel = item.startMinute >= previousEnd + travel;
    const isInsideWindow =
      item.startMinute >= meeting.earliestStart && item.endMinute <= meeting.latestEnd;
    const hasDuration = item.endMinute - item.startMinute >= meeting.durationMinutes;
    if (!(
      hasRoomForTravel &&
      isInsideWindow &&
      hasDuration &&
      item.endMinute <= constraints.dayEnd
    ))
      return false;
    scheduled.add(item.meetingId);
    previousEnd = item.endMinute;
    previousLocation = meeting.location;
  }
  return true;
}

function ungraded(reason: string): TaskGrade {
  return { status: "ungraded", correct: null, reason };
}

function graded(isCorrect: boolean, reason: string | null = null): TaskGrade {
  return { status: "graded", correct: isCorrect, reason };
}

const evidenceGraderDataSchema = z.strictObject({
  answerField: z.enum(["answer", "label"]),
  acceptedAnswers: z.array(z.string().min(1)).optional(),
  candidateParagraphIds: z.array(z.string().min(1)).min(1),
  goldParagraphIds: z.array(z.string().min(1)),
});
const evidenceAnswerTextSchema = z.string().min(1);
const evidenceSupportIdsSchema = z.array(z.string());
const evidenceAnswerObjectSchema = z.strictObject({
  answer: evidenceAnswerTextSchema,
  support: evidenceSupportIdsSchema,
});
const evidenceLabelObjectSchema = z.strictObject({
  label: evidenceAnswerTextSchema,
  support: evidenceSupportIdsSchema,
});
const evidenceAnswerSchema = z.union([evidenceAnswerObjectSchema, evidenceLabelObjectSchema]);

export interface EvidenceSupportAssessment extends TaskGrade {
  answerCorrect: boolean | null;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

export function assessEvidenceSupportAnswer(
  task: Pick<EvalTask, "expectedAnswer" | "graderData">,
  answer: string,
): EvidenceSupportAssessment {
  const parsedData = evidenceGraderDataSchema.safeParse(task.graderData);
  if (!parsedData.success) {
    return {
      ...ungraded("Evidence task is missing its answer field or paragraph IDs."),
      answerCorrect: null,
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 0,
    };
  }
  const { answerField, candidateParagraphIds, goldParagraphIds } = parsedData.data;
  const candidates = new Set(candidateParagraphIds);
  const gold = new Set(goldParagraphIds);
  if (
    candidates.size !== candidateParagraphIds.length ||
    gold.size !== goldParagraphIds.length ||
    [...gold].some((paragraphId) => !candidates.has(paragraphId))
  ) {
    return {
      ...ungraded("Evidence task paragraph IDs must be unique, with every gold ID in the prompt."),
      answerCorrect: null,
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 0,
    };
  }

  const responseText = answer.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1");
  let response: z.infer<typeof evidenceAnswerSchema> | undefined;
  try {
    const parsed = evidenceAnswerSchema.safeParse(JSON.parse(responseText));
    if (parsed.success) response = parsed.data;
  } catch {
    response = undefined;
  }
  const answerValue =
    response === undefined
      ? undefined
      : "answer" in response
        ? answerField === "answer"
          ? response.answer
          : undefined
        : answerField === "label"
          ? response.label
          : undefined;
  const predicted = new Set(response?.support ?? []);
  const truePositives = [...predicted].filter((paragraphId) => gold.has(paragraphId)).length;
  const falsePositives = [...predicted].filter((paragraphId) => !gold.has(paragraphId)).length;
  const falseNegatives = [...gold].filter((paragraphId) => !predicted.has(paragraphId)).length;
  const acceptedAnswers = [task.expectedAnswer, ...(parsedData.data.acceptedAnswers ?? [])].map(
    normalizeAnswer,
  );
  const answerCorrect =
    answerValue !== undefined && acceptedAnswers.includes(normalizeAnswer(answerValue));
  const failures = [
    ...(!answerCorrect ? ["Answer does not match the normalized answer key."] : []),
    ...(falseNegatives > 0
      ? ["Cited paragraph IDs do not cover every gold supporting paragraph."]
      : []),
  ];

  return {
    ...graded(failures.length === 0, failures.length === 0 ? null : failures.join(" ")),
    answerCorrect,
    truePositives,
    falsePositives,
    falseNegatives,
  };
}

function extractPythonCandidate(answer: string): { source: string | null; reason: string | null } {
  if (!answer.includes("```")) return { source: answer.trim(), reason: null };
  const match = /^\s*```([A-Za-z0-9_-]*)\s*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(answer);
  if (match?.[1] === undefined || match[2] === undefined) {
    return {
      source: null,
      reason:
        "Code answer must contain one complete Python 3 code block without surrounding prose.",
    };
  }
  if (match[1] !== "" && !["python", "py"].includes(match[1].toLocaleLowerCase("en-US"))) {
    return {
      source: null,
      reason: `Unsupported code language: ${match[1]}. Only Python 3 is configured.`,
    };
  }
  return { source: match[2].trim(), reason: null };
}

export async function gradeTaskAnswer(
  task: GradableTask,
  answer: string,
  options: GradeTaskOptions = {},
): Promise<TaskGrade> {
  switch (task.graderId) {
    case "debugging-diagnosis-v1": {
      const expected = parseDiagnosis(task.expectedAnswer);
      if (expected === undefined) return ungraded("Invalid debugging answer key.");
      const actual = parseDiagnosis(answer);
      return graded(isDeepStrictEqual(actual, expected));
    }
    case "evidence-support-v1": {
      return assessEvidenceSupportAnswer(task, answer);
    }
    case "exact-answer-v1": {
      const final = finalAnswer(answer);
      const expected = finalAnswer(task.expectedAnswer);
      return final === null || expected === null
        ? ungraded("Final answer could not be extracted.")
        : graded(
            sameRational(final, expected) ?? normalizeAnswer(final) === normalizeAnswer(expected),
          );
    }
    case "numeric-exact-v1": {
      return gradeNumeric(answer, task.expectedAnswer, false);
    }
    case "aime-integer-v1": {
      return gradeNumeric(answer, task.expectedAnswer, true);
    }
    case "bbeh-match-v1": {
      return graded(isBbehOfficialAnswerCorrect(answer, task.expectedAnswer));
    }
    case "natural-plan-calendar-v1": {
      const slot = parseCalendarSlot(answer);
      const expected = parseCalendarSlot(task.expectedAnswer);
      return slot === null || expected === null
        ? ungraded("Calendar answer does not contain a supported Day, H:MM - H:MM slot.")
        : graded(
            slot.day === expected.day && slot.start === expected.start && slot.end === expected.end,
            "NATURAL PLAN calendar uses exact parsed-slot matching; valid alternatives may be marked wrong.",
          );
    }
    case "natural-plan-meeting-v1": {
      const constraints = parseMeetingConstraints(task.graderData);
      const schedule = parseMeetingSchedule(answer);
      return constraints === null || schedule === null
        ? ungraded("Meeting constraints or schedule JSON is missing or unsupported.")
        : graded(
            validMeetingCount(schedule, constraints) === constraints.targetMeetingCount,
            "Meeting plans are checked for travel, windows, durations, conflicts and gold valid-meeting count.",
          );
    }
    case "natural-plan-meeting-v2": {
      const constraints = parseMeetingConstraints(task.graderData);
      if (constraints === null) return ungraded("Meeting constraints are missing or unsupported.");
      const schedule = parseMeetingSchedule(answer);
      return schedule === null
        ? graded(false, "Answer must contain a schedule in the requested JSON format.")
        : graded(
            isValidMeetingSchedule(schedule, constraints),
            "Every meeting must satisfy travel, availability, minimum duration, and scheduling constraints. The total must match the gold count.",
          );
    }
    case "code-sandbox-v1": {
      if (options.codeSandbox === undefined) {
        return ungraded("No pinned isolated code sandbox is configured.");
      }
      const data = codeGraderDataSchema.safeParse(task.graderData);
      if (!data.success) return ungraded("Code task is missing frozen test cases.");
      const candidate = extractPythonCandidate(answer);
      if (candidate.source === null) {
        return ungraded(candidate.reason ?? "Unsupported Python source format.");
      }
      try {
        const grade = await gradeCodeCandidate(
          candidate.source,
          data.data.tests,
          options.codeSandbox,
          options.codeExecutor,
        );
        return grade;
      } catch (error) {
        return ungraded(
          `Isolated Python 3 grader unavailable: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
