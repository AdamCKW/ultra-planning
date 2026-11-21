# Should v1 include an MCP prompt as a user trigger?

Type: grilling
Status: resolved
Blocked by: —

## Question

Should v1 expose an MCP prompt (for example, `/think`) alongside the `work_through` tool, or is the existing chat-level request to use the tool sufficient? Decide whether the prompt adds enough value to include in the build-ready spec.

## Answer

Confirmed with the user on 2026-11-06: v1 uses ordinary chat requests to invoke `work_through`; it does not expose a separate MCP prompt such as `/think`. The existing chat trigger and agreed tool guidance are sufficient for v1. A discoverable shortcut or reusable task instructions can be reconsidered in a later effort if a concrete need emerges.
