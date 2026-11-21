# Eval plan: tasks, model slots, Conditions, Regression threshold, budget

Type: grilling
Status: resolved
Blocked by: 04

## Question

What is the eval plan: which task sets, which model slots (user fills names later), how each Condition runs, the Regression threshold, and how the < $10 budget is split?

## Comments

- 2026-11-03: inputs from the evidence-freshness audit (`research/evidence-freshness-audit.md` §4–5) to decide during grilling:
  - **Reference arm:** the same model, thinking on at the lowest effort, no MCP. Both vendors recommend low effort over thinking off. On GPT-5.6 Sol, native low effort ≈ forced scratchpad tool (78.8% vs 81.3%).
  - **Log the tool-call rate** and accuracy given a call. Every published gain forced the first call, and MCP hosts use `auto`.
  - **Refusal case:** Ultrathinking installed, unrelated prompt, on Opus 5.5 / Sonnet 5.5 / Fable 5.1. Count `reasoning_extraction` refusals as Regression. Confirm whether Haiku 5.5 is unaffected.
  - **Log `check` answer changes** (wrong→right vs right→wrong).
  - **Task set:**
    - Competition math is mid-difficulty for reasoning-off slots and at ceiling for Reasoning slots (Regression-only, or use Apex/ArXivMath).
    - Drop NATURAL PLAN trip planning.
    - Use GSM8K-Platinum only for the local slot.
    - Use the hard LiveCodeBench v6 problems.
    - Consider OptimalThinkingBench for the "easy tasks ≈ 1× tokens" check.
  - **Model slots:** Opus 5.5, Fable, GPT-6 Astra and GPT-6.1 Sol cannot turn reasoning off. GPT-6 Sol/Luna over Chat Completions must run at `none` to call tools, which is a real Non-reasoning audience.
  - **Expected effects:** plain scaffolds 0–4 pp on small instruct models. A tool channel may give tens of pp on hard math and code, if the model calls it.

## Answer

Decided 2026-11-03 (grilling). Figures are estimates until the pilot replaces them.

- **Model slots** (the user may swap names later):
  - Non-reasoning: Haiku 5.5 `thinking: disabled`; GPT-6 Luna `reasoning_effort: none`; qwen3:8b `think: false` (local, $0).
  - Reasoning: Haiku 5.5 at its lowest thinking-on effort; GPT-6 Luna `low`.
  - Same weights on and off, so the only variable is thinking.
- **Conditions:** no MCP, Baseline, Ultrathinking.
  - On the Reasoning slots, the no-MCP run doubles as the **Low effort** reference ("why not just turn thinking on low?").
  - The refusal check (Ultrathinking installed, unrelated prompts on Opus 5.5 / Sonnet 5.5 / Fable 5.1) is dropped by the user. The risk stays in the map's Reasoning-model opt-out fog.
- **Tasks:** 160 auto-graded items, 40 per category, chosen from ~300 candidates by a pilot (no MCP, K = 2) that keeps mixed-outcome items.
  - Math: AIME 2025/26 + HMMT Feb 2026. This is a Regression-only probe on Reasoning slots (they are at ceiling).
  - Logic: BBEH mini.
  - Planning: NATURAL PLAN calendar + meeting, labels re-checked; trip planning dropped.
  - Code: hard LiveCodeBench v6, graded by local execution.
  - The local slot gets the GSM8K-Platinum flagged slice in place of competition math.
- **Prompting:** one identical neutral prompt in every Condition, `tool_choice: auto`, no trigger phrase. If the pilot shows a Non-reasoning slot calls the tool on fewer than ~20% of items, add a hint variant ("a thinking tool is available"), reported separately.
- **"Better":** one-sided paired test, Ultrathinking > no MCP, pooled per Non-reasoning slot. Ultrathinking vs Baseline and vs Low effort are reported descriptively, with no pass or fail.
- **Regression rule** (fixed before the main run): one-sided paired non-inferiority, Ultrathinking vs no MCP, pooled over all tasks per model.
  - The margin is the pilot-measured minimum detectable effect, capped at 10 pp.
  - Per-category results get paired 95% CIs and are flagged only; they never claim a Regression. The glossary was updated to match.
- **Easy-task check:** 40 easy items on the two Non-reasoning API slots, K = 1, no MCP vs Ultrathinking.
  - Pass: the tool is mostly skipped, median token ratio ≤ 1.5×, and no accuracy drop.
  - Source: OptimalThinkingBench overthinking split if its licence allows, else easy GSM8K items.
  - A failure feeds back into Tool wording.
- **Repeats and budget** (≈ $7.85 of $10):

  | Item | Repeats | Cost |
  |---|---|---|
  | Pilot | — | ~$0.40 |
  | Non-reasoning API slots × 3 Conditions | K = 2 | ~$3.50 |
  | Reasoning slots × 3 Conditions | K = 1 | ~$3.85 |
  | Easy-task check | K = 1 | ~$0.10 |
  | Local slot | K = 2 | $0 |

  The ~$2.15 headroom covers the hint variant (~$1.70) if it is needed.
- **Harness** (agent's call): custom TypeScript on the AI SDK (`@ai-sdk/mcp`), a fresh stdio server per task, a step limit of 25, and a hard spend stop at $9.50. Per task it logs:
  - correctness;
  - tool-call rate and accuracy given a call;
  - answer changes after `check` (wrong→right / right→wrong);
  - Nudges fired (marker prefix);
  - Thought count (from the Digest);
  - tokens per step.
- **Known gaps:** Instant (`chat-latest`) is too expensive; the Claude `reasoning_extraction` refusal risk is untested.
