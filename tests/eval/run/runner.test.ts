import { createMCPClient } from "@ai-sdk/mcp";
import { StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import { MockLanguageModelV4 } from "ai/test";
import { countTokens } from "gpt-tokenizer";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { createFixtureModel, textAnswer, toolCall } from "../../../eval/fixtures/model.js";
import { nudgeFixtureServer } from "../../../eval/fixtures/servers.js";
import { createProviderModel } from "../../../eval/run/providers.js";
import { runEvaluation } from "../../../eval/run/runner.js";
import { MemoryBudgetLedger } from "../../../eval/run/spend.js";
import { jsonObjectSchema, jsonValueSchema } from "../../../eval/shared/json.js";
import { sha256 } from "../../../eval/shared/utilities.js";
import { TOOL_NAME } from "../../../src/mcp/server.js";
import { evaluationConfig, fixtureSlot, runRow } from "../support/records.js";

import type { ApiModelSlot, ModelSlot } from "../../../eval/run/config.js";
import type { JsonValue } from "../../../eval/shared/json.js";
import type { EvalRunResult, EvalTask } from "../../../eval/shared/schema.js";

const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});

afterAll(() => {
  server.close();
});

const task: EvalTask = {
  id: "fixture-math-1",
  category: "math",
  prompt: "What is 2 + 2? Give the answer as an integer.",
  expectedAnswer: "4",
  graderId: "exact-answer-v1",
};

describe("evaluation task runner", () => {
  it("runs one neutral task across all Conditions and logs tool and check telemetry", async () => {
    const results = await runEvaluation({
      config: evaluationConfig(),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: createFixtureModel,
    });

    expect(results.rows).toHaveLength(6);
    expect(results.rows.map((row) => row.condition)).toEqual([
      "no-mcp",
      "baseline",
      "ultrathinking",
      "no-mcp",
      "baseline",
      "ultrathinking",
    ]);
    expect(results.rows.every((row) => row.status === "completed" && row.correct === true)).toBe(
      true,
    );
    expect(results.rows.map((row) => row.prompt)).toEqual(
      Array.from({ length: 6 }, () => task.prompt),
    );
    expect(results.rows.map((row) => row.systemPrompt)).toEqual(
      Array.from({ length: 6 }, () => "Solve the task and give a concise answer."),
    );
    expect(results.rows.find((row) => row.condition === "ultrathinking")?.thoughtCount).toBe(1);
    expect(results.rows.find((row) => row.condition === "baseline")?.thoughtCount).toBe(1);
    expect(results.rows.find((row) => row.condition === "ultrathinking")?.checkTransitions).toEqual(
      [
        {
          beforeAnswer: "5",
          afterAnswer: "4",
          beforeCorrect: false,
          afterCorrect: true,
          transition: "wrong-to-right",
        },
      ],
    );
  });

  it("records tool-definition tokens and hashes for each request and counts MCP isError results", async () => {
    const definitionClient = await createMCPClient({
      transport: new StdioMCPTransport({
        command: nudgeFixtureServer.command,
        args: nudgeFixtureServer.args,
        ...(nudgeFixtureServer.cwd !== undefined && { cwd: nudgeFixtureServer.cwd }),
        stderr: "inherit",
      }),
      clientName: "eval-definition-fixture",
      version: "1.0.0",
    });
    const definitions = (await definitionClient.listTools()).tools;
    await definitionClient.close();
    const serializedDefinitions = JSON.stringify(definitions);
    const expectedDefinitionTokens = countTokens(serializedDefinitions);
    const expectedDefinitionSha256 = sha256(serializedDefinitions);

    const results = await runEvaluation({
      config: evaluationConfig({
        conditions: ["ultrathinking"],
        models: [{ ...fixtureSlot, repeats: 1 }],
        maxSteps: 2,
        ultrathinkingServer: nudgeFixtureServer,
      }),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () =>
        new MockLanguageModelV4({
          doGenerate: [
            toolCall(TOOL_NAME, {
              kind: "step",
              content: "Return an MCP isError result.",
            }),
            textAnswer("4"),
          ],
        }),
    });
    const row = results.rows[0];
    if (row === undefined) throw new Error("Runner must return its fixture row.");

    expect(row.isErrorCount).toBe(1);
    expect(row.steps.map(({ isErrorCount }) => isErrorCount)).toEqual([1, 0]);
    expect(row.steps.map(({ toolDefinitionTokens }) => toolDefinitionTokens)).toEqual([
      expectedDefinitionTokens,
      expectedDefinitionTokens,
    ]);
    expect(row.steps.map(({ toolDefinitionBasis }) => toolDefinitionBasis)).toEqual([
      "mcp-catalog",
      "mcp-catalog",
    ]);
    expect(row.steps.map(({ toolDefinitionsSha256 }) => toolDefinitionsSha256)).toEqual([
      expectedDefinitionSha256,
      expectedDefinitionSha256,
    ]);
    expect(row.toolDefinitionTokens).toBe(expectedDefinitionTokens * row.steps.length);
    const perRequestDefinitionHashes = row.steps.map(({ stepNumber, toolDefinitionsSha256 }) => ({
      stepNumber,
      toolDefinitionsSha256,
    }));
    expect(row.toolDefinitionsSha256).toBe(sha256(JSON.stringify(perRequestDefinitionHashes)));
    expect(
      Math.abs((row.steps[0]?.toolDefinitionTokens ?? 0) - expectedDefinitionTokens) /
        expectedDefinitionTokens,
    ).toBeLessThanOrEqual(0.05);
  });

  it("records Anthropic tool telemetry from normalized wire definitions", async () => {
    const slot: ApiModelSlot = {
      id: "anthropic-fake",
      provider: "anthropic",
      model: "claude-3-5-haiku-latest",
      credentialEnv: "ANTHROPIC_API_KEY",
      inputUsdPerMillion: 1,
      outputUsdPerMillion: 1,
      maxOutputTokens: 128,
      repeats: 1,
    };
    vi.stubEnv("ANTHROPIC_API_KEY", "fake-anthropic-key");
    const debuggingTask: EvalTask = {
      id: "anthropic-debugging-1",
      category: "debugging",
      graderId: "debugging-diagnosis-v1",
      prompt: "Private prompt marker; diagnose the fixture.",
      expectedAnswer: "4",
      graderData: {
        probes: [{ id: "fixture-probe", source: "const value = 4", expression: "value" }],
      },
    };
    let wireTools: JsonValue[] | undefined;
    let capturedProviderTools: readonly JsonValue[] | undefined;
    server.use(
      http.post("https://api.anthropic.com/v1/messages", async ({ request }) => {
        const requestBody = jsonObjectSchema.parse(await request.json());
        const definitions = jsonValueSchema.safeParse(requestBody["tools"]);
        if (!definitions.success || !Array.isArray(definitions.data)) {
          throw new Error("Expected the Anthropic Messages request to contain tools.");
        }
        wireTools = definitions.data;
        return HttpResponse.json({
          id: "msg_fake",
          type: "message",
          role: "assistant",
          model: "claude-3-5-haiku-latest",
          content: [{ type: "text", text: "4" }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 12, output_tokens: 1 },
        });
      }),
    );

    const result = await runEvaluation({
      config: evaluationConfig({
        conditions: ["no-mcp"],
        models: [slot],
        maxSteps: 1,
      }),
      tasks: [debuggingTask],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: (providerSlot, context) =>
        createProviderModel(providerSlot, (definitions) => {
          capturedProviderTools = definitions;
          context.onProviderRequestTools?.(definitions);
        }),
    });
    const row = result.rows[0];
    const step = row?.steps[0];
    if (row === undefined || step === undefined || wireTools === undefined) {
      throw new Error("Expected the fake Anthropic request and a completed result row.");
    }
    const serializedWireTools = JSON.stringify(wireTools);

    expect(row).toMatchObject({ status: "completed", answer: "4" });
    expect(capturedProviderTools).toEqual(wireTools);
    expect(serializedWireTools).not.toContain("Private prompt marker");
    expect(step.toolDefinitionBasis).toBe("provider-request");
    expect(step.toolDefinitionTokens).toBe(countTokens(serializedWireTools));
    expect(step.toolDefinitionsSha256).toBe(sha256(serializedWireTools));
  });

  it("reserves the last request for an answer when tool calls continue", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async ({ tools }) => {
        await Promise.resolve();
        return (tools?.length ?? 0) > 0
          ? toolCall(TOOL_NAME, { kind: "step", content: "Check the sum." })
          : textAnswer("4");
      },
    });
    const results = await runEvaluation({
      config: evaluationConfig({
        conditions: ["ultrathinking"],
        models: [{ ...fixtureSlot, repeats: 1 }],
        maxSteps: 3,
        reserveFinalAnswer: true,
      }),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () => model,
    });
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(results.rows[0]).toMatchObject({ status: "completed", correct: true, toolCallCount: 2 });
  });

  it("records a blocked task without sending it to the provider", async () => {
    const nextTask = { ...task, id: "next-task" };
    const model = new MockLanguageModelV4({ doGenerate: [textAnswer("4")] });
    const results = await runEvaluation({
      config: evaluationConfig({
        conditions: ["no-mcp"],
        models: [{ ...fixtureSlot, repeats: 1 }],
      }),
      tasks: [task, nextTask],
      blockedTaskId: task.id,
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () => model,
    });
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(results.rows).toMatchObject([
      { taskId: task.id, status: "failed", errorKind: "ProviderPolicyBlock" },
      { taskId: nextTask.id, status: "completed", correct: true },
    ]);
  });

  it("continues skipping a persisted policy-blocked task after an interrupted resume", async () => {
    const nextTask = { ...task, id: "next-task" };
    const planSlot: ModelSlot = {
      id: "luna-plan",
      provider: "openai-chatgpt-plan",
      model: "gpt-6-luna",
      reasoningEffort: "none",
      repeats: 2,
    };
    const config = evaluationConfig({
      conditions: ["no-mcp", "ultrathinking"],
      models: [planSlot],
    });
    const policyBlock = (condition: "no-mcp" | "ultrathinking", repeat: number): EvalRunResult =>
      runRow({
        runId: config.runId,
        phase: config.phase,
        modelSlot: planSlot.id,
        provider: "openai-chatgpt-plan",
        model: planSlot.model,
        taskId: task.id,
        category: task.category,
        prompt: task.prompt,
        systemPrompt: config.systemPrompt,
        expectedAnswer: task.expectedAnswer,
        condition,
        repeat,
        status: "failed",
        answer: null,
        correct: null,
        error: "The prompt was flagged as potentially violating our usage policy.",
        errorKind: "ProviderPolicyBlock",
        steps: [],
        stopReason: "failed",
      });
    const policyBlockRows = [policyBlock("no-mcp", 1), policyBlock("ultrathinking", 1)];

    for (const previouslySavedRows of [policyBlockRows.slice(0, 1), policyBlockRows]) {
      const createdFor: string[] = [];
      const results = await runEvaluation({
        config,
        tasks: [task, nextTask],
        previousRows: previouslySavedRows,
        ledger: MemoryBudgetLedger.create(9.5),
        createModel: (_slot, context) => {
          createdFor.push(`${context.task.id}/${context.condition}/${String(context.repeat)}`);
          throw new Error("Stop after confirming the next task starts.");
        },
      });

      expect(createdFor).toEqual(["next-task/no-mcp/1"]);
      expect(results.rows.slice(previouslySavedRows.length, -1)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            taskId: task.id,
            errorKind: "ProviderPolicyBlock",
          }),
        ]),
      );
      expect(
        results.rows.slice(previouslySavedRows.length, -1).every((row) => row.taskId === task.id),
      ).toBe(true);
      expect(results.rows.at(-1)).toMatchObject({ taskId: nextTask.id, status: "failed" });
    }
  });

  it("records wrong answers separately from failed model requests", async () => {
    const results = await runEvaluation({
      config: evaluationConfig({
        conditions: ["no-mcp"],
        models: [{ ...fixtureSlot, repeats: 1 }],
      }),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () =>
        new MockLanguageModelV4({
          doGenerate: [textAnswer("5")],
        }),
    });
    expect(results.rows[0]).toMatchObject({ status: "completed", correct: false, answer: "5" });

    const failures = await runEvaluation({
      config: evaluationConfig({
        conditions: ["no-mcp"],
        models: [{ ...fixtureSlot, repeats: 1 }],
      }),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () =>
        new MockLanguageModelV4({
          doGenerate: async () => {
            await Promise.resolve();
            throw new Error("Fixture provider failure");
          },
        }),
    });
    expect(failures.rows[0]).toMatchObject({ status: "failed", correct: null, answer: null });
  });

  it("uses the task grader for final correctness and both sides of check transitions", async () => {
    const numericTask: EvalTask = {
      ...task,
      expectedAnswer: "2",
      graderId: "numeric-exact-v1",
    };
    const transitionRun = await runEvaluation({
      config: evaluationConfig({
        conditions: ["ultrathinking"],
        models: [{ ...fixtureSlot, repeats: 1 }],
        ultrathinkingServer: nudgeFixtureServer,
      }),
      tasks: [numericTask],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () =>
        new MockLanguageModelV4({
          doGenerate: [
            toolCall(TOOL_NAME, {
              kind: "check",
              content: "Check the result independently.",
              answer: "sqrt(4)",
            }),
            textAnswer("2"),
          ],
        }),
    });

    expect(transitionRun.rows[0]).toMatchObject({
      correct: true,
      gradingStatus: "graded",
      checkTransitions: [
        {
          beforeCorrect: null,
          afterCorrect: true,
          transition: "ungraded",
        },
      ],
    });
    expect(transitionRun.rows[0]?.checkTransitions[0]?.gradingError).toMatch(/unsupported/i);

    const unsupportedTask = { ...numericTask, expectedAnswer: "\\sqrt{2}" };
    const unsupportedRun = await runEvaluation({
      config: evaluationConfig({
        conditions: ["no-mcp"],
        models: [{ ...fixtureSlot, repeats: 1 }],
      }),
      tasks: [unsupportedTask],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () => new MockLanguageModelV4({ doGenerate: [textAnswer("\\sqrt{2}")] }),
    });
    expect(unsupportedRun.rows[0]).toMatchObject({
      status: "completed",
      correct: null,
      gradingStatus: "ungraded",
    });
    expect(unsupportedRun.summary.incorrect).toBe(0);
  });

  it("stops an MCP loop after 25 model steps", async () => {
    let requests = 0;
    const loop = new MockLanguageModelV4({
      doGenerate: async () => {
        await Promise.resolve();
        requests += 1;
        return toolCall(TOOL_NAME, { kind: "step", content: `Thought ${String(requests)}` });
      },
    });
    const results = await runEvaluation({
      config: evaluationConfig({
        conditions: ["ultrathinking"],
        models: [{ ...fixtureSlot, repeats: 1 }],
      }),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () => loop,
    });

    expect(requests).toBe(25);
    expect(results.rows[0]).toMatchObject({
      status: "step-limit",
      toolCallCount: 25,
      answer: null,
    });
    expect(results.rows[0]?.steps).toHaveLength(25);
  });

  it("reserves the request estimate and stops before a model call when the budget is exhausted", async () => {
    const expensiveSlot: ModelSlot = {
      ...fixtureSlot,
      repeats: 1,
      inputUsdPerMillion: 1,
      outputUsdPerMillion: 1,
      maxOutputTokens: 100_000,
    };
    const mock = new MockLanguageModelV4({ doGenerate: [textAnswer("4")] });
    const results = await runEvaluation({
      config: evaluationConfig({
        conditions: ["no-mcp"],
        models: [expensiveSlot],
        budgetLimitUsd: 0.01,
      }),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(0.01),
      createModel: () => mock,
    });

    expect(mock.doGenerateCalls).toHaveLength(0);
    expect(results.rows[0]).toMatchObject({
      status: "budget-exhausted",
      correct: null,
      errorKind: "budget-limit",
    });
    expect(results.summary.reservedUsd).toBe(0);
  });

  it("counts marked Nudges returned by a stdio MCP tool", async () => {
    const mock = new MockLanguageModelV4({
      doGenerate: [
        toolCall(TOOL_NAME, { kind: "step", content: "A fixture step" }),
        textAnswer("4"),
      ],
    });
    const results = await runEvaluation({
      config: evaluationConfig({
        conditions: ["ultrathinking"],
        models: [{ ...fixtureSlot, repeats: 1 }],
        ultrathinkingServer: nudgeFixtureServer,
      }),
      tasks: [task],
      ledger: MemoryBudgetLedger.create(9.5),
      createModel: () => mock,
    });

    expect(results.rows[0]).toMatchObject({ status: "completed", markedNudgeCount: 1 });
  });
});
