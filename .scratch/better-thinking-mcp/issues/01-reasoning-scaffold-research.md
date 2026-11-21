# What actually improves reasoning in Non-reasoning models?

Type: research
Status: resolved
Blocked by: —

## Question

What does recent research (2023–2026) show actually improves reasoning in Non-reasoning and Instant models via prompting or tool scaffolds — e.g. plan-and-solve, least-to-most, step-back, self-critique/self-refine, self-consistency, Anthropic's "think" tool, structured scratchpads? Which of these work *through a tool call* (model writes a Thought, gets a response)? And which are known to *hurt* Reasoning models (over-thinking, redundant CoT)?

## Answer

- Helps Non-reasoning models: scaffolds that make the model write one specific thing first — Plan-and-Solve+ (+6.3 pts vs zero-shot CoT), least-to-most (long problems), step-back (+7–27 pts). Plain CoT helps mostly on math/logic/symbolic. Modern Instant models already reason somewhat, so expect smaller gains.
- Anthropic's "think" tool is the tool-call precedent (τ-bench airline 0.37→0.57, mostly from domain prompt + examples); Anthropic now prefers extended thinking for reasoning-capable Claude.
- Ungrounded self-critique hurts, worse for small models (GPT-3.5 CSQA 75.8→41.8). Critique grounded in a real tool helps (CRITIC +3–23).
- Self-consistency (+17.9 GSM8K) needs independent samples — impossible for a pure-logic server; usable only as an eval reference.
- Regression risks for Reasoning models: redundant CoT/few-shot, overthinking, over-verification. **Critical:** current Claude models may refuse tool inputs with a "reasoning/thinking/trace" field (`reasoning_extraction`) — frame Thoughts as plans/checks/results.
- Small models: don't cap Thought length (Chain of Draft −8–27 pts under 3B).

Full findings: `research/reasoning-scaffolds.md`.

## Comments

- 2026-11-03: the evidence-freshness audit (`research/evidence-freshness-audit.md`) revises this answer:
  - Self-critique harm comes from GPT-3.5 and Llama-2 data. On 2025–26 models it is about 0 to −6 pp, and verify-first wording prevents it.
  - The think-tool gain applies to one model. A forced think step is mixed to negative on five other models.
  - Plan-first scaffolds give about 0–4 pp on current small models. Step-back and least-to-most have no current-model evidence.
  - Haiku 5.5 is **not** on the `reasoning_extraction` list. Opus 5 and Fable refused a scratchpad tool whatever it was named.
  - New: a do-nothing scratchpad tool recovered most native-reasoning accuracy on reasoning-off 2026 frontier models (first call forced).
