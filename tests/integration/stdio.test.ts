import { spawn } from "node:child_process";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { serverCommand } from "../support/server-command.js";
import { callWorkThrough, callChain } from "../support/work-through-client.js";

type StartupResult = {
  status: "exited" | "ready" | "timeout";
  code: number | null;
  stderr: string;
};

async function observeStartup(toolSelection: string): Promise<StartupResult> {
  const child = spawn(serverCommand.command, serverCommand.args, {
    env: { ...process.env, ULTRATHINKING_TOOLS: toolSelection },
    stdio: ["ignore", "ignore", "pipe"],
  });
  child.stderr.setEncoding("utf8");
  let stderr = "";

  return await new Promise<StartupResult>((resolve, reject) => {
    let settled = false;
    const finish = (result: StartupResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(result);
    };
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      finish({ status: "timeout", code: null, stderr });
    }, 5000);

    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      if (stderr.includes("MCP server running on stdio")) {
        child.kill("SIGTERM");
        finish({ status: "ready", code: null, stderr });
      }
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => finish({ status: "exited", code, stderr }));
  });
}

describe("CLI over stdio", () => {
  const invalidToolSelections = [
    { tools: "work_through,misspelled", problem: "misspelled" },
    { tools: "", problem: "empty" },
  ] as const;
  let invalidStartupResults = new Map<string, StartupResult>();

  beforeAll(async () => {
    const results = await Promise.all(
      invalidToolSelections.map(async ({ tools }) => [tools, await observeStartup(tools)] as const),
    );
    invalidStartupResults = new Map(results);
  });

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
      expect(tools.map((tool) => tool.name)).toEqual(["work_through"]);
      await callWorkThrough(client, { kind: "step", content: "first thought" });
    } finally {
      await client.close();
    }

    expect(diagnostics).toContain("MCP server running on stdio");
  });

  it("rejects the 2025 initialization handshake", async () => {
    const client = new Client(
      { name: "stdio-2025-client", version: "1.0.0" },
      { versionNegotiation: { mode: "legacy" } },
    );
    try {
      await expect(
        client.connect(new StdioClientTransport({ ...serverCommand, stderr: "pipe" })),
      ).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it("offers investigation when selected at launch", async () => {
    const transport = new StdioClientTransport({
      ...serverCommand,
      env: { ULTRATHINKING_TOOLS: "work_through,investigation" },
      stderr: "pipe",
    });
    const client = new Client(
      { name: "stdio-investigation-client", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );

    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([
        "work_through",
        "investigation",
      ]);
    } finally {
      await client.close();
    }
  });

  it.each(invalidToolSelections)(
    "fails startup with a useful error for tools '$tools'",
    ({ tools, problem }) => {
      const result = invalidStartupResults.get(tools);
      if (result === undefined) throw new Error(`No startup result for tools '${tools}'`);

      expect(result).toMatchObject({ status: "exited", code: 1 });
      expect(result.stderr).toContain(problem);
    },
  );

  it("applies the configured soft-cap threshold to MCP calls", async () => {
    const transport = new StdioClientTransport({
      ...serverCommand,
      env: { ULTRATHINKING_SOFT_CAP_THRESHOLD: "2" },
      stderr: "pipe",
    });
    const client = new Client(
      { name: "stdio-config-client", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );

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
