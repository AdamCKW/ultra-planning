# Stateless `work_through` with an echoed Digest

This decision applies to `work_through`. [ADR 0002](./0002-in-memory-investigations.md) records the design for process-local Investigations.

`work_through` keeps no Thoughts or other data between calls. The Digest carries the bounded history used for stable-answer, repeated-Thought, oscillation, and soft-cap Nudges. The server returns a new Digest with each reply, and the model can supply it with the next call.

## Considered Options

- **Server memory:** rejected for `work_through`. The Digest provides the comparison data this tool needs and lets the same call work across server instances.
- **No cross-Thought checks:** rejected. Answer-agreement and duplicate checks are the main lever against over-calling and wasted tokens.

## Consequences

- The model may drop the Digest, send back an old one, or copy it wrongly. When the Digest is missing or can't be decoded, the checks switch off quietly for that chain rather than raising false "you're repeating" alarms, because false alarms are the main Regression risk.
- The Digest is unsigned. Tampering only harms the model's own Nudges, and signing would need a server secret.

See [Cross-Thought checks research](../../research/cross-thought-checks.md) for the evidence behind these comparisons.
