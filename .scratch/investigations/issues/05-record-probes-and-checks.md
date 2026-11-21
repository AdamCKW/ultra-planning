# 05: Record Probes and reported Checks

**What to build:** A caller can record the outcome of a test or inspection and retrieve the result with enough context to judge what it supports.

**Blocked by:** [01: Open and advance an Investigation over stdio](01-open-and-advance-investigation.md).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] Record a Probe and its Observation on a Branch. Preserve the relevant conditions, outcome, and structured comparison data when available.
- [ ] Record a host-run Check with the specific claim, Probe, outcome, and reported source. Return the result as reported evidence when the caller reads the Branch.
- [ ] Exercise recording and retrieval through MCP. Confirm that a caller-supplied Check result stays attributed to the caller and carries no Verification verdict.
