import { request as httpRequest } from "node:http";
import { connect as tcpConnect } from "node:net";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { createHttpInvestigationScopes } from "../../src/mcp/investigation.js";
import { createServer } from "../../src/mcp/server.js";
import { readHttpServerOptions, startHttpServer } from "../../src/transport/http.js";
import { callWorkThrough } from "../support/work-through-client.js";

import type { RunningHttpServer } from "../../src/transport/http.js";

async function postStatus(endpoint: URL, headers: Record<string, string>): Promise<number> {
  return await new Promise((resolve, reject) => {
    const request = httpRequest(
      endpoint,
      { method: "POST", headers: { "content-type": "application/json", ...headers } },
      (response) => {
        response.resume();
        response.once("end", () => {
          resolve(response.statusCode ?? 0);
        });
      },
    );
    request.once("error", reject);
    request.end("{}");
  });
}

async function rawPostStatus(endpoint: URL, head: string): Promise<number> {
  return await new Promise((resolve, reject) => {
    const socket = tcpConnect(Number(endpoint.port), endpoint.hostname);
    let response = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(
        `${head}\r\nOrigin: https://trusted.example\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}`,
      );
    });
    socket.on("data", (chunk: string) => {
      response += chunk;
    });
    socket.once("end", () => {
      const statusCode = /^HTTP\/1\.\d (\d{3})/u.exec(response)?.[1];
      if (statusCode === undefined) {
        reject(new Error(`Unexpected HTTP response: ${response}`));
        return;
      }
      resolve(Number(statusCode));
    });
    socket.once("error", reject);
  });
}

describe("Streamable HTTP server", () => {
  async function start(route = "/mcp", includeInvestigation = false): Promise<RunningHttpServer> {
    const running = await startHttpServer(
      { host: "127.0.0.1", port: 0, route, allowedOriginHostnames: ["trusted.example"] },
      createServer,
      includeInvestigation,
    );
    onTestFinished(async () => {
      await running.close();
    });
    return running;
  }

  it("defaults to loopback, /mcp, port 3000, and localhost-class Origin hosts", () => {
    expect(readHttpServerOptions({})).toEqual({
      host: "127.0.0.1",
      port: 3000,
      route: "/mcp",
      allowedOriginHostnames: ["localhost", "127.0.0.1", "[::1]"],
    });
  });

  it("reads an intentional bind address, port, route, and hostname-only Origin allowlist", () => {
    expect(
      readHttpServerOptions({
        ULTRATHINKING_HTTP_HOST: "0.0.0.0",
        ULTRATHINKING_HTTP_PORT: "8443",
        ULTRATHINKING_HTTP_ROUTE: "/custom/mcp",
        ULTRATHINKING_ALLOWED_ORIGIN_HOSTNAMES: "chat.example, claude.example",
      }),
    ).toEqual({
      host: "0.0.0.0",
      port: 8443,
      route: "/custom/mcp",
      allowedOriginHostnames: ["chat.example", "claude.example"],
    });
  });

  it("rejects wildcard or Origin-style values in the hostname allowlist", () => {
    expect(() =>
      readHttpServerOptions({ ULTRATHINKING_ALLOWED_ORIGIN_HOSTNAMES: "https://*.example.com" }),
    ).toThrow("Invalid Origin allowlist hostname");
  });

  it("expires idle scopes, frees capacity, and clears scope state on close", () => {
    let currentTime = 0;
    const scopes = createHttpInvestigationScopes({
      maxScopes: 1,
      idleTimeoutMs: 10,
      now: () => currentTime,
    });
    try {
      const first = scopes.open({ action: "open", title: "First", content: "First Thought" });
      if (!("scopeId" in first)) throw new Error("Initial HTTP open did not return a scopeId");

      expect(
        scopes.open({ action: "open", title: "Blocked", content: "Scope capacity is full" }),
      ).toMatchObject({ error: { code: "limit" } });

      currentTime = 9;
      expect(
        scopes.process(first.scopeId, {
          action: "list",
          scopeId: first.scopeId,
          offset: 0,
          limit: 5,
        }),
      ).toMatchObject({ investigations: { items: [{ id: first.investigation.id }] } });
      currentTime = 18;
      expect(
        scopes.open({
          action: "open",
          title: "Still active",
          content: "Recent activity extended it",
        }),
      ).toMatchObject({ error: { code: "limit" } });

      currentTime = 19;
      const replacement = scopes.open({
        action: "open",
        title: "Replacement",
        content: "The idle scope expired",
      });
      if (!("scopeId" in replacement)) throw new Error("Replacement open did not return a scopeId");
      expect(
        scopes.process(first.scopeId, {
          action: "list",
          scopeId: first.scopeId,
          offset: 0,
          limit: 5,
        }),
      ).toMatchObject({ error: { code: "unknown_scope" } });

      scopes.close();
      expect(
        scopes.process(replacement.scopeId, {
          action: "list",
          scopeId: replacement.scopeId,
          offset: 0,
          limit: 5,
        }),
      ).toMatchObject({ error: { code: "unknown_scope" } });
    } finally {
      scopes.close();
    }
  });

  it("serves only work_through by default over HTTP", async () => {
    const server = await start("/custom/mcp");

    const client = new Client({ name: "http-test-client", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(server.endpoint));
      expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(["work_through"]);

      await callWorkThrough(client, { kind: "step", content: "first thought" });
    } finally {
      await client.close();
    }
  });

  it("serves both tools over HTTP when Investigation is selected", async () => {
    const server = await start("/custom/mcp", true);

    const client = new Client({ name: "http-investigation-test-client", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(server.endpoint));
      expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([
        "work_through",
        "investigation",
      ]);
    } finally {
      await client.close();
    }
  });

  it("rejects an explicitly empty Origin", async () => {
    const server = await start();

    const response = await fetch(server.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "" },
      body: "{}",
    });

    expect(response.status).toBe(403);
  });

  it("matches a valid Origin by hostname, regardless of scheme and port", async () => {
    const server = await start("/mcp", true);

    const client = new Client({ name: "origin-test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(server.endpoint, {
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("origin", "http://trusted.example:8123");
        return await fetch(input, { ...init, headers });
      },
    });

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();

      expect(tools.map((tool) => tool.name)).toEqual(["work_through", "investigation"]);
    } finally {
      await client.close();
    }
  });

  it.each([
    ["null", "the opaque origin token"],
    ["data:text/plain,opaque", "an opaque URL"],
    ["https://trusted.example/path", "a URL with a path"],
    ["not-an-origin", "a malformed value"],
    ["https://unlisted.example", "a hostname outside the allowlist"],
  ])("rejects %s as %s", async (origin) => {
    const server = await start();

    const response = await fetch(server.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: "{}",
    });

    expect(response.status).toBe(403);
  });

  it.each(["trusted.example:not-a-port", "http://trusted.example"])(
    "rejects invalid Host value %o independently of a valid Origin",
    async (host) => {
      const server = await start();

      const status = await postStatus(server.endpoint, {
        origin: "https://trusted.example",
        host,
      });

      expect(status).toBe(403);
    },
  );

  it("rejects a missing Host independently of a valid Origin", async () => {
    const server = await start();

    expect(await rawPostStatus(server.endpoint, `POST ${server.endpoint.pathname} HTTP/1.0`)).toBe(
      403,
    );
  });

  it("safely rejects malformed request-target URLs", async () => {
    const server = await start();

    const status = await rawPostStatus(
      server.endpoint,
      `POST http://[ HTTP/1.1\r\nHost: ${server.endpoint.host}`,
    );

    expect([400, 404]).toContain(status);
  });
});
