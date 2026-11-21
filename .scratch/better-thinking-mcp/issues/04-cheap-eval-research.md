# How can we run a meaningful 3-Condition eval for under $10?

Type: research
Status: resolved
Blocked by: —

## Question

Which benchmarks or subsets (math, logic, planning, coding questions) give signal with few tasks? Which local/cheap models support tool calling well enough? What harness can run a model in a tool-calling loop against an MCP server for each Condition (no MCP / Baseline / Ultrathinking)? How many tasks are needed to tell a real Regression from noise, and what does that cost?

## Answer

- Models: Haiku 5.5 and GPT-6 Luna ($0.10/$0.50 per M) each run thinking off/on. Real GPT Instant (`chat-latest`, $5/$30) would blow the budget (~$12 for 40 tasks) — proposed stand-in: GPT-6 Luna reasoning-off (user decision).
- Local: this Mac (M3 16 GB) fits `qwen3:8b` or `qwen3:4b` via Ollama (not installed).
- Tasks: 40/category, auto-graded — AIME 2025/26 + hard GSM8K-Platinum, BBEH mini, NATURAL PLAN, post-cutoff LiveCodeBench; pilot drops always-pass/always-fail tasks.
- Harness: small custom TS harness on AI SDK (`@ai-sdk/mcp` + `generateText`/`stopWhen`); fresh server process per task (Baseline keeps state).
- Stats: paired min detectable drop ≈ 2.8·√(disagreement/n) → ~10 pts at 160 tasks, ~7–8 with 2–3 repeats; per-category only ~15–20 pts. Recommend one-sided "no worse than ~8–10 pts" per model overall.
- Budget ≈ $7.80 (estimated, pending pilot). Gotchas: Claude 5.x rejects temperature (repeat runs needed); Luna tool calls need Responses API with reasoning on; Haiku thinking-off may skip tools if JSON output also requested.

Full findings: `research/cheap-eval.md`.

## Comments

- 2026-11-03: the evidence-freshness audit (`research/evidence-freshness-audit.md` §3.6, §5) revises the task set:
  - AIME and HMMT are mid-difficulty for reasoning-off slots but at ceiling for Reasoning slots.
  - Drop NATURAL PLAN trip planning (saturated or mislabeled).
  - Use GSM8K-Platinum only for the local slot.
  - The LiveBench release date in the note was stale (fixed).
  - Proposed: a "thinking on, lowest effort, no MCP" reference arm.
