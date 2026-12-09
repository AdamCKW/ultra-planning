# HTTP Investigations use server-owned scopes

This decision extends [ADR 0002](./0002-in-memory-investigations.md) to Streamable HTTP. ADR 0002 continues to describe stdio ownership.

## Context

The 2026-07-28 Streamable HTTP protocol does not retain transport sessions. The SDK creates a server for each request, so a Map owned by one MCP server instance cannot retain Investigations across calls.

A process-global Investigation Map would make `list` cross caller boundaries. Legacy transport sessions would break compatibility with current clients. The HTTP transport needs an explicit key that selects isolated in-memory state.

## Decision

Each running HTTP server owns a registry of scopes. Each scope contains its own Investigation Map and last-activity time. The initial `open` without a `scopeId` creates a scope and returns a cryptographically random UUID handle. Callers pass that handle to every later action, including `list`, `delete`, and additional `open` calls.

The handle is a bearer capability. A request with an unknown or expired handle returns `unknown_scope`; the server does not recreate it. HTTP servers retain at most 16 scopes. Each scope retains at most 16 Investigations. A scope expires after 30 minutes without activity. Shutdown clears the registry.

Both transports support `delete`. Deletion removes the selected Investigation and all nested state. Repeating a delete returns `unknown_investigation`, as do later actions targeting the deleted Investigation.

## Consequences

- HTTP state remains process-local and is lost on server restart.
- Clients must retain and protect the returned `scopeId`.
- Stdio keeps its implicit per-process scope and existing call shapes.
- The server adds no database or authentication layer. Self-hosters still provide gateway authentication as described in [Streamable HTTP](../streamable-http.md).

## Considered options

- **Global process Map:** rejected because listing or changing state could cross client boundaries.
- **Transport session IDs:** rejected because the current protocol and clients do not retain HTTP sessions.
- **Caller-supplied scope key:** rejected because arbitrary keys are predictable and could collide across callers.
