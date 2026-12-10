import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { TOOL_NAME } from "../../src/mcp/server.js";
import { NUDGE_MARKER, thoughtInputSchema } from "../../src/mcp/thought.js";

const server = new McpServer({ name: "eval-nudge-fixture", version: "1.0.0" });

server.registerTool(
  TOOL_NAME,
  {
    description: "Local deterministic fixture for marked Nudge telemetry.",
    inputSchema: thoughtInputSchema,
  },
  ({ kind, content }) => ({
    ...(kind === "step" && content === "Return an MCP isError result." && { isError: true }),
    content: [{ type: "text", text: `${NUDGE_MARKER} Fixture advice.\ndigest: fixture` }],
  }),
);

serveStdio(() => server);
