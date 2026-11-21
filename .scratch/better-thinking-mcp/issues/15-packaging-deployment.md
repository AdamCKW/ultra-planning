# Packaging and deployment: what must v1 ship and who operates HTTP?

Type: grilling
Labels: wayfinder:grilling
Status: resolved
Blocked by: —

## Question

What distribution and deployment contract must the build-ready v1 spec define for stdio and Streamable HTTP: local installation, operator responsibilities, authentication, and whether a project-operated remote service is required?

## Comments

- 2026-11-06 — User confirmed hosting is entirely the responsibility of whoever wants to host it; the project will not operate a hosted service. npm/CLI distribution remains undecided ("Maybe").
- User suggested evaluating https://github.com/gydr-ai/safe-fetch and https://github.com/gydr-ai/mcp-oauth for safer self-hosting. Direct GitHub retrieval failed (web cache miss; shell DNS unavailable); no dependency adoption decision made.

## Answer

Confirmed with the user on 2026-11-06:

- The project operates no hosted service. Self-hosters own hosting, TLS, and authentication.
- V1 documents an external authentication gateway contract; built-in OAuth and selection of safe-fetch/mcp-oauth dependencies are deferred. The server retains the agreed Origin and Host checks.
- Use an npm-compatible CLI distribution, defaulting to stdio with HTTP explicitly selected. Development and use remain entirely local for now; npm publication is a final release step when the user publishes the repository, not work authorized now.
- Container packaging is deferred until needed.
