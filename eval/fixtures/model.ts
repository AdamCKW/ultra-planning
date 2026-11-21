import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

import { INVESTIGATION_TOOL_NAME } from "../../src/mcp/investigation.js";
import { TOOL_NAME } from "../../src/mcp/server.js";
import { BASELINE_TOOL_NAME } from "../shared/schema.js";

import type { EvaluationConfig, ModelSlot } from "../run/config.js";
import type { ModelContext } from "../run/runner.js";

type FixtureResponse = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
const openedInvestigation = z.object({ investigation: z.object({ id: z.uuid() }) });

function response(content: FixtureResponse["content"]): FixtureResponse {
  const hasToolCall = content.some((part) => part.type === "tool-call");
  return {
    content,
    finishReason: { unified: hasToolCall ? "tool-calls" : "stop", raw: undefined },
    usage: {
      inputTokens: { total: 12, noCache: 12, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 5, text: 5, reasoning: undefined },
    },
    warnings: [],
  };
}

export function textAnswer(answer: string): FixtureResponse {
  return response([{ type: "text", text: answer }]);
}

export function toolCall(
  toolName: string,
  input: Record<string, string | number | boolean>,
): FixtureResponse {
  return response([
    {
      type: "tool-call",
      toolCallId: `fixture-${toolName}`,
      toolName,
      input: JSON.stringify(input),
    },
  ]);
}

export function createFixtureModel(
  _slot: ModelSlot,
  context: ModelContext,
  scenario?: EvaluationConfig["fixtureScenario"],
): MockLanguageModelV4 {
  const answer = context.task.expectedAnswer;
  const investigates = scenario === "investigation" && context.condition === "ultrathinking";
  let script: FixtureResponse[];

  switch (context.condition) {
    case "no-mcp": {
      script = [textAnswer(answer)];
      break;
    }
    case "baseline": {
      script = [
        toolCall(BASELINE_TOOL_NAME, {
          thought:
            scenario === "investigation"
              ? "Compare the two observed behaviors."
              : "Check the arithmetic.",
          nextThoughtNeeded: false,
          thoughtNumber: 1,
          totalThoughts: 1,
        }),
        textAnswer(answer),
      ];
      break;
    }
    case "ultrathinking": {
      script = [
        investigates
          ? toolCall(INVESTIGATION_TOOL_NAME, {
              action: "open",
              title: "Debug reported behavior",
              content: "Compare the inputs that produce different outcomes.",
            })
          : toolCall(TOOL_NAME, {
              kind: "check",
              content: "Independently recompute the sum.",
              answer: "5",
            }),
        textAnswer(answer),
      ];
      break;
    }
  }

  return new MockLanguageModelV4({
    provider: "fixture",
    modelId: "fixture-model-v1",
    doGenerate: async ({ prompt }) => {
      if (investigates && script.length === 1) {
        const messages = prompt.filter((message) => message.role === "tool");
        const parts = messages.flatMap((message) => message.content);
        const results = parts.filter((part) => part.type === "tool-result");
        const result = results.find((part) => part.toolName === INVESTIGATION_TOOL_NAME);
        const reply = result?.output.type === "content" ? result.output.value[0] : undefined;
        if (reply?.type !== "text")
          throw new Error("Investigation fixture did not receive tool output.");
        openedInvestigation.parse(JSON.parse(reply.text));
      }
      const next = script.shift();
      if (next === undefined)
        throw new Error("Deterministic fixture response script was exhausted.");
      await Promise.resolve();
      return next;
    },
  });
}
