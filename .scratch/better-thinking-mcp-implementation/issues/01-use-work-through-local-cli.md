# 01: Use work_through through the local CLI

**What to build:** A local MCP host can launch the CLI and use all four Thought kinds through stdio, replacing the echo scaffold.

**Blocked by:** None (can start immediately).

Status: resolved

Source: [Ultrathinking v1 specification](../../better-thinking-mcp/spec.md).

- [x] Migrate to official MCP SDK v2 while retaining default older-client compatibility; preserve the server factory testing seam.
- [x] Expose only work_through with the agreed description, kind guidance, annotations and required/optional inputs; reject invalid required inputs.
- [x] Return text-only guidance and a fresh unsigned versioned Digest on the final line; no outputSchema or structuredContent.
- [x] Allow any kind without a forced plan, model-specific restrictions or Thought-length cap; final guides the model to answer the user.
- [x] Default to stdio, keep stdout protocol-only and support orderly shutdown. Keep npm publication out of this work.
- [x] Verify tool discovery, all kinds, validation and replies through an MCP client, plus a built-CLI stdio smoke test; pass applicable build and repository checks.

## Answer

Implemented on the `feat/better-thinking-mcp` integration branch. The server now exposes the accepted `work_through` tool using MCP SDK v2, returns guidance and an unsigned versioned Digest as text, and runs over stdio by default with protocol-only stdout and orderly shutdown. The v2 stdio smoke test negotiated MCP 2026-07-28; legacy factory calls and all four kinds are covered through the in-memory client seam.

Verification: typecheck, build, lint, changed-file formatting, and all 13 Vitest tests pass. Full-repo formatting still flags ten pre-existing specification/research Markdown files.
