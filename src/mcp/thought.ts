import { createHash, randomBytes } from "node:crypto";

import { z } from "zod";

export const thoughtInputSchema = z.object({
  kind: z
    .enum(["plan", "step", "check", "final"])
    .describe("Choose the kind that fits the work at hand."),
  content: z
    .string()
    .min(1)
    .describe("Write the shortest useful Thought: an approach, next step, or specific check."),
  answer: z
    .string()
    .optional()
    .describe(
      "Include your candidate answer to track when it stays the same or returns to an earlier answer.",
    ),
  digest: z
    .string()
    .optional()
    .describe("Pass the digest from the previous call to continue Nudge tracking."),
});
type ThoughtInput = z.infer<typeof thoughtInputSchema>;
type ThoughtKind = ThoughtInput["kind"];

type Fingerprints = [content: Buffer, answer: Buffer | null];

interface DigestState {
  count: bigint;
  recent: Fingerprints[];
}

const DIGEST_VERSION = 3;
const FINGERPRINT_BYTES = 5;
const RECENT_THOUGHTS = 3;
const NONCE_BYTES = 6;
const VERSION_OFFSET = 0;
const COUNT_OFFSET = 1;
const RECENT_COUNT_OFFSET = 9;
const ANSWER_MASK_OFFSET = 10;
const RECENT_OFFSET = 11;
const NONCE_OFFSET = RECENT_OFFSET + RECENT_THOUGHTS * FINGERPRINT_BYTES * 2;
const DIGEST_BYTES = NONCE_OFFSET + NONCE_BYTES;
const MAX_DIGEST_CHARACTERS = 120;
const MAX_DIGEST_COUNT = (1n << 64n) - 1n;

export const DEFAULT_SOFT_CAP_THRESHOLD = 10;
export const NUDGE_MARKER = "[Nudge]";

const guidance: Record<ThoughtKind, string> = {
  plan: "If a plan helps, start with the part most likely to decide the answer.",
  step: "Use relevant results so far to work through the next step.",
  check:
    "Verify by re-solving independently; only change your answer if you find a concrete, specific error. The tool gives guidance without verifying your Check.",
  final: "Give the user your answer now.",
};

const nudgeGuidance =
  "If you can answer now, answer the user or use `final`. Make another call only to resolve a specific remaining uncertainty.";
const softCapNudge = `${NUDGE_MARKER} You have reached the suggested Thought count. ${nudgeGuidance}`;
const stableAnswerNudge = `${NUDGE_MARKER} Your candidate answer has stayed the same. ${nudgeGuidance}`;
const duplicateNudge = `${NUDGE_MARKER} This Thought repeats an earlier Thought. ${nudgeGuidance}`;
const oscillationNudge = `${NUDGE_MARKER} Your candidate answer has returned to an earlier alternative. Identify what evidence would distinguish the alternatives. ${nudgeGuidance}`;

function fingerprint(value: string): Buffer {
  return createHash("sha256")
    .update(value.normalize("NFC").trim().replaceAll(/\s+/gu, " "))
    .digest()
    .subarray(0, FINGERPRINT_BYTES);
}

function decodeDigest(digest: string | undefined): DigestState | undefined {
  if (
    digest === undefined ||
    digest.length > MAX_DIGEST_CHARACTERS ||
    !/^[A-Za-z0-9_-]+$/.test(digest)
  ) {
    return undefined;
  }

  const bytes = Buffer.from(digest, "base64url");
  if (bytes.toString("base64url") !== digest || bytes.length !== DIGEST_BYTES) {
    return undefined;
  }

  const count = bytes.readBigUInt64BE(COUNT_OFFSET);
  if (bytes.readUInt8(VERSION_OFFSET) !== DIGEST_VERSION || count < 1n) {
    return undefined;
  }

  const recentCount = bytes.readUInt8(RECENT_COUNT_OFFSET);
  if (recentCount !== Number(count < RECENT_THOUGHTS ? count : RECENT_THOUGHTS)) {
    return undefined;
  }

  const answerMask = bytes.readUInt8(ANSWER_MASK_OFFSET);
  if ((answerMask & ~((1 << recentCount) - 1)) !== 0) {
    return undefined;
  }

  const recent: Fingerprints[] = [];
  for (let index = 0; index < RECENT_THOUGHTS; index += 1) {
    const offset = RECENT_OFFSET + index * FINGERPRINT_BYTES * 2;
    const contentBytes = bytes.subarray(offset, offset + FINGERPRINT_BYTES);
    const answerBytes = bytes.subarray(offset + FINGERPRINT_BYTES, offset + FINGERPRINT_BYTES * 2);
    const hasAnswer = (answerMask & (1 << index)) !== 0;
    const isUsed = index < recentCount;

    if (
      (!isUsed && contentBytes.some((byte) => byte !== 0)) ||
      (!hasAnswer && answerBytes.some((byte) => byte !== 0))
    ) {
      return undefined;
    }
    if (isUsed) {
      recent.push([Buffer.from(contentBytes), hasAnswer ? Buffer.from(answerBytes) : null]);
    }
  }

  return { count, recent };
}

function encodeDigest(state: DigestState): string {
  const bytes = Buffer.alloc(DIGEST_BYTES);
  bytes.writeUInt8(DIGEST_VERSION, VERSION_OFFSET);
  bytes.writeBigUInt64BE(state.count, COUNT_OFFSET);
  bytes.writeUInt8(state.recent.length, RECENT_COUNT_OFFSET);

  let answerMask = 0;
  for (const [index, [content, answer]] of state.recent.entries()) {
    const offset = RECENT_OFFSET + index * FINGERPRINT_BYTES * 2;
    content.copy(bytes, offset);
    if (answer === null) continue;
    answerMask |= 1 << index;
    answer.copy(bytes, offset + FINGERPRINT_BYTES);
  }
  bytes.writeUInt8(answerMask, ANSWER_MASK_OFFSET);
  randomBytes(NONCE_BYTES).copy(bytes, NONCE_OFFSET);

  return bytes.toString("base64url");
}

export function processThought(input: ThoughtInput, softCapThreshold: number): string {
  const decoded = decodeDigest(input.digest);
  const previous = decoded?.count === MAX_DIGEST_COUNT ? undefined : decoded;
  const count = (previous?.count ?? 0n) + 1n;
  const content = fingerprint(input.content);
  const answer = input.answer === undefined ? null : fingerprint(input.answer);
  const current: Fingerprints = [content, answer];
  const recent = previous?.recent ?? [];
  const nudges: string[] = [];

  const [earlierAnswer, lastAnswer] = recent
    .map(([, previousAnswer]) => previousAnswer)
    .filter((previousAnswer) => previousAnswer !== null)
    .slice(-2);
  if (answer !== null && earlierAnswer !== undefined && lastAnswer !== undefined) {
    if (earlierAnswer.equals(answer) && lastAnswer.equals(answer)) {
      nudges.push(stableAnswerNudge);
    } else if (earlierAnswer.equals(answer)) {
      nudges.push(oscillationNudge);
    }
  }

  if (recent.some(([previousContent]) => previousContent.equals(content))) {
    nudges.push(duplicateNudge);
  }

  if (count === BigInt(softCapThreshold) && input.kind !== "final") {
    nudges.push(softCapNudge);
  }

  const digest = encodeDigest({ count, recent: [...recent, current].slice(-RECENT_THOUGHTS) });
  return [guidance[input.kind], ...nudges, `digest: ${digest}`].join("\n");
}
