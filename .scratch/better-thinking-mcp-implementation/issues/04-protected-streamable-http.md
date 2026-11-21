# 04: Connect through protected Streamable HTTP

**What to build:** Self-hosters can explicitly start Streamable HTTP with the same tool behavior and a documented external authentication boundary.

**Blocked by:** 01: Use work_through through the local CLI.

Status: resolved

Source: [Ultrathinking v1 specification](../../better-thinking-mcp/spec.md).

- [x] Define and document HTTP selection, route, port, binding and allowlist configuration; stdio remains the default.
- [x] Allow missing Origin; return 403 for present empty, malformed, opaque or unlisted Origin; validate serialized Origin syntax before explicit hostname matching.
- [x] Validate Host independently with 403 for invalid values; use trusted localhost-class origins and loopback defaults, with intentional network binding.
- [x] Document hostname-only matching limitations and self-hoster responsibility for TLS and authentication; define a gateway deployment that prevents backend bypass.
- [x] Verify tool calls over HTTP, Origin/Host boundary cases and protected gateway behavior for missing/invalid credentials returning 401/403.
- [x] Keep built-in OAuth, third-party security-package adoption, containers and project-operated hosting out of scope.

## Answer

Implemented opt-in Streamable HTTP with stdio retained as the default. The CLI uses `--transport http`; route, port, bind host, Origin hostname allowlist and soft-cap threshold are operator-configurable. Origin and Host validation run independently, with missing Origin allowed and malformed/present-untrusted Origins or invalid Hosts rejected with 403. Host checking is syntax-only; it is not a Host allowlist or authentication.

Added a self-hosting gateway contract for TLS, authentication and backend isolation. The gateway fixture returns 401 for missing credentials, 403 for invalid credentials, and forwards an authorized MCP call. Built-in OAuth and project-operated hosting remain out of scope.

Verification: typecheck, build, lint, changed-file formatting, and all 35 Vitest tests pass. Full-repo Prettier still flags ten pre-existing specification/research Markdown files.
