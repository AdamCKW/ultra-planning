# Tool surface: which tools, what goes in, what comes back

Type: grilling
Status: resolved
Blocked by: 01, 02, 03

## Question

Which tool(s) does Ultrathinking expose, what does the model send in each call, and what does each call return — given a Stateless server and the findings in 01–03?

## Answer

**One tool, four inputs, text-only reply, Stateless checks via an echoed Digest.**

- **Tool count:** one tool with a `kind` field (name left to the Tool wording prototype).
- **Inputs:**
  - `kind` (required): `plan` | `step` | `check` | `final`. `plan` is the first Thought (plan / decompose; step-back lives in its guidance). `final` = done; the reply tells the model to answer the user.
  - `content` (required): the Thought, framed as a plan, check or result. No field is named reasoning / thinking / trace (Claude `reasoning_extraction` refusals).
  - `answer` (optional): the model's current answer; drives the answer-unchanged nudge.
  - `digest` (optional): echoed from the previous reply; absent on the first call.
- **Removed from the original:** revision/branch fields (unused). `thoughtNumber` → replaced by the server's count from the Digest. `nextThoughtNeeded` → replaced by `kind: final`. `totalThoughts` → not in v1, **deferred** to Adaptive depth modes (returns if the model picks depth).
- **`check` is grounded only:** substitute back, recompute another way, try an edge case. The server never asks the model to "look for mistakes" (ungrounded critique hurts).
- **Reply:** text only, **no `outputSchema` / `structuredContent`** — hosts disagree on which channel the model sees (Claude Code, Codex, VS Code: structured only; Cursor: text only; ChatGPT: both). Contents: one guidance line for the `kind`; Nudges with a fixed marker prefix (so the eval harness can count them); `digest: …` as the last line.
- **Nudges:** answer unchanged across recent Thoughts → consider `final`; duplicate/oscillating Thoughts; soft cap reached. Nudges advise, never reject.
- **Soft cap:** after N Thoughts, nudge to write `final`; never reject. Placeholder N = 10; tuned by the eval and Adaptive depth modes, against hard math/code (longer deliberation helps reasoning-off models), not easy tasks.
- **Digest:** unsigned, versioned base64url, ≲120 chars: Thought count, last 3 `answer`s, short hashes of last 3 `content`s. Unsigned because tampering only harms the model's own nudges and signing needs a secret key. Missing/undecodable → checks switch off quietly for that chain; server mints a fresh Digest.
- **Errors:** reject only empty `content` or unknown `kind`. Coerce string-typed numbers/booleans.
- **Annotations:** `readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: false`.
- **Server memory:** not needed — Stateless + Digest covers every worthwhile check; "Is server memory worth it?" closed by this ticket.

Evidence: `research/reasoning-scaffolds.md`, `research/original-sequential-thinking.md`, `research/mcp-spec-and-hosts.md`, `research/cross-thought-checks.md`, `research/structured-content-hosts.md` (new, from this session).
ADR: `docs/adr/0001-stateless-server-with-echoed-digest.md`.

## Comments

- 2026-11-03: re-checked against `research/evidence-freshness-audit.md`. Shape, Digest and ADR 0001 unchanged; grounded `check` and an optional tool are better supported. Two amendments (agreed with the user):
  - **Skipped-plan Nudge removed from v1.** Plan-first gives ~0–4 pp on current small models and step-back has no current-model evidence. `plan` stays as a kind, with no step-back claim in its guidance; plan vs no-plan is an eval question.
  - **Soft-cap N** must be tuned on hard math/code; a cap that is too low cuts off deliberation that helps reasoning-off models.
