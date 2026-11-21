# Stateless server with an echoed Digest, not server memory

Ultra Planning keeps no Thoughts or other data between calls. The checks that look across Thoughts (a stable answer, repeated Thoughts, the soft cap) work through a Digest: a small token the server mints in each reply and the model sends back with its next call. The original sequential-thinking server kept a per-connection history that the model never saw, and that history grew without limit (10 GB+). MCP 2026-07-28 is a stateless protocol and recommends server-minted handles passed as tool arguments. Every check worth doing can run from a small Digest, so server memory would add risk and buy nothing.

## Considered Options

- **Server memory (in-process or persisted):** rejected. It breaks under stateless 2026-07-28 transports and horizontal scaling, and brings back the original's unbounded growth.
- **No cross-Thought checks:** rejected. Answer-agreement and duplicate checks are the main lever against over-calling and wasted tokens.

## Consequences

- The model may drop the Digest, send back an old one, or copy it wrongly. When the Digest is missing or can't be decoded, the checks switch off quietly for that chain rather than raising false "you're repeating" alarms, because false alarms are the main Regression risk.
- The Digest is unsigned. Tampering only harms the model's own Nudges, and signing would need a server secret.

See `.scratch/better-thinking-mcp/issues/05-tool-surface.md` and `research/cross-thought-checks.md`.
