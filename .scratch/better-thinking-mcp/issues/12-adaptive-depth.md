# Adaptive depth: who controls effort and when should the server Nudge?

Type: grilling
Status: resolved
Blocked by: 05, 06, 10

## Question

Who decides how many Thoughts a task needs, should v1 expose a depth or estimated-total input, and what soft-cap policy should produce an advisory Nudge without cutting short useful work on hard tasks?

Scope includes the deferred `totalThoughts`-style estimate and the placeholder soft-cap value N = 10 from [Tool surface: which tools, what goes in, what comes back](05-tool-surface.md). Model-specific opt-out remains a separate question on the map.

## Comments

- 2026-11-06: The user accepted model-controlled depth, with no depth setting or estimated-total input in v1. The user also accepted a one-time advisory soft-cap Nudge: further Thoughts remain accepted without repeating that Nudge. Threshold policy remains open.

## Answer

Resolved with the user on 2026-11-06 across three grilling questions.

- **Depth belongs to the model.** V1 adds no depth setting or estimated-total input; the deferred `totalThoughts`-style field does not return. The model continues while useful work remains and chooses `final` when ready.
- **Provisional soft-cap default: 10 Thoughts.** Allow a server configuration override. Tune the threshold on hard math/code tasks before the scored eval; 10 is a starting configuration, not an evidence-backed optimum. Keep tuning within the existing eval budget and freeze the chosen threshold for scored runs.
- **One advisory Nudge per continuous Digest chain.** Each accepted call carrying a Thought increments the count. Emit the existing soft-cap Nudge when the count first reaches the configured threshold. Accept further Thoughts without repeating that Nudge. Suppress the soft-cap Nudge on `final`, since the model is already finishing.
- **Digest continuity bounds the guarantee.** A missing or invalid Digest restarts counting. The server cannot guarantee one Nudge across lost or replayed Digests while remaining Stateless; the one-time rule applies to a continuously echoed, advancing Digest chain.

This settles the deferred depth input and soft-cap policy from [Tool surface: which tools, what goes in, what comes back](05-tool-surface.md). Other Nudge policies and Reasoning-model opt-out are unchanged by this decision.
