import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI, openai } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";

import { jsonValueSchema } from "../shared/json.js";

import type { JsonValue } from "../shared/json.js";
import type { ApiModelSlot, ChatGPTPlanSlot, ModelSlot } from "./config.js";
import type { LanguageModel } from "ai";

const OPENAI_API = "https://api.openai.com/v1";
const chatGPTModel = z.object({ slug: z.string(), visibility: z.string().optional() });
const chatGPTModelCatalog = z.object({ models: z.array(chatGPTModel) });

const providerToolPayload = z.object({ tools: z.array(jsonValueSchema) });
export const providerToolBody = z.preprocess((body) => {
  if (typeof body !== "string") return body;
  try {
    return providerToolPayload.parse(JSON.parse(body));
  } catch {
    return undefined;
  }
}, providerToolPayload);

export async function openChatGPTPlan(
  accessToken: string,
  slots: readonly ChatGPTPlanSlot[],
  fetchOpenAI: typeof fetch = fetch,
): Promise<
  (
    slot: ChatGPTPlanSlot,
    onProviderRequestTools?: (definitions: readonly JsonValue[]) => void,
  ) => LanguageModel
> {
  const response = await fetchOpenAI(`${OPENAI_API}/models`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`ChatGPT plan model lookup failed with HTTP ${String(response.status)}.`);
  }
  const catalog = chatGPTModelCatalog.parse(await response.json());
  const available = new Set(
    catalog.models.filter(({ visibility }) => visibility === "list").map(({ slug }) => slug),
  );
  for (const { model } of slots) {
    if (!available.has(model)) {
      throw new Error(`The connected ChatGPT account does not list ${model} for plan usage.`);
    }
  }

  return (slot, onProviderRequestTools) => {
    const provider = createOpenAI({
      apiKey: accessToken,
      baseURL: OPENAI_API,
      fetch: async (input, init) => {
        const parsed = providerToolBody.safeParse(init?.body);
        if (parsed.success) onProviderRequestTools?.(parsed.data.tools);
        return await fetchOpenAI(input, { ...init, redirect: "error" });
      },
    });
    return provider.responses(slot.model);
  };
}

function credentialFor(slot: ApiModelSlot): string | undefined {
  if (slot.credentialEnv === undefined) return undefined;
  const credential = process.env[slot.credentialEnv];
  if (credential === undefined || credential.length === 0) {
    throw new Error(
      `Environment variable ${slot.credentialEnv} is not set for model slot ${slot.id}.`,
    );
  }
  return credential;
}

function anthropicFetch(
  onProviderRequestTools?: (definitions: readonly JsonValue[]) => void,
): typeof fetch {
  return async (input, init) => {
    const parsed = providerToolBody.safeParse(init?.body);
    if (parsed.success) onProviderRequestTools?.(parsed.data.tools);
    return await fetch(input, init);
  };
}

export function createProviderModel(
  slot: ModelSlot,
  onProviderRequestTools?: (definitions: readonly JsonValue[]) => void,
): LanguageModel {
  if (slot.provider === "openai-chatgpt-plan") {
    throw new Error("ChatGPT plan slots require a local run with --chatgpt-plan.");
  }
  if (slot.provider === "fixture") {
    throw new Error("The fixture provider is available only to deterministic local tests.");
  }

  const credential = credentialFor(slot);
  switch (slot.provider) {
    case "anthropic": {
      const provider = createAnthropic({
        ...(credential !== undefined && { apiKey: credential }),
        fetch: anthropicFetch(onProviderRequestTools),
      });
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
