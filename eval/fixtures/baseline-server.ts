import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

import { BASELINE_TOOL_NAME } from "../shared/schema.js";

const thoughtSchema = z.object({
  thought: z.string(),
  nextThoughtNeeded: z.boolean(),
  thoughtNumber: z.number(),
  totalThoughts: z.number(),
  isRevision: z.boolean().optional(),
  revisesThought: z.number().optional(),
  branchFromThought: z.number().optional(),
  branchId: z.string().optional(),
  needsMoreThoughts: z.boolean().optional(),
});

const history: string[] = [];
const server = new McpServer({ name: "eval-baseline-fixture", version: "2.0.0" });

server.registerTool(
  BASELINE_TOOL_NAME,
  {
    description:
      "Mechanics-only fixture with the original required fields; not the pinned Baseline implementation.",
    inputSchema: thoughtSchema,
  },
  (input) => {
    history.push(input.thought);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            thoughtNumber: input.thoughtNumber,
            totalThoughts: input.totalThoughts,
            nextThoughtNeeded: input.nextThoughtNeeded,
            branches: [],
            thoughtHistoryLength: history.length,
          }),
        },
      ],
    };
  },
);

serveStdio(() => server);
