import { spawn } from "node:child_process";
import { createServer as createTcpServer } from "node:net";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vite-plus/test";

import { callChain, serverCommand } from "./work-through-client.js";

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

async function waitForStartup(
  child: ReturnType<typeof spawn>,
  getStderr: () => string,
): Promise<void> {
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

async function waitForExit(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null) {
    return;
  }
  await new Promise<void>((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });
}

describe("CLI over Streamable HTTP", () => {
  it("starts HTTP only when explicitly selected and keeps diagnostics on stderr", async () => {
    const port = await findAvailablePort();
    const child = spawn(serverCommand.command, [...serverCommand.args, "--transport", "http"], {
      env: {
        ...process.env,
        ULTRATHINKING_HTTP_HOST: "127.0.0.1",
        ULTRATHINKING_HTTP_PORT: String(port),
        ULTRATHINKING_HTTP_ROUTE: "/custom/mcp",
        ULTRATHINKING_SOFT_CAP_THRESHOLD: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let stdout = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });

    const client = new Client({ name: "http-cli-test-client", version: "1.0.0" });
    let isConnected = false;
    try {
      await waitForStartup(child, () => stderr);
      const endpoint = new URL(`http://127.0.0.1:${String(port)}/custom/mcp`);
      const transport = new StreamableHTTPClientTransport(endpoint);
      await client.connect(transport);
      isConnected = true;

      const [reply] = await callChain(client, [
        { kind: "step", content: "explicit HTTP selection" },
      ]);

      expect(reply?.nudges).toBe(1);
      expect(stderr).toContain("http://127.0.0.1:");
      expect(stdout).toBe("");
    } finally {
      if (isConnected) {
        await client.close();
      }
      child.kill("SIGTERM");
      await waitForExit(child);
    }
  });
});
