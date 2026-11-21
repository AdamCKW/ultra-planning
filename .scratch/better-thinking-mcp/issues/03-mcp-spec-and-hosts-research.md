# What does MCP 2026-07-28 offer, and what do hosts support?

Type: research
Status: resolved
Blocked by: —

## Question

What does the MCP 2026-07-28 revision define that matters here (tools, prompts, resources, tool annotations, structured output, stateless Streamable HTTP, architecture guidance at https://modelcontextprotocol.io/docs/2026-07-28/learn/architecture)? What does `@modelcontextprotocol/sdk` 1.32 support? What do ChatGPT (including whether it can run stdio servers / "GPT Sites"), Claude Desktop/Code and Cursor actually support today? Is there a clearly better stack than TypeScript?

## Answer

- 2026-07-28 is stateless: no `initialize`, no session id, version/capabilities in `_meta`, mandatory `server/discover`; sampling/roots/logging deprecated; annotations and `structuredContent`/`outputSchema` unchanged (also return text).
- **SDK 1.32 will never support 2026-07-28**; SDK v2 (`@modelcontextprotocol/server`, stable 2026-07-27, now 2.4.0) does and also serves older clients. v2 HTTP doesn't check `Origin` — we must.
- Tools are the only primitive every host shows the model; prompts are user-triggered; resources user-attached.
- ChatGPT asks for confirmation on tools without `readOnlyHint` → set readOnly/idempotent true, destructive/openWorld false.
- "GPT Sites runs stdio": **refuted** — Sites hosts remote MCP; ChatGPT reaches stdio only via desktop Codex host, Secure MCP Tunnel, or allowlisted plugins. ChatGPT web needs public HTTPS.
- No better stack than TypeScript. Unverified: Cursor/Claude connectors on 2026-07-28; how hosts feed structured output to the model.

Full findings: `research/mcp-spec-and-hosts.md`.
