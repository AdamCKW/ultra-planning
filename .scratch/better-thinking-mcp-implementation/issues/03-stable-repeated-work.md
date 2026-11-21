# 03: Nudge stable or repeated work

**What to build:** Models receive advisory stable-answer, duplicate and oscillation Nudges based on supplied history, while useful work remains accepted.

**Blocked by:** 02: Continue a Stateless Digest chain with effort guidance.

Status: resolved

Source: [Ultrathinking v1 specification](../../better-thinking-mcp/spec.md).

- [x] Define explicit stable-answer, duplicate and oscillation predicates using bounded recent comparison data; document normalization, missing-answer behavior and fingerprint collision limitations.
- [x] Use the exact approved Nudge strings and marker; avoid confidence requests, ungrounded critique and skipped-plan Nudges.
- [x] Fire only where the available Digest and current inputs satisfy the documented predicate; invalid history does not produce historical advice.
- [x] Verify positive examples and near-miss negative examples for each predicate through MCP calls, including differing answers, missing answers and independent chains.
- [x] Nudges never reject calls or force final; preserve the soft-cap policy and Stateless behavior.

## Answer

Implemented the three advisory Nudges over the echoed Digest. Stable-answer checks compare the current answer with the two most recent supplied answers among the last three prior Thoughts. Duplicate checks compare current normalized content with the previous three content fingerprints. Oscillation checks detect `A → B → A` with distinct normalized answer fingerprints. Normalization is Unicode NFC plus trimming and collapsing JavaScript whitespace; case and punctuation remain significant. Missing current answers disable answer checks, and absent or invalid Digests start fresh without historical advice.

Digest version 3 preserves the 47-byte token size while recording fingerprints of normalized text. Version 2 is rejected quietly because its fingerprints used different input semantics. The docs describe 40-bit collision limits and normalization limits.

Verification: typecheck, build, lint, formatting, and all 26 Vitest tests pass. MCP tests cover positive and near-miss cases, malformed/missing/v2 Digests, independent chains, and the three-Thought duplicate window.
