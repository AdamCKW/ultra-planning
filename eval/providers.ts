import { anthropic, createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI, openai } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

import type { ModelSlot } from "./config.js";
import type { LanguageModel } from "ai";

function credentialFor(slot: ModelSlot): string | undefined {
  if (slot.credentialEnv === undefined) return undefined;
  const credential = process.env[slot.credentialEnv];
  if (credential === undefined || credential.length === 0) {
    throw new Error(
      `Environment variable ${slot.credentialEnv} is not set for model slot ${slot.id}.`,
    );
  }
  return credential;
}

export function createProviderModel(slot: ModelSlot): LanguageModel {
  if (slot.provider === "fixture") {
    throw new Error("The fixture provider is available only to deterministic local tests.");
  }

  const credential = credentialFor(slot);
  switch (slot.provider) {
    case "anthropic": {
      const provider =
        credential === undefined ? anthropic : createAnthropic({ apiKey: credential });
      return provider(slot.model);
    }
    case "openai-chat": {
      const provider = credential === undefined ? openai : createOpenAI({ apiKey: credential });
      return provider.chat(slot.model);
    }
    case "openai-responses": {
      const provider = credential === undefined ? openai : createOpenAI({ apiKey: credential });
      return provider.responses(slot.model);
    }
    case "openai-compatible": {
      if (slot.baseURL === undefined) throw new Error(`Model slot ${slot.id} requires a baseURL.`);
      const provider = createOpenAICompatible({
        name: `eval-${slot.id}`,
        baseURL: slot.baseURL,
        ...(credential !== undefined && { apiKey: credential }),
      });
      return provider.chatModel(slot.model);
    }
  }
}
