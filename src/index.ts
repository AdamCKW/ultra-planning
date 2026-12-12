#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { INVESTIGATION_TOOL_NAME, registerInvestigation } from "./mcp/investigation.js";
import { createServer, readServerOptions } from "./mcp/server.js";
import { readHttpServerOptions, startHttpServer } from "./transport/http.js";

type TransportMode = "stdio" | "http";

function selectTransport(arguments_: readonly string[]): TransportMode {
  if (arguments_.length === 0) {
    return "stdio";
  }
  if (arguments_.length !== 2 || arguments_[0] !== "--transport") {
    throw new Error("Usage: chronovex-mcp [--transport stdio|http]");
  }
  if (arguments_[1] === "stdio" || arguments_[1] === "http") {
    return arguments_[1];
  }
  throw new Error("Transport must be either stdio or http");
}

function onSignals(close: () => Promise<void>): void {
  let shutdownPromise: Promise<void> | undefined;
  const shutdown = async (): Promise<void> => {
    shutdownPromise ??= close();
    try {
      await shutdownPromise;
    } catch (error) {
      console.error("Failed to shut down MCP server", error);
      process.exitCode = 1;
    }
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

async function start(): Promise<void> {
  let transport: TransportMode;
  try {
    transport = selectTransport(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
    return;
  }

  let serverOptions: ReturnType<typeof readServerOptions>;
  try {
    serverOptions = readServerOptions();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return;
  }

  const createConfiguredServer = (): ReturnType<typeof createServer> => createServer(serverOptions);
  if (transport === "stdio") {
    const handle = serveStdio(
      () => {
        const server = createConfiguredServer();
        if (serverOptions.tools.includes(INVESTIGATION_TOOL_NAME)) {
          registerInvestigation(server);
        }
        return server;
      },
      { legacy: "reject" },
    );
    console.error("MCP server running on stdio");
    onSignals(async () => {
      await handle.close();
    });
    return;
  }

  try {
    const handle = await startHttpServer(
      readHttpServerOptions(),
      createConfiguredServer,
      serverOptions.tools.includes(INVESTIGATION_TOOL_NAME),
    );
    console.error(`MCP server running on Streamable HTTP at ${handle.endpoint.toString()}`);
    onSignals(async () => {
      await handle.close();
    });
  } catch (error) {
    console.error("Failed to start Streamable HTTP server", error);
    process.exitCode = 1;
  }
}

void start();
