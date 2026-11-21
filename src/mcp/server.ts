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

const toolDescription =
  "Use this optional tool for difficult tasks with several dependent steps, such as a multi-step calculation, a logic problem, or planning with constraints. Work through only the parts that help. For direct lookups, simple questions, or tasks with one obvious step, answer directly. Choose `plan` to outline an approach, `step` to continue, `check` to verify independently, and `final` when you have enough to answer. After `final`, give the user your answer.";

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
