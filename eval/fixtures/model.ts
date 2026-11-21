import { MockLanguageModelV4 } from "ai/test";

import { TOOL_NAME } from "../../src/mcp/server.js";
import { BASELINE_TOOL_NAME } from "../shared/schema.js";

import type { ModelSlot } from "../run/config.js";
import type { ModelContext } from "../run/runner.js";

type FixtureResponse = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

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

export function createFixtureModel(_slot: ModelSlot, context: ModelContext): MockLanguageModelV4 {
  const answer = context.task.expectedAnswer;
  let script: FixtureResponse[];

  switch (context.condition) {
    case "no-mcp": {
      script = [textAnswer(answer)];
      break;
    }
    case "baseline": {
      script = [
        toolCall(BASELINE_TOOL_NAME, {
          thought: "Check the arithmetic.",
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
        toolCall(TOOL_NAME, {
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
    doGenerate: async () => {
      const next = script.shift();
      if (next === undefined)
        throw new Error("Deterministic fixture response script was exhausted.");
      await Promise.resolve();
      return next;
    },
  });
}
