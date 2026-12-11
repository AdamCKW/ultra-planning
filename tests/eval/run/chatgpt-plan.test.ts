import { countTokens } from "gpt-tokenizer";
import { expect, it } from "vite-plus/test";

import { openChatGPTPlan } from "../../../eval/run/providers.js";
import { runEvaluation } from "../../../eval/run/runner.js";
import { MemoryBudgetLedger } from "../../../eval/run/spend.js";
import { jsonValueSchema } from "../../../eval/shared/json.js";
import { sha256 } from "../../../eval/shared/utilities.js";
import { evaluationConfig } from "../support/records.js";

import type { ChatGPTPlanSlot } from "../../../eval/run/config.js";
import type { JsonValue } from "../../../eval/shared/json.js";
import type { EvalTask } from "../../../eval/shared/schema.js";

const slot: ChatGPTPlanSlot = {
  id: "luna-plan",
  provider: "openai-chatgpt-plan",
  model: "gpt-6-luna",
  reasoningEffort: "none",
  repeats: 1,
};

const task: EvalTask = {
  id: "crate-order",
  category: "math",
  prompt: "What is the smallest multiple of 6 that is at least 13? Give only the number.",
  expectedAnswer: "18",
  graderId: "numeric-exact-v1",
  revisionCheck: { kind: "integer-constraints", minimum: 13, multipleOf: 6 },
};

function events(...items: object[]): Response {
  return new Response(items.map((item) => `data: ${JSON.stringify(item)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });
}

function completedAnswer(answer: string): object[] {
  const item = { type: "message", id: "msg_1", phase: "final_answer" };
  return [
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.output_text.delta", output_index: 0, item_id: item.id, delta: answer },
    { type: "response.output_item.done", output_index: 0, item },
  ];
}

const completed = {
  type: "response.completed",
  response: { usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 } },
};

it("uses the discovered Luna slug to stream tools and one grounded revision on the plan", async () => {
  const requests: JsonValue[] = [];
  const call = {
    type: "function_call",
    id: "fc_1",
    call_id: "call_1",
    name: "work_through",
    namespace: "local_tools",
    status: "completed",
    arguments: JSON.stringify({ kind: "plan", content: "Find the first eligible carton count." }),
  };
  const replies = [
    events(
      { type: "response.output_item.added", output_index: 0, item: { ...call, arguments: "" } },
      { type: "response.output_item.done", output_index: 0, item: call },
      completed,
    ),
    events(...completedAnswer("13"), completed),
    events(...completedAnswer("18"), completed),
  ];
  const createModel = await openChatGPTPlan("test-plan-token", [slot], async (input, init) => {
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-plan-token");
    if (input === "https://api.openai.com/v1/models") {
      return await Promise.resolve(
        Response.json({ models: [{ slug: slot.model, visibility: "list" }] }),
      );
    }
    expect(input).toBe("https://api.openai.com/v1/responses");
    if (typeof init?.body !== "string") throw new Error("Expected a JSON request body.");
    requests.push(jsonValueSchema.parse(JSON.parse(init.body)));
    const reply = replies.shift();
    if (reply === undefined) throw new Error("Unexpected model request.");
    return await Promise.resolve(reply);
  });

  const result = await runEvaluation({
    config: evaluationConfig({ conditions: ["ultrathinking-revision"], models: [slot] }),
    tasks: [task],
    ledger: MemoryBudgetLedger.create(1),
    createModel: (modelSlot, context) => {
      if (modelSlot.provider !== "openai-chatgpt-plan") {
        throw new Error("Expected the ChatGPT plan model slot.");
      }
      return createModel(modelSlot, context.onProviderRequestTools);
    },
  });

  const row = result.rows[0];
  expect(row).toMatchObject({
    status: "completed",
    answer: "18",
    revision: { initialAnswer: "13", outcome: "accepted" },
    steps: [{ actualCostUsd: null }, { actualCostUsd: null }, { actualCostUsd: null }],
  });
  expect(requests).toHaveLength(3);
  for (const request of requests) {
    expect(request).toMatchObject({
      model: slot.model,
      stream: true,
      store: false,
      service_tier: "default",
      reasoning: { effort: "none" },
    });
    for (const field of ["max_output_tokens", "previous_response_id"]) {
      expect(request).not.toHaveProperty(field);
    }
  }
  expect(requests[0]).toHaveProperty("tools", [
    expect.objectContaining({ type: "namespace", name: "local_tools" }),
  ]);
  const firstRequest = requests[0];
  if (
    firstRequest === undefined ||
    firstRequest === null ||
    typeof firstRequest !== "object" ||
    Array.isArray(firstRequest)
  ) {
    throw new Error("Expected the first provider request object.");
  }
  const providerTools = firstRequest["tools"];
  expect(row?.steps[0]).toMatchObject({
    toolDefinitionBasis: "provider-request",
    toolDefinitionTokens: countTokens(JSON.stringify(providerTools)),
    toolDefinitionsSha256: sha256(JSON.stringify(providerTools)),
  });
  expect(requests[1]).toHaveProperty(
    "input",
    expect.arrayContaining([
      expect.objectContaining({ type: "function_call_output", call_id: "call_1" }),
    ]),
  );
  expect(requests[2]).not.toHaveProperty("tools");
});

it("fails before inference when the account does not list Luna", async () => {
  await expect(
    openChatGPTPlan(
      "test-plan-token",
      [slot],
      async () =>
        await Promise.resolve(
          Response.json({ models: [{ slug: slot.model, visibility: "hidden" }] }),
        ),
    ),
  ).rejects.toThrow("does not list gpt-6-luna");
});

it("does not score partial output or make another plan request after an interrupted stream", async () => {
  let requests = 0;
  const createModel = await openChatGPTPlan("test-plan-token", [slot], async (input) => {
    await Promise.resolve();
    if (input === "https://api.openai.com/v1/models") {
      return Response.json({ models: [{ slug: slot.model, visibility: "list" }] });
    }
    requests += 1;
    return events(...completedAnswer("18"));
  });

  const result = await runEvaluation({
    config: evaluationConfig({ conditions: ["no-mcp", "ultrathinking"], models: [slot] }),
    tasks: [task],
    ledger: MemoryBudgetLedger.create(1),
    createModel: () => createModel(slot),
  });

  expect(result.rows).toHaveLength(1);
  expect(result.rows[0]).toMatchObject({ status: "failed", correct: null });
  expect(requests).toBe(1);
});
