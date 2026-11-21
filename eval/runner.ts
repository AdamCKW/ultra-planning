import { createMCPClient } from "@ai-sdk/mcp";
import { StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import { generateText, stepCountIs, type LanguageModel, type LanguageModelUsage } from "ai";
import { z } from "zod";

import { TOOL_NAME } from "../src/server.js";
import { NUDGE_MARKER, thoughtInputSchema } from "../src/thought.js";

import { gradeTaskAnswer } from "./graders.js";
import { jsonValueSchema } from "./json.js";
import { BudgetLimitError } from "./spend.js";
import { BASELINE_TOOL_NAME } from "./types.js";

import type { EvaluationConfig, ModelSlot, StdioServerConfig } from "./config.js";
import type { TaskGrade } from "./graders.js";
import type { JsonValue } from "./json.js";
import type { BudgetLedger, BudgetSnapshot } from "./spend.js";
import type {
  CheckTransition,
  Condition,
  EvalRunResult,
  EvalTask,
  StepLog,
  TokenUsage,
} from "./types.js";
import type { MCPClient } from "@ai-sdk/mcp";

export interface ModelContext {
  condition: Condition;
  task: EvalTask;
  repeat: number;
}

export type ModelFactory = (slot: ModelSlot, context: ModelContext) => LanguageModel;

export interface EvaluationSummary {
  rows: number;
  completed: number;
  failed: number;
  budgetExhausted: number;
  stepLimited: number;
  noAnswer: number;
  incorrect: number;
  toolCallRate: number;
  accuracyConditionalOnCalling: number | null;
  wrongToRightAfterCheck: number;
  rightToWrongAfterCheck: number;
  markedNudges: number;
  thoughts: number;
  inputTokens: number;
  outputTokens: number;
  spendUsd: number;
  reservedUsd: number;
}

export interface RunEvaluationOptions {
  config: EvaluationConfig;
  tasks: readonly EvalTask[];
  ledger: BudgetLedger;
  createModel: ModelFactory;
  onResult?: (row: EvalRunResult) => void | Promise<void>;
}

export interface RunEvaluationResult {
  rows: EvalRunResult[];
  summary: EvaluationSummary;
}

interface ConditionTools {
  server: StdioServerConfig;
  thoughtTool: string;
}

interface ToolCallRecord {
  name: string;
  input: JsonValue;
}

interface ReservationRecord {
  id: string;
  estimatedCostUsd: number;
}

interface FormattedError {
  message: string;
  kind: string;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- accepts any thrown value; the `unknown` keyword is banned in this repo.
export function formatError<Thrown>(error: Thrown): FormattedError {
  return error instanceof Error
    ? { message: error.message, kind: error.name }
    : { message: String(error), kind: "Error" };
}

function usageForRow(usage: LanguageModelUsage): TokenUsage {
  return {
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    totalTokens: usage.totalTokens ?? null,
    cachedInputTokens: usage.inputTokenDetails.cacheReadTokens ?? null,
    reasoningTokens: usage.outputTokenDetails.reasoningTokens ?? null,
  };
}

function observedCostUsd(usage: TokenUsage, slot: ModelSlot): number | null {
  return usage.inputTokens === null || usage.outputTokens === null
    ? null
    : (usage.inputTokens * slot.inputUsdPerMillion +
        usage.outputTokens * slot.outputUsdPerMillion) /
        1_000_000;
}

function estimateInputTokens(
  systemPrompt: string,
  taskPrompt: string,
  messages: object,
  toolDescriptions: JsonValue,
): number {
  const serializedRequest = JSON.stringify({
    systemPrompt,
    taskPrompt,
    messages,
    toolDescriptions,
  });
  const serializedBytes = Buffer.byteLength(serializedRequest, "utf8");
  // One token per serialized byte overestimates ordinary text while still
  // allowing for compact or multilingual tokenization. The fixed allowance
  // covers provider framing and hidden request metadata.
  return serializedBytes + 2048;
}

function estimateRequestCostUsd(inputTokens: number, slot: ModelSlot): number {
  return (
    (inputTokens * slot.inputUsdPerMillion + slot.maxOutputTokens * slot.outputUsdPerMillion) /
    1_000_000
  );
}

function checkedAnswer(input: JsonValue): string | undefined {
  let value = input;
  if (typeof input === "string") {
    try {
      value = jsonValueSchema.parse(JSON.parse(input));
    } catch {
      return undefined;
    }
  }
  const thought = thoughtInputSchema.safeParse(value);
  return thought.success && thought.data.kind === "check" ? thought.data.answer : undefined;
}

function textContent(value: JsonValue): string[] {
  const pending: JsonValue[] = [value];
  const textParts: string[] = [];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined) continue;
    if (typeof current === "string") {
      textParts.push(current);
      continue;
    }
    if (Array.isArray(current)) {
      pending.push(...current);
      continue;
    }
    if (typeof current !== "object" || current === null) continue;
    const text = current["text"];
    if (typeof text === "string" && current["type"] === "text") {
      textParts.push(text);
      continue;
    }
    for (const key of ["content", "output", "result"]) {
      const nested = current[key];
      if (nested !== undefined) pending.push(nested);
    }
  }
  return textParts;
}

function countMarkedNudges(value: JsonValue): number {
  const texts = textContent(value);
  return texts.reduce((count, text) => count + text.split(NUDGE_MARKER).length - 1, 0);
}

const toolCallsSchema = z.array(
  z.object({
    toolName: z.string(),
    input: jsonValueSchema,
  }),
);

function collectCalls(value: z.infer<typeof toolCallsSchema>): ToolCallRecord[] {
  return value.map((call) => ({ name: call.toolName, input: call.input }));
}

async function createCheckTransitions(
  toolCalls: readonly ToolCallRecord[],
  finalAnswer: string | null,
  task: EvalTask,
  finalGrade: TaskGrade | null,
  codeSandbox: EvaluationConfig["codeSandbox"],
): Promise<CheckTransition[]> {
  if (finalAnswer === null) return [];
  const isAfterCorrect = finalGrade?.status === "graded" ? finalGrade.correct : null;
  const transitions: CheckTransition[] = [];

  for (const call of toolCalls) {
    if (call.name !== TOOL_NAME) continue;
    const beforeAnswer = checkedAnswer(call.input);
    if (beforeAnswer === undefined || beforeAnswer === finalAnswer) continue;
    const beforeGrade = await gradeTaskAnswer(task, beforeAnswer, { codeSandbox });
    const isBeforeCorrect = beforeGrade.status === "graded" ? beforeGrade.correct : null;
    if (isBeforeCorrect === null || isAfterCorrect === null) {
      transitions.push({
        beforeAnswer,
        afterAnswer: finalAnswer,
        beforeCorrect: isBeforeCorrect,
        afterCorrect: isAfterCorrect,
        transition: "ungraded",
        gradingError:
          beforeGrade.reason ??
          finalGrade?.reason ??
          "The task grader could not grade both answers.",
      });
      continue;
    }
    let transition: CheckTransition["transition"];
    if (!isBeforeCorrect && isAfterCorrect) transition = "wrong-to-right";
    else if (isBeforeCorrect && !isAfterCorrect) transition = "right-to-wrong";
    else if (isBeforeCorrect) transition = "right-to-right";
    else transition = "wrong-to-wrong";
    transitions.push({
      beforeAnswer,
      afterAnswer: finalAnswer,
      beforeCorrect: isBeforeCorrect,
      afterCorrect: isAfterCorrect,
      transition,
    });
  }
  return transitions;
}

function toolsForCondition(
  config: EvaluationConfig,
  condition: Condition,
): ConditionTools | undefined {
  switch (condition) {
    case "no-mcp": {
      return undefined;
    }
    case "baseline": {
      return { server: config.baselineServer, thoughtTool: BASELINE_TOOL_NAME };
    }
    case "ultrathinking": {
      return { server: config.ultrathinkingServer, thoughtTool: TOOL_NAME };
    }
  }
}

function rowIdentity(
  config: EvaluationConfig,
  slot: ModelSlot,
  task: EvalTask,
  condition: Condition,
  repeat: number,
): Pick<
  EvalRunResult,
  | "runId"
  | "phase"
  | "modelSlot"
  | "provider"
  | "model"
  | "taskId"
  | "category"
  | "prompt"
  | "systemPrompt"
  | "expectedAnswer"
  | "condition"
  | "repeat"
> {
  return {
    runId: config.runId,
    phase: config.phase,
    modelSlot: slot.id,
    provider: slot.provider,
    model: slot.model,
    taskId: task.id,
    category: task.category,
    prompt: task.prompt,
    systemPrompt: config.systemPrompt,
    expectedAnswer: task.expectedAnswer,
    condition,
    repeat,
  };
}

function isStepLimitReached(
  stepCount: number,
  finishReason: string | undefined,
  answer: string,
  stepLimit: number,
): boolean {
  return stepCount >= stepLimit && finishReason === "tool-calls" && answer.length === 0;
}

function summarize(rows: readonly EvalRunResult[], budget: BudgetSnapshot): EvaluationSummary {
  const answeredWithTool = rows.filter((row) => row.status === "completed" && row.toolCalled);
  const toolCalledCount = rows.filter((row) => row.toolCalled).length;
  return {
    rows: rows.length,
    completed: rows.filter((row) => row.status === "completed").length,
    failed: rows.filter((row) => row.status === "failed").length,
    budgetExhausted: rows.filter((row) => row.status === "budget-exhausted").length,
    stepLimited: rows.filter((row) => row.status === "step-limit").length,
    noAnswer: rows.filter((row) => row.status === "no-answer").length,
    incorrect: rows.filter((row) => row.status === "completed" && row.correct === false).length,
    toolCallRate: rows.length === 0 ? 0 : toolCalledCount / rows.length,
    accuracyConditionalOnCalling:
      answeredWithTool.length === 0
        ? null
        : answeredWithTool.filter((row) => row.correct === true).length / answeredWithTool.length,
    wrongToRightAfterCheck: rows.reduce(
      (count, row) =>
        count +
        row.checkTransitions.filter((transition) => transition.transition === "wrong-to-right")
          .length,
      0,
    ),
    rightToWrongAfterCheck: rows.reduce(
      (count, row) =>
        count +
        row.checkTransitions.filter((transition) => transition.transition === "right-to-wrong")
          .length,
      0,
    ),
    markedNudges: rows.reduce((count, row) => count + row.markedNudgeCount, 0),
    thoughts: rows.reduce((count, row) => count + row.thoughtCount, 0),
    inputTokens: rows.reduce(
      (count, row) =>
        count + row.steps.reduce((sum, step) => sum + (step.usage.inputTokens ?? 0), 0),
      0,
    ),
    outputTokens: rows.reduce(
      (count, row) =>
        count + row.steps.reduce((sum, step) => sum + (step.usage.outputTokens ?? 0), 0),
      0,
    ),
    spendUsd: budget.spentUsd,
    reservedUsd: budget.reservedUsd,
  };
}

async function runTaskCondition(options: {
  config: EvaluationConfig;
  task: EvalTask;
  slot: ModelSlot;
  condition: Condition;
  repeat: number;
  model: LanguageModel;
  ledger: BudgetLedger;
}): Promise<EvalRunResult> {
  type McpToolSet = Awaited<ReturnType<MCPClient["tools"]>>;
  const { config, task, slot, condition, repeat, model, ledger } = options;
  const startedAt = Date.now();
  const reservationByStep = new Map<number, ReservationRecord>();
  const stepRecords: StepLog[] = [];
  const calls: ToolCallRecord[] = [];
  let client: MCPClient | undefined;
  let tools: McpToolSet | undefined;
  const runFlags = { isBudgetExhausted: false };
  const conditionTools = toolsForCondition(config, condition);
  let generatedText = "";
  let stepCount = 0;
  let lastFinishReason: string | undefined;
  let errorDetails: FormattedError | undefined;
  let markedNudgeCount = 0;

  try {
    if (conditionTools !== undefined) {
      const { server } = conditionTools;
      client = await createMCPClient({
        transport: new StdioMCPTransport({
          command: server.command,
          args: server.args,
          ...(server.cwd !== undefined && { cwd: server.cwd }),
          ...(server.env !== undefined && { env: server.env }),
          stderr: "inherit",
        }),
        clientName: "ultrathinking-evaluation-harness",
        version: "1.0.0",
      });
      tools = await client.tools();
    }

    const toolDescriptions: JsonValue =
      client === undefined ? [] : jsonValueSchema.parse(await client.listTools());

    const generated = await generateText({
      model,
      instructions: config.systemPrompt,
      prompt: task.prompt,
      ...(tools !== undefined && { tools }),
      toolChoice: "auto",
      stopWhen: stepCountIs(config.maxSteps),
      maxOutputTokens: slot.maxOutputTokens,
      maxRetries: 0,
      ...(slot.providerOptions !== undefined && { providerOptions: slot.providerOptions }),
      prepareStep: async ({ stepNumber, messages }) => {
        const requestId = [
          config.runId,
          slot.id,
          task.id,
          String(repeat),
          condition,
          String(stepNumber),
        ].join(":");
        const estimatedInputTokens = estimateInputTokens(
          config.systemPrompt,
          task.prompt,
          messages,
          toolDescriptions,
        );
        const estimate = estimateRequestCostUsd(estimatedInputTokens, slot);
        try {
          await ledger.reserve(requestId, estimate);
        } catch (error) {
          if (error instanceof BudgetLimitError) runFlags.isBudgetExhausted = true;
          throw error;
        }
        reservationByStep.set(stepNumber, { id: requestId, estimatedCostUsd: estimate });
        return {};
      },
      onStepEnd: async (step) => {
        const reservation = reservationByStep.get(step.stepNumber);
        const usage = usageForRow(step.usage);
        const actualCost = observedCostUsd(usage, slot);
        const stepCalls = collectCalls(toolCallsSchema.parse(step.toolCalls));
        const stepNudges = step.toolResults.reduce(
          (count, result) => count + countMarkedNudges(jsonValueSchema.parse(result.output)),
          0,
        );
        calls.push(...stepCalls);
        markedNudgeCount += stepNudges;
        stepRecords.push({
          stepNumber: step.stepNumber,
          finishReason: step.finishReason,
          toolCalls: stepCalls,
          usage,
          estimatedCostUsd: reservation?.estimatedCostUsd ?? 0,
          actualCostUsd: actualCost,
          markedNudges: stepNudges,
        });
        if (reservation !== undefined) {
          try {
            await ledger.settle(reservation.id, actualCost ?? reservation.estimatedCostUsd);
          } catch (error) {
            if (error instanceof BudgetLimitError) runFlags.isBudgetExhausted = true;
            throw error;
          }
        }
      },
    });
    generatedText = generated.text.trim();
    stepCount = generated.steps.length;
    lastFinishReason = generated.finishReason;
  } catch (error) {
    errorDetails = formatError(error);
  } finally {
    if (client !== undefined) {
      try {
        await client.close();
      } catch (error) {
        errorDetails ??= formatError(error);
      }
    }
  }

  const isStepLimit = isStepLimitReached(
    stepCount,
    lastFinishReason,
    generatedText,
    config.maxSteps,
  );
  const finalAnswer = generatedText.length === 0 ? null : generatedText;
  let status: EvalRunResult["status"];
  if (errorDetails !== undefined) {
    status = runFlags.isBudgetExhausted ? "budget-exhausted" : "failed";
  } else if (isStepLimit) {
    status = "step-limit";
  } else if (generatedText.length === 0) {
    status = "no-answer";
  } else {
    status = "completed";
  }

  const finalGrade =
    status === "completed" && finalAnswer !== null
      ? await gradeTaskAnswer(task, finalAnswer, { codeSandbox: config.codeSandbox })
      : null;
  const checkTransitionRows = await createCheckTransitions(
    calls,
    finalAnswer,
    task,
    finalGrade,
    config.codeSandbox,
  );

  return {
    ...rowIdentity(config, slot, task, condition, repeat),
    status,
    answer: finalAnswer,
    correct: finalGrade?.correct ?? null,
    error: errorDetails?.message ?? null,
    errorKind: runFlags.isBudgetExhausted ? "budget-limit" : (errorDetails?.kind ?? null),
    toolCallCount: calls.length,
    toolCalled: calls.length > 0,
    thoughtCount: calls.filter((call) => call.name === conditionTools?.thoughtTool).length,
    markedNudgeCount,
    checkTransitions: checkTransitionRows,
    steps: stepRecords,
    wallTimeMs: Date.now() - startedAt,
    stopReason: isStepLimit ? `step-limit-${String(config.maxSteps)}` : status,
    ...(finalGrade !== null && {
      gradingStatus: finalGrade.status,
      gradingError: finalGrade.reason,
    }),
  };
}

export async function runEvaluation(options: RunEvaluationOptions): Promise<RunEvaluationResult> {
  const { config, tasks, ledger, createModel, onResult } = options;
  const rows: EvalRunResult[] = [];

  for (const slot of config.models) {
    for (const task of tasks) {
      for (let repeat = 1; repeat <= slot.repeats; repeat += 1) {
        for (const condition of config.conditions) {
          const modelContext: ModelContext = { condition, task, repeat };
          let row: EvalRunResult;
          try {
            const model = createModel(slot, modelContext);
            row = await runTaskCondition({ config, task, slot, condition, repeat, model, ledger });
          } catch (error) {
            const formatted = formatError(error);
            row = {
              ...rowIdentity(config, slot, task, condition, repeat),
              status: "failed",
              answer: null,
              correct: null,
              error: formatted.message,
              errorKind: formatted.kind,
              toolCallCount: 0,
              toolCalled: false,
              thoughtCount: 0,
              markedNudgeCount: 0,
              checkTransitions: [],
              steps: [],
              wallTimeMs: 0,
              stopReason: "failed",
            };
          }
          rows.push(row);
          await onResult?.(row);
        }
      }
    }
  }

  return { rows, summary: summarize(rows, await ledger.snapshot()) };
}
