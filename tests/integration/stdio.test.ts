import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { describe, expect, it } from "vite-plus/test";

import { serverCommand } from "../support/server-command.js";
import { callWorkThrough, callChain } from "../support/work-through-client.js";

describe("CLI over stdio", () => {
  it("serves the modern protocol, keeps stdout protocol-only, and closes cleanly", async () => {
    const transport = new StdioClientTransport({ ...serverCommand, stderr: "pipe" });
    let diagnostics = "";
    transport.stderr?.on("data", (chunk: Buffer | string) => {
      diagnostics += chunk.toString();
    });
    const client = new Client(
      { name: "stdio-smoke-client", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(["work_through", "investigation"]);
      await callWorkThrough(client, { kind: "step", content: "first thought" });
    } finally {
      await client.close();
    }

    expect(diagnostics).toContain("MCP server running on stdio");
  });

  it("applies the configured soft-cap threshold to MCP calls", async () => {
    const transport = new StdioClientTransport({
      ...serverCommand,
      env: { ULTRATHINKING_SOFT_CAP_THRESHOLD: "2" },
      stderr: "pipe",
    });
    const client = new Client({ name: "stdio-config-client", version: "1.0.0" });

    try {
      await client.connect(transport);
      const replies = await callChain(client, [
        { kind: "step", content: "first" },
        { kind: "step", content: "second" },
      ]);
      expect(replies.map((reply) => reply.nudges)).toEqual([0, 1]);
    } finally {
      await client.close();
    }
  });
});
