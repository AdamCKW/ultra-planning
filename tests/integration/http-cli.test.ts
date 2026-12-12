import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer as createTcpServer } from "node:net";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vite-plus/test";
import { z } from "zod";

import { serverCommand } from "../support/server-command.js";
import { callWorkThrough } from "../support/work-through-client.js";

import type { ChildProcess } from "node:child_process";

const optionalSchemaDescription = z.string().optional();
const schemaItem = z.looseObject({ format: optionalSchemaDescription });
const schemaProperty = z.looseObject({
  description: optionalSchemaDescription,
  format: optionalSchemaDescription,
  items: schemaItem.optional(),
});
const investigationToolSchema = z.looseObject({
  type: z.literal("object"),
  properties: z.record(z.string(), schemaProperty),
});

async function findAvailablePort(): Promise<number> {
  const server = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Could not allocate a TCP port for the HTTP CLI test");
  }
  const { port } = address;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) {
        resolve();
      } else {
        reject(error);
      }
    });
  });
  return port;
}

async function waitForStartup(child: ChildProcess, getStderr: () => string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`HTTP CLI did not start. stderr: ${getStderr()}`));
    }, 5000);
    child.stderr?.on("data", () => {
      if (!getStderr().includes("MCP server running on Streamable HTTP")) {
        return;
      }
      clearTimeout(timeout);
      resolve();
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      reject(
        new Error(`HTTP CLI exited before starting with code ${String(code)}: ${getStderr()}`),
      );
    });
  });
}

type RunningServer = {
  child: ChildProcess;
  endpoint: URL;
  output: { stderr: string; stdout: string };
};

async function startServer(extraEnvironment: Record<string, string> = {}): Promise<RunningServer> {
  const port = await findAvailablePort();
  const child = spawn(serverCommand.command, [...serverCommand.args, "--transport", "http"], {
    env: {
      ...process.env,
      ULTRATHINKING_HTTP_HOST: "127.0.0.1",
      ULTRATHINKING_HTTP_PORT: String(port),
      ULTRATHINKING_HTTP_ROUTE: "/custom/mcp",
      ULTRATHINKING_SOFT_CAP_THRESHOLD: "1",
      ...extraEnvironment,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = { stderr: "", stdout: "" };
  const runningServer = {
    child,
    endpoint: new URL(`http://127.0.0.1:${String(port)}/custom/mcp`),
    output,
  };
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    output.stderr += chunk;
  });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output.stdout += chunk;
  });
  await waitForStartup(child, () => output.stderr);
  return runningServer;
}

async function stopServer(child: ChildProcess | undefined): Promise<void> {
  if (
    child === undefined ||
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  ) {
    return;
  }
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  await exited;
}

describe("CLI over Streamable HTTP", () => {
  let server: RunningServer | undefined;
  let investigationServer: RunningServer | undefined;

  beforeAll(async () => {
    [server, investigationServer] = await Promise.all([
      startServer(),
      startServer({ ULTRATHINKING_TOOLS: "work_through,investigation" }),
    ]);
  });

  afterAll(async () => {
    await stopServer(server?.child);
    await stopServer(investigationServer?.child);
  });

  it("serves the configured HTTP endpoint and keeps diagnostics on stderr", async () => {
    const runningServer = server;
    if (runningServer === undefined) throw new Error("HTTP CLI did not start");

    const client = new Client(
      { name: "http-cli-test-client", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    onTestFinished(async () => {
      await client.close();
    });

    await client.connect(new StreamableHTTPClientTransport(runningServer.endpoint));

    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(["work_through"]);
    const reply = await callWorkThrough(client, {
      kind: "step",
      content: "explicit HTTP selection",
    });

    expect(reply.nudges).toBe(1);
    expect(runningServer.output.stderr).toContain(runningServer.endpoint.href);
    expect(runningServer.output.stdout).toBe("");
  });

  it("rejects the 2025 initialization handshake", async () => {
    if (server === undefined) throw new Error("HTTP CLI did not start");
    const response = await fetch(server.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "http-2025-client", version: "1.0.0" },
        },
      }),
    });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("-32022");
  });

  it("retains isolated Investigation scopes across HTTP requests and reclaims delete capacity", async () => {
    const runningServer = investigationServer;
    if (runningServer === undefined) throw new Error("HTTP Investigation server did not start");

    const client = new Client(
      { name: "http-investigation-test-client", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } },
    );
    onTestFinished(async () => {
      await client.close();
    });
    await client.connect(new StreamableHTTPClientTransport(runningServer.endpoint));

    const investigationTool = (await client.listTools()).tools.find(
      ({ name }) => name === "investigation",
    );
    if (investigationTool === undefined) {
      throw new Error("Investigation tool was not listed over HTTP");
    }
    expect(investigationTool.annotations).toMatchObject({ destructiveHint: true });
    const investigationSchema = investigationToolSchema.parse(investigationTool.inputSchema);
    const serializedSchema = JSON.stringify(investigationTool.inputSchema);
    expect(serializedSchema).not.toContain('"oneOf"');
    expect(serializedSchema).not.toContain('"pattern"');
    expect(investigationSchema.properties["scopeId"]?.format).toBe("uuid");
    expect(investigationSchema.properties["observationIds"]?.items?.format).toBe("uuid");
    expect(investigationSchema.properties["action"]?.description).toContain(
      "list: scopeId [offset, limit]",
    );

    type InvestigationCallResult = Awaited<ReturnType<Client["callTool"]>>;
    const call = async (
      arguments_: Record<string, string | number | object>,
    ): Promise<InvestigationCallResult> =>
      await client.callTool({ name: "investigation", arguments: arguments_ });
    const opened = z.object({
      scopeId: z.string().uuid(),
      investigation: z.object({ id: z.string().uuid() }),
      branch: z.object({ id: z.string().uuid() }),
      thought: z.object({ id: z.string().uuid() }),
    });
    const investigationSummary = z.object({ id: z.string().uuid() });
    const investigationPage = z.object({
      items: z.array(investigationSummary),
      nextOffset: z.number().nullable(),
    });
    const listReply = z.object({ investigations: investigationPage });
    const listedIds = async (scopeId: string): Promise<string[]> => {
      const page = listReply.parse(
        (await call({ action: "list", scopeId, offset: 0, limit: 10 })).structuredContent,
      ).investigations;
      const ids = page.items.map(({ id }) => id);
      if (page.nextOffset === null) return ids;
      const nextPage = listReply.parse(
        (await call({ action: "list", scopeId, offset: page.nextOffset, limit: 10 }))
          .structuredContent,
      ).investigations;
      return [...ids, ...nextPage.items.map(({ id }) => id)];
    };

    const first = opened.parse(
      (await call({ action: "open", title: "Scope A", content: "Start a retained Investigation" }))
        .structuredContent,
    );
    expect(await listedIds(first.scopeId)).toEqual([first.investigation.id]);

    const advanced = await call({
      action: "extend",
      scopeId: first.scopeId,
      investigationId: first.investigation.id,
      branchId: first.branch.id,
      expectedThoughtId: first.thought.id,
      content: "Continue after another HTTP request",
    });
    expect(advanced.isError).not.toBe(true);
    const advancedThought = z
      .object({ thought: z.object({ id: z.string().uuid() }) })
      .parse(advanced.structuredContent).thought;
    expect(
      await call({
        action: "history",
        scopeId: first.scopeId,
        investigationId: first.investigation.id,
        branchId: first.branch.id,
      }),
    ).toMatchObject({
      structuredContent: {
        branch: { currentThoughtId: advancedThought.id },
        thoughts: {
          items: [
            { content: "Start a retained Investigation" },
            { content: "Continue after another HTTP request" },
          ],
        },
      },
    });

    const second = opened.parse(
      (await call({ action: "open", title: "Scope B", content: "Separate workspace" }))
        .structuredContent,
    );
    expect(await listedIds(first.scopeId)).toEqual([first.investigation.id]);
    expect(await listedIds(second.scopeId)).toEqual([second.investigation.id]);
    expect(
      await call({
        action: "inspect",
        scopeId: second.scopeId,
        investigationId: first.investigation.id,
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "unknown_investigation" } },
    });

    const deletedTarget = opened.parse(
      (
        await call({
          action: "open",
          scopeId: first.scopeId,
          title: "Remove me",
          content: "This Investigation should free one slot",
        })
      ).structuredContent,
    );
    for (let index = 2; index < 16; index += 1) {
      expect(
        (
          await call({
            action: "open",
            scopeId: first.scopeId,
            title: `Investigation ${index}`,
            content: "Fill the scope capacity",
          })
        ).isError,
      ).not.toBe(true);
    }
    expect(await listedIds(first.scopeId)).toHaveLength(16);
    expect(
      await call({
        action: "open",
        scopeId: first.scopeId,
        title: "Overflow",
        content: "The scope is full",
      }),
    ).toMatchObject({ isError: true, structuredContent: { error: { code: "limit" } } });

    expect(
      await call({
        action: "delete",
        scopeId: first.scopeId,
        investigationId: deletedTarget.investigation.id,
      }),
    ).toMatchObject({
      structuredContent: { deleted: true, investigationId: deletedTarget.investigation.id },
    });
    expect(await listedIds(first.scopeId)).toHaveLength(15);
    expect(
      await call({
        action: "extend",
        scopeId: first.scopeId,
        investigationId: deletedTarget.investigation.id,
        branchId: deletedTarget.branch.id,
        expectedThoughtId: deletedTarget.thought.id,
        content: "This update must not find the deleted record",
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "unknown_investigation" } },
    });
    expect(
      await call({
        action: "delete",
        scopeId: first.scopeId,
        investigationId: deletedTarget.investigation.id,
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "unknown_investigation" } },
    });
    expect(
      await call({
        action: "open",
        scopeId: first.scopeId,
        title: "Reclaimed slot",
        content: "Delete returned one Investigation slot",
      }),
    ).toMatchObject({ structuredContent: { investigation: { title: "Reclaimed slot" } } });
    expect(await call({ action: "list", scopeId: randomUUID() })).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "unknown_scope" } },
    });
    expect(
      await call({
        action: "open",
        scopeId: randomUUID(),
        title: "Unknown scope",
        content: "This must not create or select a scope",
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "unknown_scope" } },
    });
    expect((await call({ action: "list" })).isError).toBe(true);
  });
});
