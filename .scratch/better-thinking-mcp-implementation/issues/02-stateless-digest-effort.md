# 02: Continue a Stateless Digest chain with effort guidance

**What to build:** A model can echo a Digest to continue work with bounded history and one advisory effort Nudge, without retained server history.

**Blocked by:** 01: Use work_through through the local CLI.

Status: resolved

Source: [Ultrathinking v1 specification](../../better-thinking-mcp/spec.md).

- [x] Define and document the bounded Digest layout, version validation and encoding limits, reconciling the approximate 120-character target with recent comparison data without retaining unbounded answers.
- [x] Count every accepted Thought and recover from missing, malformed or unsupported Digests by starting a fresh chain without historical Nudges on that call.
- [x] Provide an operator-configurable threshold with provisional default 10; document the configuration interface.
- [x] Emit the agreed soft-cap Nudge once at the threshold on a continuously advancing chain, suppress it on final, and accept subsequent Thoughts.
- [x] Verify continuity, reset behavior, threshold boundaries, final suppression and interleaved independent chains through MCP calls; document replay and dropped-Digest limitations.
- [x] Keep all per-call comparison data in the echoed Digest, consistent with the Stateless ADR.

## Answer

Implemented Digest v2 as a fixed 47-byte binary token (63 base64url characters maximum) containing a uint64 Thought count and fingerprints for the three latest content/answer pairs. Missing, malformed and unsupported Digests recover as fresh chains. The stdio CLI reads `ULTRATHINKING_SOFT_CAP_THRESHOLD` (default `10`); direct server users can pass `softCapThreshold` to `createServer`. The soft-cap Nudge is emitted at threshold on a continuous chain, suppressed for `final`, and never blocks later calls. `docs/digest-and-effort.md` records the layout, configuration and replay/drop limitations.

Verification: typecheck, build, lint, changed-file formatting, and all 18 Vitest tests pass. Protocol-level tests cover default and configured thresholds, reset cases, final suppression, continued calls, bounded token size, and interleaved chains.
