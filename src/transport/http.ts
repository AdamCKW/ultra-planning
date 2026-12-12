import { createServer as createNodeServer } from "node:http";

import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";

import { createHttpInvestigationScopes, registerHttpInvestigation } from "../mcp/investigation.js";

import type { McpServer } from "@modelcontextprotocol/server";
import type { ServerResponse } from "node:http";

export interface HttpServerOptions {
  host: string;
  port: number;
  route: string;
  allowedOriginHostnames: readonly string[];
}

export interface RunningHttpServer {
  endpoint: URL;
  close(): Promise<void>;
}

const DEFAULT_ORIGIN_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"] as const;

function parseHost(host: string | undefined): URL | null {
  if (host === undefined || host.length === 0 || host.trim() !== host || /[\s/?#@\\]/.test(host)) {
    return null;
  }
  const parsed = URL.parse(`http://${host}`);
  return parsed !== null &&
    parsed.hostname.length > 0 &&
    parsed.username.length === 0 &&
    parsed.password.length === 0 &&
    parsed.pathname === "/" &&
    parsed.search.length === 0 &&
    parsed.hash.length === 0
    ? parsed
    : null;
}

function normalizeAllowedHostname(hostname: string): string {
  const isIpv6Literal = hostname.startsWith("[") && hostname.endsWith("]");
  const parsed =
    hostname.includes("*") || (!isIpv6Literal && hostname.includes(":"))
      ? null
      : parseHost(hostname);
  if (
    parsed === null ||
    parsed.port.length > 0 ||
    parsed.hostname.startsWith("[") !== isIpv6Literal
  ) {
    throw new Error(`Invalid Origin allowlist hostname: ${hostname}`);
  }
  return parsed.hostname;
}

export function readHttpServerOptions(
  environment: NodeJS.ProcessEnv = process.env,
): HttpServerOptions {
  const host = environment["ULTRATHINKING_HTTP_HOST"] ?? "127.0.0.1";
  if (host.length === 0 || host.trim() !== host || /\s/.test(host)) {
    throw new Error("ULTRATHINKING_HTTP_HOST must be a valid bind address");
  }

  const rawPort = environment["ULTRATHINKING_HTTP_PORT"] ?? "3000";
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || !Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error("ULTRATHINKING_HTTP_PORT must be an integer from 1 to 65535");
  }

  const route = environment["ULTRATHINKING_HTTP_ROUTE"] ?? "/mcp";
  if (!route.startsWith("/") || route.startsWith("//") || /[?#\\\s]/.test(route)) {
    throw new Error(
      "ULTRATHINKING_HTTP_ROUTE must be an absolute URL path without query or fragment",
    );
  }

  const configuredHostnames = environment["ULTRATHINKING_ALLOWED_ORIGIN_HOSTNAMES"];
  const allowedOriginHostnames =
    configuredHostnames === undefined
      ? [...DEFAULT_ORIGIN_HOSTNAMES]
      : configuredHostnames.trim().length === 0
        ? []
        : configuredHostnames
            .split(",")
            .map((hostname) => normalizeAllowedHostname(hostname.trim()));

  return { host, port, route, allowedOriginHostnames };
}

function isAllowedOrigin(
  origin: string | undefined,
  allowedHostnames: ReadonlySet<string>,
): boolean {
  if (origin === undefined) {
    return true;
  }
  const parsed = URL.parse(origin);
  return (
    parsed !== null &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.origin === origin &&
    allowedHostnames.has(parsed.hostname.toLowerCase())
  );
}

function isRequestOnRoute(requestTarget: string | undefined, route: string): boolean {
  return (
    requestTarget !== undefined &&
    requestTarget.startsWith("/") &&
    !requestTarget.startsWith("//") &&
    URL.parse(requestTarget, "http://localhost")?.pathname === route
  );
}

function rejectRequest(response: ServerResponse): void {
  response.writeHead(403, { "content-type": "text/plain; charset=utf-8" }).end("Forbidden");
}

export async function startHttpServer(
  options: HttpServerOptions,
  createMcpServerFactory: () => McpServer,
  includeInvestigation = false,
): Promise<RunningHttpServer> {
  const scopes = includeInvestigation ? createHttpInvestigationScopes() : undefined;
  const handler = createMcpHandler(
    () => {
      const server = createMcpServerFactory();
      if (scopes !== undefined) {
        registerHttpInvestigation(server, scopes);
      }
      return server;
    },
    { legacy: "reject" },
  );
  const closeHandlerAndScopes = async (closeServer?: () => Promise<void>): Promise<void> => {
    try {
      if (closeServer !== undefined) {
        await closeServer();
      }
      await handler.close();
    } finally {
      scopes?.close();
    }
  };
  const nodeHandler = toNodeHandler(handler);
  const allowedHostnames = new Set(
    options.allowedOriginHostnames.map((hostname) => hostname.toLowerCase()),
  );
  const server = createNodeServer((request, response) => {
    if (parseHost(request.headers.host) === null) {
      rejectRequest(response);
      return;
    }

    if (!isAllowedOrigin(request.headers.origin, allowedHostnames)) {
      rejectRequest(response);
      return;
    }

    if (!isRequestOnRoute(request.url, options.route)) {
      response.writeHead(404).end();
      return;
    }

    const nodeRequest = {
      ...(request.method !== undefined && { method: request.method }),
      ...(request.url !== undefined && { url: request.url }),
      headers: request.headers,
      async *[Symbol.asyncIterator]() {
        yield* request;
      },
    };
    void nodeHandler(nodeRequest, response);
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        reject(error);
      };
      server.once("error", onError);
      server.listen(options.port, options.host, () => {
        server.off("error", onError);
        resolve();
      });
    });
  } catch (error) {
    await closeHandlerAndScopes();
    throw error;
  }

  const address = server.address();
  if (address === null || typeof address === "string") {
    await closeHandlerAndScopes();
    throw new Error("HTTP server did not bind to a TCP address");
  }

  const hostname = address.family === "IPv6" ? `[${address.address}]` : address.address;
  const endpoint = new URL(`http://${hostname}:${String(address.port)}${options.route}`);

  return {
    endpoint,
    async close() {
      const closeServer = async (): Promise<void> => {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error === undefined) {
              resolve();
            } else {
              reject(error);
            }
          });
        });
      };
      await closeHandlerAndScopes(closeServer);
    },
  };
}
