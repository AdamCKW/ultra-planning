# Which MCP SDK: stay on v1.32 or move to v2?

Type: grilling
Status: resolved
Blocked by: —

## Question

SDK v1.32 (current scaffold) will never support MCP 2026-07-28; SDK v2 (`@modelcontextprotocol/server`, stable since 2026-07-27) does and still serves older clients, but is new and needs our own `Origin` check. Given the target revision (see "What does MCP 2026-07-28 offer, and what do hosts support?"), which SDK does the spec build on?

## Answer

Target SDK v2 (`@modelcontextprotocol/server`) and keep its default dual-era compatibility so older hosts can continue to connect. The spec must include an application-owned `Origin` check for Streamable HTTP because the v2 HTTP transport does not perform one. The current scaffold's Node and Zod versions meet v2's requirements.
