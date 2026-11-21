# Map: Better thinking MCP implementation

## Destination

Implement the approved v1 specification at [spec.md](../better-thinking-mcp/spec.md) and resolve the implementation tickets in this directory.

## Decisions so far

- [01: Use work_through through the local CLI](issues/01-use-work-through-local-cli.md): MCP SDK v2 tool contract and stdio CLI implemented; the built CLI negotiated the 2026-07-28 protocol.
- [02: Continue a Stateless Digest chain with effort guidance](issues/02-stateless-digest-effort.md): compact versioned Digest, three recent fingerprints, configurable threshold, and one advisory soft-cap Nudge implemented.
- [03: Nudge stable or repeated work](issues/03-stable-repeated-work.md): stable answers, duplicate Thoughts, and A→B→A oscillation use normalized fingerprints from a bounded v3 Digest; missing or invalid history quietly resets comparisons.
- [04: Connect through protected Streamable HTTP](issues/04-protected-streamable-http.md): opt-in HTTP shares tool behavior and soft-cap settings, checks Origin and Host separately, and documents an external TLS/authentication gateway boundary.

- [05: Run a reproducible evaluation task across Conditions](issues/05-evaluation-task-conditions.md): fixture harness supports the three Conditions, sequential MCP sessions, per-step telemetry, reproducibility manifests, and a persistent $9.50 hard reservation ledger.
- [06: Prepare the evaluation corpus and freeze scoring rules](issues/06-evaluation-corpus-rules.md): provenance-checked external corpus ingestion, task selection, isolated Python code grading, paired scoring, frozen repeats/margins, and fixture-verified reports are implemented. Real candidate artifacts and rights confirmations are still needed.
- [07: Pilot, tune and report the budgeted evaluation](issues/07-pilot-scored-evaluation.md): execution remains pending rights-cleared task artifacts, authenticated provider preflight, and confirmation for paid API requests under the $9.50 cap.
