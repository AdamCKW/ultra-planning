import { z } from "zod";

import { jsonValueSchema } from "./json.js";

export const BASELINE_TOOL_NAME = "sequentialthinking";

export const CONDITIONS = ["no-mcp", "baseline", "ultrathinking"] as const;
export const conditionSchema = z.enum(CONDITIONS);
export const EASY_CONDITIONS = ["no-mcp", "ultrathinking"] as const satisfies readonly Condition[];
export type Condition = z.infer<typeof conditionSchema>;

export const phaseSchema = z.enum(["pilot", "tuning", "scored", "easy", "hint", "other"]);

export const providerSchema = z.enum([
  "anthropic",
  "openai-chat",
  "openai-responses",
  "openai-compatible",
  "fixture",
]);
export type ModelProvider = z.infer<typeof providerSchema>;

export const graderIdSchema = z.enum([
  "exact-answer-v1",
  "numeric-exact-v1",
  "aime-integer-v1",
  "bbeh-match-v1",
  "natural-plan-calendar-v1",
  "natural-plan-meeting-v1",
  "code-sandbox-v1",
]);

export const evalTaskSchema = z
  .object({
    id: z.string().min(1),
    category: z.string().min(1),
    prompt: z.string().min(1),
    expectedAnswer: z.string().min(1),
    graderId: graderIdSchema.default("exact-answer-v1"),
    graderData: jsonValueSchema.optional(),
  })
  .strict();
export type EvalTask = z.infer<typeof evalTaskSchema>;

const tokenUsageSchema = z.object({
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  totalTokens: z.number().nullable(),
  cachedInputTokens: z.number().nullable(),
  reasoningTokens: z.number().nullable(),
});
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

/* oxlint-disable unicorn/max-nested-calls -- nested Zod schemas make the external JSON contract explicit. */
const stepLogSchema = z.object({
  stepNumber: z.number().int().nonnegative(),
  finishReason: z.string(),
  toolCalls: z.array(z.object({ name: z.string(), input: jsonValueSchema })),
  usage: tokenUsageSchema,
  estimatedCostUsd: z.number(),
  actualCostUsd: z.number().nullable(),
  markedNudges: z.number().int().nonnegative(),
});
/* oxlint-enable unicorn/max-nested-calls */
export type StepLog = z.infer<typeof stepLogSchema>;

const checkTransitionSchema = z.object({
  beforeAnswer: z.string(),
  afterAnswer: z.string(),
  beforeCorrect: z.boolean().nullable(),
  afterCorrect: z.boolean().nullable(),
  transition: z.enum([
    "wrong-to-right",
    "right-to-wrong",
    "wrong-to-wrong",
    "right-to-right",
    "ungraded",
  ]),
  gradingError: z.string().nullable().optional(),
});
export type CheckTransition = z.infer<typeof checkTransitionSchema>;

export const evalRunResultSchema = z.object({
  runId: z.string(),
  phase: phaseSchema,
  modelSlot: z.string(),
  provider: providerSchema,
  model: z.string(),
  taskId: z.string(),
  category: z.string(),
  prompt: z.string(),
  systemPrompt: z.string(),
  expectedAnswer: z.string(),
  condition: conditionSchema,
  repeat: z.number().int().positive(),
  status: z.enum(["completed", "no-answer", "step-limit", "failed", "budget-exhausted"]),
  answer: z.string().nullable(),
  correct: z.boolean().nullable(),
  error: z.string().nullable(),
  errorKind: z.string().nullable(),
  toolCallCount: z.number().int().nonnegative(),
  toolCalled: z.boolean(),
  thoughtCount: z.number().int().nonnegative(),
  markedNudgeCount: z.number().int().nonnegative(),
  checkTransitions: z.array(checkTransitionSchema),
  steps: z.array(stepLogSchema),
  wallTimeMs: z.number().nonnegative(),
  stopReason: z.string(),
  gradingStatus: z.enum(["graded", "ungraded"]).optional(),
  gradingError: z.string().nullable().optional(),
});
export type EvalRunResult = z.infer<typeof evalRunResultSchema>;
