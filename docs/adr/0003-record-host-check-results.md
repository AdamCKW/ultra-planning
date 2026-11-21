# Record host Check results

The host runs each Check. Ultra Planning records the claim, Probe, outcome, and reported source. The first release reports that evidence to the caller. A Verification verdict requires an established source and evidence that supports the stated claim. Standard MCP hosts control cross-server access, so the source named in a tool argument is a report from the caller. [MCP architecture](https://modelcontextprotocol.io/specification/2026-07-28/architecture#design-principles)

Investigation Nudges compare structured Probe identity, relevant conditions, and meaningful outcome across the retained Probes recorded on the active Branch. A new Branch has its own Probe comparison history. If the comparison data is incomplete, skip the repeated-Probe Nudge. This lets the server explain which Probe repeated even when the surrounding text changes.
