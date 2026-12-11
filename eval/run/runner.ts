import { isDeepStrictEqual } from "node:util";

import { createMCPClient } from "@ai-sdk/mcp";
import { StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import {
  APICallError,
  generateText,
  stepCountIs,
  streamText,
  type LanguageModel,
  type LanguageModelUsage,
  type Tool,
  type ToolSet,
  tool,
} from "ai";
import { countTokens } from "gpt-tokenizer";
import { z } from "zod";

import { TOOL_NAME } from "../../src/mcp/server.js";
import { NUDGE_MARKER, thoughtInputSchema } from "../../src/mcp/thought.js";
import {
  RUN_PROBE_TOOL_DESCRIPTION,
  RUN_PROBE_TOOL_NAME,
  compileDebuggingProbe,
  debuggingProbeSetSchema,
  runProbeInputSchema,
} from "../debugging/probes.js";
import { runCodeInSandbox } from "../grading/code-sandbox.js";
import { checkRevisionAnswer, gradeTaskAnswer } from "../grading/graders.js";
import { jsonObjectSchema, jsonValueSchema } from "../shared/json.js";
import { BASELINE_TOOL_NAME } from "../shared/schema.js";
import { sha256 } from "../shared/utilities.js";

import { BudgetLimitError } from "./spend.js";

import type { CodeExecutor } from "../grading/code-sandbox.js";
import type { TaskGrade } from "../grading/graders.js";
import type { JsonValue } from "../shared/json.js";
import type {
  CheckTransition,
  Condition,
  EvalRunResult,
  EvalTask,
  Revision,
  RevisionCheck,
  StepLog,
  TokenUsage,
} from "../shared/schema.js";
import type { ApiModelSlot, EvaluationConfig, ModelSlot, StdioServerConfig } from "./config.js";
import type { BudgetLedger, BudgetSnapshot } from "./spend.js";
import type { ListToolsResult, MCPClient } from "@ai-sdk/mcp";

export interface ModelContext {
  condition: Condition;
  task: EvalTask;
  repeat: number;
  onProviderRequestTools?: (definitions: readonly JsonValue[]) => void;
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
  previousRows?: readonly EvalRunResult[];
  blockedTaskId?: string;
  codeExecutor?: CodeExecutor;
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

interface ToolDefinitionTelemetry {
  tokens: number | null;
  sha256: string | null;
  basis: "provider-request" | "mcp-catalog" | "runner-input" | "unavailable";
}

const EMPTY_TOOL_DEFINITION_TELEMETRY: ToolDefinitionTelemetry = {
  tokens: 0,
  sha256: sha256("[]"),
  basis: "runner-input",
};

const UNAVAILABLE_TOOL_DEFINITION_TELEMETRY: ToolDefinitionTelemetry = {
  tokens: null,
  sha256: null,
  basis: "unavailable",
};

async function listAllToolDefinitions(client: MCPClient): Promise<ListToolsResult> {
  let page = await client.listTools();
  const tools = [...page.tools];
  while (page.nextCursor !== undefined) {
    page = await client.listTools({ params: { cursor: page.nextCursor } });
    tools.push(...page.tools);
  }
  return { ...page, tools };
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- JavaScript can throw any value.
export function formatError<Thrown>(error: Thrown): FormattedError {
  if (APICallError.isInstance(error)) {
    const payload = z
      .object({ error: z.object({ code: z.string().nullish(), message: z.string() }) })
      .safeParse(error.data);
    const detail = payload.success ? payload.data.error.message.slice(0, 500) : error.message;
    return {
      message: `HTTP ${String(error.statusCode ?? "unknown")}: ${detail}`,
      kind: error.name,
    };
  }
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
  return slot.provider === "openai-chatgpt-plan" ||
    usage.inputTokens === null ||
    usage.outputTokens === null
    ? null
    : (usage.inputTokens * slot.inputUsdPerMillion +
        usage.outputTokens * slot.outputUsdPerMillion) /
        1_000_000;
}

const REQUEST_FRAMING_TOKEN_ALLOWANCE = 2048;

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
  return serializedBytes + REQUEST_FRAMING_TOKEN_ALLOWANCE;
}

function toolDefinitionTelemetry(
  definitions: readonly JsonValue[],
  basis: ToolDefinitionTelemetry["basis"],
): ToolDefinitionTelemetry {
  const serialized = JSON.stringify(definitions);
  return {
    tokens: definitions.length === 0 ? 0 : countTokens(serialized),
    sha256: sha256(serialized),
    basis,
  };
}

function providerToolDefinitions(requestBody: JsonValue): JsonValue[] | undefined {
  let parsedRequestBody = requestBody;
  if (typeof parsedRequestBody === "string") {
    try {
      parsedRequestBody = jsonValueSchema.parse(JSON.parse(parsedRequestBody));
    } catch {
      return undefined;
    }
  }
  if (
    parsedRequestBody === null ||
    typeof parsedRequestBody !== "object" ||
    Array.isArray(parsedRequestBody)
  ) {
    return undefined;
  }
  const tools = parsedRequestBody["tools"];
  if (!Array.isArray(tools)) return undefined;
  const parsed = jsonValueSchema.safeParse(tools);
  return parsed.success && Array.isArray(parsed.data) ? parsed.data : undefined;
}

function totalWhenKnown(values: readonly (number | null)[]): number | null {
  return values.some((value) => value === null)
    ? null
    : values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

function estimateRequestCostUsd(inputTokens: number, slot: ApiModelSlot): number {
  return (
    (inputTokens * slot.inputUsdPerMillion + slot.maxOutputTokens * slot.outputUsdPerMillion) /
    1_000_000
  );
}

const completedResponseEvent = z.object({ type: z.literal("response.completed") });

async function generateChatGPTPlanTurn(
  options: Parameters<typeof generateText>[0],
): Promise<Pick<Awaited<ReturnType<typeof generateText>>, "text" | "steps" | "finishReason">> {
  const result = streamText({
    ...options,
    streamRetries: 0,
    includeRawChunks: true,
    timeout: { stepMs: 180_000 },
    onError: () => {},
  });
  let isResponseComplete = false;
  for await (const part of result.fullStream) {
    if (part.type === "error") {
      if (part.error instanceof Error) throw part.error;
      throw new Error("The ChatGPT plan request failed. Check your ChatGPT usage and connection.");
    }
    if (part.type === "start-step") isResponseComplete = false;
    if (part.type === "raw" && completedResponseEvent.safeParse(part.rawValue).success) {
      isResponseComplete = true;
    }
    if (part.type === "abort" || (part.type === "finish-step" && !isResponseComplete)) {
      throw new Error("The ChatGPT plan stream ended before response.completed.");
    }
  }
  return {
    text: await result.text,
    steps: await result.steps,
    finishReason: await result.finishReason,
  };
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

async function createCheckTransition(
  beforeAnswer: string,
  afterAnswer: string,
  task: EvalTask,
  afterGrade: TaskGrade | null,
  codeSandbox: EvaluationConfig["codeSandbox"],
): Promise<CheckTransition> {
  const beforeGrade =
    beforeAnswer === afterAnswer && afterGrade !== null
      ? afterGrade
      : await gradeTaskAnswer(task, beforeAnswer, { codeSandbox });
  const beforeCorrect = beforeGrade.status === "graded" ? beforeGrade.correct : null;
  const afterCorrect = afterGrade?.status === "graded" ? afterGrade.correct : null;
  if (beforeCorrect === null || afterCorrect === null) {
    return {
      beforeAnswer,
      afterAnswer,
      beforeCorrect,
      afterCorrect,
      transition: "ungraded",
      gradingError:
        beforeGrade.reason ?? afterGrade?.reason ?? "The task grader could not grade both answers.",
    };
  }

  let transition: CheckTransition["transition"];
  if (!beforeCorrect && afterCorrect) transition = "wrong-to-right";
  else if (beforeCorrect && !afterCorrect) transition = "right-to-wrong";
  else if (beforeCorrect) transition = "right-to-right";
  else transition = "wrong-to-wrong";
  return { beforeAnswer, afterAnswer, beforeCorrect, afterCorrect, transition };
}

async function createCheckTransitions(
  toolCalls: readonly ToolCallRecord[],
  finalAnswer: string | null,
  task: EvalTask,
  finalGrade: TaskGrade | null,
  codeSandbox: EvaluationConfig["codeSandbox"],
): Promise<CheckTransition[]> {
  if (finalAnswer === null) return [];
  const transitions: CheckTransition[] = [];

  for (const call of toolCalls) {
    if (call.name !== TOOL_NAME) continue;
    const beforeAnswer = checkedAnswer(call.input);
    if (beforeAnswer === undefined || beforeAnswer === finalAnswer) continue;
    transitions.push(
      await createCheckTransition(beforeAnswer, finalAnswer, task, finalGrade, codeSandbox),
    );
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
    case "ultrathinking":
    case "ultrathinking-revision":
    case "ultrathinking-second-pass": {
      return { server: config.ultrathinkingServer, thoughtTool: TOOL_NAME };
    }
  }
}

type ProbeToolOutput = {
  probeId: string;
  observation: z.infer<typeof jsonObjectSchema>;
};
type ProbeTool = Tool<z.infer<typeof runProbeInputSchema>, ProbeToolOutput>;

function probeToolForTask(
  task: EvalTask,
  config: EvaluationConfig,
  codeExecutor: CodeExecutor | undefined,
): ProbeTool | undefined {
  if (task.graderId !== "debugging-diagnosis-v1" || task.graderData === undefined) return undefined;
  const probeSet = debuggingProbeSetSchema.parse(task.graderData);
  return tool({
    description: RUN_PROBE_TOOL_DESCRIPTION,
    inputSchema: runProbeInputSchema,
    execute: async ({ probeId }) => {
      const probe = probeSet.probes.find((candidate) => candidate.id === probeId);
      if (probe === undefined) throw new Error(`Unknown task-owned Probe ID: ${probeId}.`);
      if (config.codeSandbox === undefined) {
        throw new Error("No pinned isolated code sandbox is configured for this Probe.");
      }
      const result = await runCodeInSandbox(
        { code: compileDebuggingProbe(probe), input: "", language: "javascript" },
        config.codeSandbox,
        codeExecutor,
      );
      if (result.status !== "completed" || result.exitCode !== 0) {
        throw new Error(result.reason ?? `Probe exited with code ${String(result.exitCode)}.`);
      }

      let observation: z.infer<typeof jsonObjectSchema>;
      try {
        observation = jsonObjectSchema.parse(JSON.parse(result.stdout.trim()));
      } catch {
        throw new Error(`Probe ${probeId} did not return JSON output.`);
      }
      return { probeId, observation };
    },
  });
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

type RevisionPlan =
  | { outcome: "ready"; check?: RevisionCheck; evidence?: string }
  | { outcome: "no-check" | "inconclusive" | "passed" | "step-limit"; evidence?: string };

function planRevision(
  condition: "ultrathinking-revision" | "ultrathinking-second-pass",
  check: RevisionCheck | undefined,
  initialAnswer: string,
  hasRemainingStep: boolean,
): RevisionPlan {
  if (condition === "ultrathinking-second-pass") {
    return { outcome: hasRemainingStep ? "ready" : "step-limit" };
  }
  if (check === undefined) return { outcome: "no-check" };
  const result = checkRevisionAnswer(check, initialAnswer);
  if (result.status === "pass") return { outcome: "passed" };
  if (result.status === "inconclusive") {
    return { outcome: "inconclusive", evidence: result.evidence };
  }
  return hasRemainingStep
    ? { outcome: "ready", evidence: result.evidence, check }
    : { outcome: "step-limit", evidence: result.evidence };
}

const REVISION_PROMPT =
  "Review your previous answer for mistakes. Return your best final answer in the original requested format.";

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
  providerRequestTelemetryQueue: ToolDefinitionTelemetry[];
  codeExecutor?: CodeExecutor;
}): Promise<EvalRunResult> {
  type McpToolSet = Awaited<ReturnType<MCPClient["tools"]>>;
  const {
    config,
    task,
    slot,
    condition,
    repeat,
    model,
    ledger,
    providerRequestTelemetryQueue,
    codeExecutor,
  } = options;
  const startedAt = Date.now();
  const reservationByStep = new Map<number, ReservationRecord>();
  const definitionTelemetryByStep = new Map<number, ToolDefinitionTelemetry>();
  const isErrorCountsByStep = new Map<number, number>();
  const stepRecords: StepLog[] = [];
  const calls: ToolCallRecord[] = [];
  let client: MCPClient | undefined;
  let toolList: ListToolsResult | undefined;
  let mcpTools: McpToolSet | undefined;
  let tools: ToolSet | undefined;
  const runFlags = { isBudgetExhausted: false };
  const conditionTools = toolsForCondition(config, condition);
  const probeTool = probeToolForTask(task, config, codeExecutor);
  const probeToolDefinition: JsonValue | undefined =
    probeTool === undefined
      ? undefined
      : {
          name: RUN_PROBE_TOOL_NAME,
          description: RUN_PROBE_TOOL_DESCRIPTION,
          inputSchema: jsonValueSchema.parse(z.toJSONSchema(runProbeInputSchema)),
        };
  let generatedText = "";
  let stepCount = 0;
  let activeStepNumber = 0;
  let lastFinishReason: string | undefined;
  let errorDetails: FormattedError | undefined;
  let settlementError: FormattedError | undefined;
  let markedNudgeCount = 0;
  let revision: Revision | undefined;

  const generateTurn =
    slot.provider === "openai-chatgpt-plan" ? generateChatGPTPlanTurn : generateText;
  const generationOptions = {
    include: { requestBody: true },
    model,
    instructions: config.systemPrompt,
    maxRetries: 0,
    ...(slot.provider === "openai-chatgpt-plan"
      ? {
          providerOptions: {
            openai: {
              store: false,
              serviceTier: "default",
              systemMessageMode: "developer",
              reasoningEffort: slot.reasoningEffort,
              reasoningSummary: null,
            },
          },
        }
      : {
          maxOutputTokens: slot.maxOutputTokens,
          ...(slot.providerOptions !== undefined && { providerOptions: slot.providerOptions }),
        }),
  };

  function assertBudgetSettled(): void {
    if (settlementError !== undefined) throw new Error(settlementError.message);
  }

  function stepAccounting(
    stepOffset: number,
    toolDescriptions: JsonValue,
    toolDefinitions: readonly JsonValue[],
    reserveFinalAnswer = false,
  ): Pick<Parameters<typeof generateText>[0], "prepareStep" | "onStepEnd"> {
    const catalogDefinitions = toolDefinitionTelemetry(toolDefinitions, "mcp-catalog");
    return {
      prepareStep: async ({ stepNumber, messages }) => {
        assertBudgetSettled();
        const finalStep = reserveFinalAnswer && stepOffset + stepNumber === config.maxSteps - 1;
        const stepSettings = finalStep ? { toolChoice: "none" as const, activeTools: [] } : {};
        const globalStep = stepOffset + stepNumber;
        activeStepNumber = globalStep;
        const stepDefinitions = finalStep ? [] : toolDefinitions;
        definitionTelemetryByStep.set(
          globalStep,
          finalStep
            ? EMPTY_TOOL_DEFINITION_TELEMETRY
            : slot.provider === "fixture" && stepDefinitions.length > 0
              ? catalogDefinitions
              : stepDefinitions.length === 0
                ? EMPTY_TOOL_DEFINITION_TELEMETRY
                : UNAVAILABLE_TOOL_DEFINITION_TELEMETRY,
        );
        if (slot.provider === "openai-chatgpt-plan") return stepSettings;
        const requestId = [
          config.runId,
          slot.id,
          task.id,
          String(repeat),
          condition,
          String(globalStep),
        ].join(":");
        const estimatedInputTokens = estimateInputTokens(
          config.systemPrompt,
          task.prompt,
          messages,
          finalStep ? [] : toolDescriptions,
        );
        const estimate = estimateRequestCostUsd(estimatedInputTokens, slot);
        try {
          await ledger.reserve(requestId, estimate);
        } catch (error) {
          if (error instanceof BudgetLimitError) runFlags.isBudgetExhausted = true;
          throw error;
        }
        reservationByStep.set(globalStep, { id: requestId, estimatedCostUsd: estimate });
        return stepSettings;
      },
      onStepEnd: async (step) => {
        const globalStep = stepOffset + step.stepNumber;
        const reservation = reservationByStep.get(globalStep);
        const usage = usageForRow(step.usage);
        const actualCost = observedCostUsd(usage, slot);
        const stepCalls = collectCalls(toolCallsSchema.parse(step.toolCalls));
        const stepNudges = step.toolResults.reduce(
          (count, result) => count + countMarkedNudges(jsonValueSchema.parse(result.output)),
          0,
        );
        const stepIsErrorCount = isErrorCountsByStep.get(globalStep) ?? 0;
        const requestBody = jsonValueSchema.safeParse(step.request.body);
        const requestDefinitions = requestBody.success
          ? providerToolDefinitions(requestBody.data)
          : undefined;
        const capturedRequestTelemetry = providerRequestTelemetryQueue.shift();
        const definitionTelemetry =
          requestDefinitions !== undefined
            ? toolDefinitionTelemetry(requestDefinitions, "provider-request")
            : (capturedRequestTelemetry ??
              definitionTelemetryByStep.get(globalStep) ??
              UNAVAILABLE_TOOL_DEFINITION_TELEMETRY);
        calls.push(...stepCalls);
        markedNudgeCount += stepNudges;
        stepRecords.push({
          stepNumber: globalStep,
          finishReason: step.finishReason,
          toolCalls: stepCalls,
          toolDefinitionTokens: definitionTelemetry.tokens,
          toolDefinitionsSha256: definitionTelemetry.sha256,
          toolDefinitionBasis: definitionTelemetry.basis,
          isErrorCount: stepIsErrorCount,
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
            // The SDK suppresses errors from onStepEnd callbacks.
            settlementError = formatError(error);
          }
        }
      },
    };
  }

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
      const callTool = client.callTool.bind(client);
      client.callTool = async (args) => {
        const result = await callTool(args);
        if (result.isError === true) {
          isErrorCountsByStep.set(
            activeStepNumber,
            (isErrorCountsByStep.get(activeStepNumber) ?? 0) + 1,
          );
        }
        return result;
      };
      toolList = await listAllToolDefinitions(client);
      mcpTools = client.toolsFromDefinitions(toolList);
    }

    const toolDefinitions: JsonValue[] = [
      ...(toolList?.tools.map((definition) => jsonValueSchema.parse(definition)) ?? []),
      ...(probeToolDefinition === undefined ? [] : [probeToolDefinition]),
    ];
    const serializedToolList =
      toolList === undefined
        ? undefined
        : z.record(z.string(), jsonValueSchema).parse(jsonValueSchema.parse(toolList));
    const toolDescriptions: JsonValue =
      serializedToolList === undefined
        ? toolDefinitions
        : {
            ...serializedToolList,
            tools: toolDefinitions,
          };
    const allTools: ToolSet = {
      ...mcpTools,
      ...(probeTool === undefined ? {} : { [RUN_PROBE_TOOL_NAME]: probeTool }),
    };
    if (Object.keys(allTools).length > 0) tools = allTools;
    if (slot.provider === "openai-chatgpt-plan" && tools !== undefined) {
      tools = Object.fromEntries(
        Object.entries(tools).map(([name, definition]) => [
          name,
          {
            ...definition,
            providerOptions: {
              openai: {
                namespace: {
                  name: "local_tools",
                  description: "Tools for working through tasks.",
                },
              },
            },
          },
        ]),
      );
    }

    const generated = await generateTurn({
      ...generationOptions,
      prompt: task.prompt,
      ...(tools !== undefined && { tools }),
      toolChoice: "auto",
      stopWhen: stepCountIs(config.maxSteps),
      ...stepAccounting(
        0,
        toolDescriptions,
        toolDefinitions,
        config.reserveFinalAnswer === true && tools !== undefined,
      ),
    });
    generatedText = generated.text.trim();
    stepCount = generated.steps.length;
    lastFinishReason = generated.finishReason;
    assertBudgetSettled();

    if (
      generatedText.length > 0 &&
      lastFinishReason === "stop" &&
      (condition === "ultrathinking-revision" || condition === "ultrathinking-second-pass")
    ) {
      const initialAnswer = generatedText;
      const plan = planRevision(
        condition,
        task.revisionCheck,
        initialAnswer,
        stepCount < config.maxSteps,
      );
      revision = {
        initialAnswer,
        outcome: plan.outcome === "ready" ? "failed" : plan.outcome,
        ...(plan.evidence !== undefined && { evidence: plan.evidence }),
      };
      if (plan.outcome === "ready") {
        const proposal = await generateTurn({
          ...generationOptions,
          messages: [
            { role: "user", content: task.prompt },
            { role: "assistant", content: initialAnswer },
            {
              role: "user",
              content: [plan.evidence, REVISION_PROMPT].filter(Boolean).join("\n\n"),
            },
          ],
          stopWhen: stepCountIs(1),
          ...stepAccounting(stepCount, [], []),
        });
        const proposedAnswer = proposal.text.trim();
        if (proposedAnswer.length > 0) revision.proposedAnswer = proposedAnswer;
        assertBudgetSettled();
        const isAccepted =
          proposal.finishReason === "stop" &&
          proposedAnswer.length > 0 &&
          (plan.check === undefined ||
            checkRevisionAnswer(plan.check, proposedAnswer).status === "pass");
        if (isAccepted) generatedText = proposedAnswer;
        revision.outcome = isAccepted ? "accepted" : "retained";
      }
    }
  } catch (error) {
    errorDetails = settlementError ?? formatError(error);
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
  if (
    finalAnswer !== null &&
    (revision?.outcome === "accepted" || revision?.outcome === "retained")
  ) {
    revision.transition = await createCheckTransition(
      revision.initialAnswer,
      finalAnswer,
      task,
      finalGrade,
      config.codeSandbox,
    );
  }
  const checkTransitionRows = await createCheckTransitions(
    calls,
    finalAnswer,
    task,
    finalGrade,
    config.codeSandbox,
  );
  const toolDefinitionTokens = totalWhenKnown(stepRecords.map((step) => step.toolDefinitionTokens));
  const isErrorCount = totalWhenKnown(stepRecords.map((step) => step.isErrorCount));
  const toolDefinitionsSha256 = stepRecords.some((step) => step.toolDefinitionsSha256 === null)
    ? null
    : sha256(
        JSON.stringify(
          stepRecords.map(({ stepNumber, toolDefinitionsSha256: stepSha256 }) => ({
            stepNumber,
            toolDefinitionsSha256: stepSha256,
          })),
        ),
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
    toolDefinitionTokens,
    toolDefinitionsSha256,
    isErrorCount,
    thoughtCount: calls.filter((call) => call.name === conditionTools?.thoughtTool).length,
    markedNudgeCount,
    checkTransitions: checkTransitionRows,
    ...(revision !== undefined && { revision }),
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
  const { config, tasks, ledger, createModel, codeExecutor, onResult } = options;
  const rows = [...(options.previousRows ?? [])];
  const schedule = config.models.flatMap((slot) =>
    tasks.flatMap((task) =>
      Array.from({ length: slot.repeats }, (_, index) => {
        const repeat = index + 1;
        return config.conditions.map((condition) => ({
          slot,
          task,
          repeat,
          condition,
          identity: rowIdentity(config, slot, task, condition, repeat),
        }));
      }).flat(),
    ),
  );
  for (const [index, saved] of rows.entries()) {
    const expected = schedule[index]?.identity;
    if (expected === undefined || !isDeepStrictEqual(saved, { ...saved, ...expected })) {
      throw new Error(`Saved row ${String(index + 1)} does not match the scheduled trial.`);
    }
  }
  if (
    options.blockedTaskId !== undefined &&
    schedule[rows.length]?.task.id !== options.blockedTaskId
  ) {
    throw new Error("The blocked task must be the next scheduled task.");
  }
  const blockedTaskIds = new Set(
    rows
      .filter(
        (row) =>
          row.provider === "openai-chatgpt-plan" &&
          row.status === "failed" &&
          row.errorKind === "ProviderPolicyBlock",
      )
      .map((row) => row.taskId),
  );
  if (options.blockedTaskId !== undefined) blockedTaskIds.add(options.blockedTaskId);

  for (const { slot, task, repeat, condition, identity } of schedule.slice(rows.length)) {
    const providerRequestTelemetryQueue: ToolDefinitionTelemetry[] = [];
    const modelContext: ModelContext = {
      condition,
      task,
      repeat,
      onProviderRequestTools: (definitions) => {
        providerRequestTelemetryQueue.push(
          toolDefinitionTelemetry(definitions, "provider-request"),
        );
      },
    };
    let row: EvalRunResult;
    try {
      if (blockedTaskIds.has(task.id)) {
        const block = new Error(
          "Skipped after the provider flagged this task in the prior attempt.",
        );
        block.name = "ProviderPolicyBlock";
        throw block;
      }
      const model = createModel(slot, modelContext);
      row = await runTaskCondition({
        config,
        task,
        slot,
        condition,
        repeat,
        model,
        ledger,
        providerRequestTelemetryQueue,
        ...(codeExecutor !== undefined && { codeExecutor }),
      });
    } catch (error) {
      const formatted = formatError(error);
      row = {
        ...identity,
        status: "failed",
        answer: null,
        correct: null,
        error: formatted.message,
        errorKind: formatted.kind,
        toolCallCount: 0,
        toolCalled: false,
        toolDefinitionTokens: 0,
        toolDefinitionsSha256: sha256("[]"),
        isErrorCount: 0,
        thoughtCount: 0,
        markedNudgeCount: 0,
        checkTransitions: [],
        steps: [],
        wallTimeMs: 0,
        stopReason: "failed",
      };
    }
    if (
      slot.provider === "openai-chatgpt-plan" &&
      row.status === "failed" &&
      row.error?.includes("your prompt was flagged as potentially violating our usage policy") ===
        true
    ) {
      blockedTaskIds.add(task.id);
      row.errorKind = "ProviderPolicyBlock";
    }
    rows.push(row);
    await onResult?.(row);
    if (
      slot.provider === "openai-chatgpt-plan" &&
      row.status === "failed" &&
      row.errorKind !== "ProviderPolicyBlock"
    ) {
      return { rows, summary: summarize(rows, await ledger.snapshot()) };
    }
  }

  return { rows, summary: summarize(rows, await ledger.snapshot()) };
}
