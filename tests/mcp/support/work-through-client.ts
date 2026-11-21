import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { onTestFinished } from "vite-plus/test";

import { createServer, TOOL_NAME, type ServerOptions } from "../../../src/mcp/server.js";
import { NUDGE_MARKER } from "../../../src/mcp/thought.js";

import type { thoughtInputSchema } from "../../../src/mcp/thought.js";
import type { CallToolResult } from "@modelcontextprotocol/client";
import type { z } from "zod";

type WorkThroughArguments = z.input<typeof thoughtInputSchema>;

interface WorkThroughReply {
  result: CallToolResult;
  text: string;
  digest: string;
  nudges: number;
}

export async function connectInMemory(options?: ServerOptions): Promise<Client> {
  const server = createServer(options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  onTestFinished(async () => {
    await client.close();
  });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

export async function callWorkThrough(
  client: Client,
  arguments_: WorkThroughArguments,
): Promise<WorkThroughReply> {
  const result = await client.callTool({ name: TOOL_NAME, arguments: { ...arguments_ } });
  const block = result.content[0];
  if (result.isError === true || block?.type !== "text") {
    throw new Error(`${TOOL_NAME} should return a text block first`);
  }
  const digestLine = block.text.slice(block.text.lastIndexOf("\n") + 1);
  if (!/^digest: [A-Za-z0-9_-]+$/.test(digestLine)) {
    throw new Error(`${TOOL_NAME} should return a Digest on the last line`);
  }
  return {
    result,
    text: block.text,
    digest: digestLine.slice("digest: ".length),
    nudges: block.text.split(NUDGE_MARKER).length - 1,
  };
}

export async function callChain(
  client: Client,
  thoughts: readonly Omit<WorkThroughArguments, "digest">[],
  digest?: string,
): Promise<WorkThroughReply[]> {
  const replies: WorkThroughReply[] = [];
  let previous = digest;
  for (const thought of thoughts) {
    const reply = await callWorkThrough(client, {
      ...thought,
      ...(previous !== undefined && { digest: previous }),
    });
    replies.push(reply);
    previous = reply.digest;
  }
  return replies;
}
