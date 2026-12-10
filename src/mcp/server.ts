import { readFileSync } from "node:fs";

import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { INVESTIGATION_TOOL_NAME } from "./investigation.js";
import { DEFAULT_SOFT_CAP_THRESHOLD, processThought, thoughtInputSchema } from "./thought.js";

export const TOOL_NAME = "work_through";

const SOFT_CAP_THRESHOLD_ENV = "ULTRATHINKING_SOFT_CAP_THRESHOLD";
const TOOLS_ENV = "ULTRATHINKING_TOOLS";
const AVAILABLE_TOOL_NAMES = [TOOL_NAME, INVESTIGATION_TOOL_NAME] as const;
const DEFAULT_TOOL_NAMES = [TOOL_NAME] as const;
const EASY_TASK_INSTRUCTION =
  "Answer simple questions, direct lookups, and one-step tasks directly.";

export type ToolName = (typeof AVAILABLE_TOOL_NAMES)[number];

const packageJson = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
const { name, version } = z
  .object({ name: z.string(), version: z.string() })
  .parse(JSON.parse(packageJson));

export interface ServerOptions {
  softCapThreshold?: number;
  tools?: readonly ToolName[];
}

const toolDescription = `Use for difficult planning tasks with dependent steps; record a Thought. Answer simple questions, direct lookups, and one-step tasks directly. For sustained debugging that needs Branch history and host Observations, use the investigation tool if available.

Choose any kind in any order: plan outlines an approach; step works on the next useful part using relevant results so far; check re-solves independently and changes your answer only for a concrete, specific error; final gives the user your answer. The tool offers guidance, but does not verify a Check. Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.

Answer the user as soon as you can. A final call is optional. Make another call only to resolve a specific remaining uncertainty.`;

function isValidSoftCapThreshold(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

function isToolName(value: string): value is ToolName {
  return AVAILABLE_TOOL_NAMES.some((toolName) => toolName === value);
}

function parseToolNames(value: string | undefined): readonly ToolName[] {
  if (value === undefined) {
    return DEFAULT_TOOL_NAMES;
  }
  if (value.trim().length === 0) {
    throw new Error(`${TOOLS_ENV} must not be empty; choose at least one supported tool`);
  }

  const selected = new Set<ToolName>();
  for (const candidate of value.split(",").map((toolName) => toolName.trim())) {
    if (candidate.length === 0) {
      throw new Error(`${TOOLS_ENV} contains an empty tool name`);
    }
    if (!isToolName(candidate)) {
      throw new Error(
        `${TOOLS_ENV} contains unknown tool name "${candidate}". Supported tools: ${AVAILABLE_TOOL_NAMES.join(", ")}`,
      );
    }
    selected.add(candidate);
  }

  return AVAILABLE_TOOL_NAMES.filter((toolName) => selected.has(toolName));
}

export function readServerOptions(
  environment: NodeJS.ProcessEnv = process.env,
): ServerOptions & { tools: readonly ToolName[] } {
  const value = environment[SOFT_CAP_THRESHOLD_ENV];
  const tools = parseToolNames(environment[TOOLS_ENV]);
  if (value === undefined) {
    return { tools };
  }
  const softCapThreshold = Number(value);
  if (!/^\d+$/.test(value) || !isValidSoftCapThreshold(softCapThreshold)) {
    throw new Error(`${SOFT_CAP_THRESHOLD_ENV} must be a positive safe integer`);
  }
  return { softCapThreshold, tools };
}

export function createServer({
  softCapThreshold = DEFAULT_SOFT_CAP_THRESHOLD,
  tools = DEFAULT_TOOL_NAMES,
}: ServerOptions = {}): McpServer {
  if (!isValidSoftCapThreshold(softCapThreshold)) {
    throw new RangeError("softCapThreshold must be a positive safe integer");
  }

  const instructions = [
    ...(tools.includes(TOOL_NAME)
      ? ["Use work_through for difficult planning tasks with dependent steps."]
      : []),
    ...(tools.includes(INVESTIGATION_TOOL_NAME)
      ? [
          "Use investigation for sustained debugging or comparing approaches that need retained Branches and host Observations.",
        ]
      : []),
    EASY_TASK_INSTRUCTION,
  ].join(" ");
  const server = new McpServer({ name, version }, { instructions });

  if (tools.includes(TOOL_NAME)) {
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
  }

  return server;
}
