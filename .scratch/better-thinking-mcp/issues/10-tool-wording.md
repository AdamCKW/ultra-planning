# Tool wording: name, description, guidance and Nudge text

Type: prototype
Status: resolved
Blocked by: 05

## Question

Given the tool surface in "Tool surface: which tools, what goes in, what comes back" (`issues/05-tool-surface.md`), what are the exact tool name, the description (≤1,024 chars, says when NOT to use the tool, avoids reasoning/thinking/trace framing), the per-`kind` guidance lines, and the Nudge texts (with their fixed marker prefix)?

## Comments

- 2026-11-03: wording constraints from the evidence-freshness audit (`research/evidence-freshness-audit.md` §3.2–3.4):
  - Avoid "scratchpad" as well as reasoning/thinking/trace. Anthropic names a scratchpad section as a `reasoning_extraction` trigger, and Opus 5 refused a scratchpad tool whatever it was named. Expect to test refusals, not just rename fields.
  - Keep the tool optional. No "before every action" or "always" language. A forced think step was mixed to negative on five models in agent loops. Haiku 5.5's docs warn that blanket rules over-trigger.
  - `check` guidance should carry the verify-first wording: "verify by re-solving independently; only change your answer if you find a concrete, specific error". It removed self-correction harm on GPT-4o-mini.
  - Never ask for a confidence rating in Nudges (it cost accuracy).
  - Don't cap Thought length. Longer deliberation helped reasoning-off models, but over-demanding wording reduced visible reasoning on GPT-6 Astra.
- 2026-11-03: from [Eval plan](06-eval-plan.md): the eval runs with a neutral prompt and `tool_choice: auto`, and an easy-task check expects the tool to be mostly skipped on simple questions (median ≤ 1.5× tokens). The description must make the model call the tool on hard problems without being told, and skip it on easy ones.

## Answer

Use the `work_through` tool name with the description, per-kind guidance, `[Nudge]` marker and Nudge wording in [Tool wording](../prototypes/tool-wording.md). The description opts the model into multi-step tasks, gives positive direct-answer guidance for simple tasks, and explains every `kind`. The soft-cap Nudge omits the placeholder value 10 so it can be tuned without rewriting tool wording. Nudges remain advisory.

The user delegated the wording choice, expressed no preference, and asked that the docs follow `writing-for-agents`; the selected copy follows that guidance by leading with actions and keeping each branch explicit.

## Comments

- 2026-11-06: The user delegated the wording choice and requested `writing-for-agents`; resolved with the linked copy.
