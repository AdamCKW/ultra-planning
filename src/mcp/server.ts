import { readFileSync } from "node:fs";

import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { DEFAULT_SOFT_CAP_THRESHOLD, processThought, thoughtInputSchema } from "./thought.js";

export const TOOL_NAME = "work_through";

const SOFT_CAP_THRESHOLD_ENV = "ULTRATHINKING_SOFT_CAP_THRESHOLD";

const packageJson = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
const { name, version } = z
  .object({ name: z.string(), version: z.string() })
  .parse(JSON.parse(packageJson));

export interface ServerOptions {
  softCapThreshold?: number;
}

const toolDescription = `Use this optional tool to record a Thought for a difficult task with dependent steps. Answer simple questions, direct lookups, and one-step tasks directly. For sustained debugging that needs Branch history and host Observations, use the investigation tool if available.

Choose any kind in any order: plan outlines an approach; step works on the next useful part using relevant results so far; check re-solves independently and changes your answer only for a concrete, specific error; final gives the user your answer. The tool offers guidance, but does not verify a Check. Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.

Answer the user as soon as you can. A final call is optional. Make another call only to resolve a specific remaining uncertainty.`;

function isValidSoftCapThreshold(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

export function readServerOptions(environment: NodeJS.ProcessEnv = process.env): ServerOptions {
  const value = environment[SOFT_CAP_THRESHOLD_ENV];
  if (value === undefined) {
    return {};
  }
  const softCapThreshold = Number(value);
  if (!/^\d+$/.test(value) || !isValidSoftCapThreshold(softCapThreshold)) {
    throw new Error(`${SOFT_CAP_THRESHOLD_ENV} must be a positive safe integer`);
  }
  return { softCapThreshold };
}

export function createServer({
  softCapThreshold = DEFAULT_SOFT_CAP_THRESHOLD,
}: ServerOptions = {}): McpServer {
  if (!isValidSoftCapThreshold(softCapThreshold)) {
    throw new RangeError("softCapThreshold must be a positive safe integer");
  }

  const server = new McpServer({ name, version });

  server.registerTool(
    TOOL_NAME,
    {
      description: toolDescription,
      inputSchema: thoughtInputSchema,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (input) => ({
      content: [{ type: "text", text: processThought(input, softCapThreshold) }],
    }),
  );

  return server;
}
