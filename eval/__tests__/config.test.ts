import { describe, expect, it } from "vite-plus/test";

import { parseEvaluationConfig } from "../config.js";
import { jsonValueSchema } from "../json.js";

import { evaluationConfig, fixtureSlot } from "./records.js";

import type { JsonValue } from "../json.js";
import type { ModelProvider } from "../types.js";

function rawConfig(provider: ModelProvider, baseURL?: string): JsonValue {
  return jsonValueSchema.parse(
    evaluationConfig({
      models: [{ ...fixtureSlot, provider, ...(baseURL !== undefined && { baseURL }) }],
    }),
  );
}

describe("evaluation configuration pricing", () => {
  it("requires positive prices for non-local live models", () => {
    expect(() => parseEvaluationConfig(rawConfig("openai-chat"))).toThrow(
      /positive input and output prices/i,
    );
  });

  it("allows explicit zero prices for a local OpenAI-compatible endpoint", () => {
    const config = parseEvaluationConfig(
      rawConfig("openai-compatible", "http://localhost:11434/v1"),
    );
    expect(config.models[0]?.inputUsdPerMillion).toBe(0);
    expect(config.models[0]?.outputUsdPerMillion).toBe(0);
  });
});
