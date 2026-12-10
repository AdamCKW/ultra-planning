# A meaningful 3-Condition eval for under $10

Research for ticket `.scratch/better-thinking-mcp/issues/04-cheap-eval-research.md`.
Vocabulary follows `GLOSSARY.md` (Condition, Baseline, Regression, Non-reasoning model, Instant model, Reasoning model, Thought, Transcript, Stateless).
Researched 2026-11-03. Numbers are quoted from the linked primary source unless marked *(derived)* (my arithmetic on sourced numbers) or *(assumption)* (a planning guess to replace with pilot measurements).

## TL;DR

- **Prices decide the model list.** Claude Haiku 5.5 and GPT-6 Luna both cost **$0.10 / $0.50 per MTok** (input/output), and each can run with thinking off or on. That gives you a Non-reasoning model and a Reasoning model from the same weights, about 50x cheaper than **GPT Instant via `chat-latest` ($5 / $30)**. At those prices GPT Instant cannot fit the full design under $10.
- **Local:** this machine (Apple M3, 16 GB, Ollama not installed) fits `qwen3:8b` (5.2 GB) or `qwen3:4b` (2.5 GB). Both are tagged tools + thinking on Ollama. The 27B/20B options (qwen3.8 18 GB, gpt-oss:20b 14 GB) are too big or too tight.
- **Benchmarks:** for a *paired* Condition comparison, saturation (ceiling or floor) matters more than contamination. Only tasks a model sometimes gets right and sometimes wrong produce signal. Use small, mid-difficulty slices: BBEH mini (460 items), AIME 2025/2026 (30 each), GSM8K-Platinum (1,209, label-cleaned), NATURAL PLAN, and recent LiveCodeBench problems. Then **calibrate in a pilot** and drop items that every Condition always passes or always fails.
  - **Update (2026-11-03, [`evidence-freshness-audit.md`](evidence-freshness-audit.md) §3.6):**
    - AIME 2025/2026 and HMMT are at ceiling for Reasoning models (top scores 100%) but mid-difficulty with reasoning off (25–72.5%). Use them for Non-reasoning slots, and use Apex/ArXivMath, or a Regression-only probe, for Reasoning slots.
    - GSM8K-Platinum is useful only for the local slot.
    - NATURAL PLAN is saturated on Gemini-3-flash and has label problems: drop trip planning.
    - Add a "thinking on, lowest effort, no MCP" reference arm (§5).
- **Harness:** build a **small custom TypeScript harness on the AI SDK** (`@ai-sdk/mcp` `createMCPClient` plus `generateText` with `stopWhen`). The main alternative is Inspect AI, which has first-class MCP support (`mcp_server_stdio`), but it is Python and its `react()` agent adds its own tool and prompt to every Condition. promptfoo's MCP support does not list Ollama and does not document a tool loop. **Spawn a fresh MCP server process per task**, because the Baseline keeps thought history per connection.
- **Statistics:** with paired 0/1 scores, the minimum detectable effect (MDE) is about 2.8·√(p_d / n), where p_d is the discordant-pair rate. With n = 160 tasks and p_d = 0.2, that is about **10 pp** (two-sided, α = 0.05, power 80%). Resampling K = 2 to 3 times per task cuts it to about **7–8 pp**. A per-category Regression check with 40 tasks per category can only see effects of about **15–20 pp**. Miller (2024) says ~1,000 questions are needed to detect 3 pp, which is out of reach.
- **Budget:** 160 tasks × 3 Conditions × K = 2 on two Non-reasoning models, plus the same with K = 1 on two Reasoning models, plus a local model and a pilot, comes to about **$7.80** *(derived)* before prompt-caching savings.

---

## 1. Models and prices (current as of 2026-11-03)

### 1.1 API models

| Model (API id) | Input / Output per MTok | Thinking control | Fit for this eval | Source |
|---|---|---|---|---|
| Claude Haiku 5.5 (`claude-haiku-5-5`) | **$0.10 / $0.50** (prompts ≤ 100k tokens); batch $0.05 / $0.25; cache hit $0.01 | Adaptive thinking on by default. `thinking: {type: "disabled"}` is accepted at effort `high` or below. | Non-reasoning (thinking disabled) **and** Reasoning (adaptive default) | [pricing](https://platform.claude.com/docs/en/about-claude/pricing), [models](https://platform.claude.com/docs/en/about-claude/models/overview), [thinking](https://platform.claude.com/docs/en/build-with-claude/thinking) |
| Claude Haiku 4.5 (`claude-haiku-4-5-20251001`) | $1 / $5 | Thinking **off** when the field is omitted; extended thinking via `budget_tokens` | Older Non-reasoning model, 10x Haiku 5.5's price | same |
| GPT-6 Luna (`gpt-6-luna`) | **$0.10 / $0.50**; Batch/Flex 50% off; cached $0.01 | `reasoning_effort` none … max, default `medium`. Chat Completions supports function calling **only with `none`**; the Responses API supports it at any effort. | Non-reasoning (`none`) **and** Reasoning (`medium`) | [model page](https://developers.openai.com/api/docs/models/gpt-6-luna) |
| GPT-6.1 Terra (`gpt-6.1-terra`) | $1 / $5 | none … max, default `medium`; tool calling requires the Responses API | Optional stronger Reasoning model | [model page](https://developers.openai.com/api/docs/models/gpt-6.1-terra) |
| GPT Instant (`chat-latest`) | **$5 / $30**; cached $0.5; no Batch/Flex price listed | Model page does not mention reasoning; supports function calling | The "real" Instant model, but expensive, and the alias is updated regularly, so runs are not reproducible | [model page](https://developers.openai.com/api/docs/models/chat-latest.md), [pricing](https://developers.openai.com/api/docs/pricing) |
| gpt-5-nano / gpt-5-mini | $0.05 / $0.40; $0.25 / $2.00 | — | Legacy, cheap fallbacks | [pricing](https://developers.openai.com/api/docs/pricing) |

Notes that affect the eval design:

- **No temperature control on Claude 5.x.** "On … Claude Haiku 5.5, non-default `temperature`, `top_p`, or `top_k` values return a 400 error on every request." From API version `2026-10-21`, any sampling parameter returns a 400 error on every model ([thinking docs](https://platform.claude.com/docs/en/build-with-claude/thinking)). You cannot make runs deterministic, so repeated runs are required. Miller (2024) also advises *against* lowering temperature to cut variance (§4).
- **Haiku 5.5 with thinking off and tools:** "With thinking off, the model can skip a tool call it needs when you also request JSON output" ([thinking docs](https://platform.claude.com/docs/en/build-with-claude/thinking)). Don't request JSON output in the Ultrathinking Conditions.
- **Tool overhead per request** (Anthropic's hidden tool-use system prompt): Haiku 5.5 adds 286 tokens (`auto`) / 406 tokens (`any`); Haiku 4.5 adds 496 / 588 ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)). The MCP tool schema and description come on top. The Baseline's long description is re-sent on every turn.

### 1.2 Local models (Ollama)

| Model | Size on disk | Ollama capabilities | BFCL V4 (overall / multi-turn) | Fit on M3 16 GB |
|---|---|---|---|---|
| `qwen3:4b` | 2.5 GB, 256K ctx | tools, thinking | Qwen3-4B-Instruct-2507 (FC): 35.68% / 22.12% | Yes, fast |
| `qwen3:8b` (= `latest`) | 5.2 GB, 40K ctx | tools, thinking | Qwen3-8B (FC): **42.57% / 41.75%** | Yes. **Recommended** |
| `qwen3:14b` | 9.3 GB | tools, thinking | Qwen3-14B (FC): 41.03% / 34.75% | Tight |
| `qwen3.8:27b` | 18 GB, 256K ctx | vision, tools, thinking (on by default, can be turned off per request) | not listed | No |
| `gpt-oss:20b` | 14 GB, 128K ctx | tools, thinking (levels low/medium/high) | not checked | No (too tight); not cleanly Non-reasoning |
| *(reference)* Claude Haiku 4.5 | API | — | 68.70% / 53.62% | — |

Sources: [ollama qwen3](https://ollama.com/library/qwen3), [ollama qwen3.8](https://ollama.com/library/qwen3.8), [ollama gpt-oss](https://ollama.com/library/gpt-oss), [Ollama tools-tag search](https://ollama.com/search?c=tools), [BFCL data_overall.csv](https://gorilla.cs.berkeley.edu/data_overall.csv) (leaderboard page last updated 2026-04-12; its newest rows are late-2025 models, so 2026 local models are missing). xLAM-2-8b scores higher on multi-turn (70.0%), but it is fine-tuned for function calling and licensed cc-by-nc-4.0, so it is a poor stand-in for a general chat model *(inference)*.

Ollama specifics ([tool calling](https://docs.ollama.com/capabilities/tool-calling), [thinking](https://docs.ollama.com/capabilities/thinking), [OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility)):
- Native `/api/chat` takes a `tools` array. Tool results go back as `role: "tool"` messages.
- `/v1/chat/completions` supports `tools` but **not `tool_choice`**, so you cannot force a tool call. That is fine because all Conditions use `auto`.
- Thinking off: native `think: false` ("if the model permits it"), or `reasoning_effort: "none"` on the OpenAI-compatible endpoint. Check `/api/show` → `thinking.values` to confirm a model can turn thinking off.
- Local cost is $0, but expect slow wall-clock time. At an *assumed* ~15–25 tok/s for an 8B Q4 model on M3, a ~17k-token-prefill / ~2k-output MCP run takes roughly 1–3 minutes, so 960 runs take an overnight job or longer. Measure this in the pilot. `qwen3:4b` is the fallback.

---

## 2. Benchmarks and subsets

Key point for this eval: Conditions are compared **within a model, on the same items**. A contaminated item hurts the absolute score but is roughly the same in all three Conditions. A **saturated** item (always right or always wrong) contributes zero discordant pairs, so it adds cost but no signal *(inference, from the paired-variance formula in §4)*. So pick mid-difficulty items for each model tier, and prefer post-cutoff items where possible. Cutoffs: Claude Haiku 5.5 reliable knowledge Jun 2026 ([models](https://platform.claude.com/docs/en/about-claude/models/overview)); GPT-6 Luna May 18, 2026 ([model page](https://developers.openai.com/api/docs/models/gpt-6-luna)).

| Category | Candidate | Size | Why / caveats | Source |
|---|---|---|---|---|
| Math | **AIME 2025 + AIME 2026** (MathArena HF) | 30 problems each; integer answers; CC BY-NC-SA 4.0 | Exact-match grading, no judge. AIME 2026 came out before both cutoffs, so it may be contaminated. Hard for Non-reasoning models (floor risk). **Update:** not a floor. With reasoning off, frontier models score 25–72.5% on HMMT Feb 2026 + Apex ([2609.26637](https://arxiv.org/abs/2609.26637)). It is at ceiling for Reasoning models: AIME 2026 top 100%, Qwen3-4B-Thinking 82.5% ([MathArena](https://matharena.ai/)). MathArena runs 4 samples per problem. | [HF aime_2026](https://huggingface.co/datasets/MathArena/aime_2026), [MathArena](https://matharena.ai/) |
| Math (easier tier) | **GSM8K-Platinum** | 1,209 questions (110 ambiguous removed, 10 relabeled from GSM8K's 1,319) | Label noise removed, so a wrong answer really is wrong. Saturated for strong models. Its 219 "flagged" items (where some model erred) are a natural hard slice for small or local models. | [HF gsm8k-platinum](https://huggingface.co/datasets/madrylab/gsm8k-platinum) |
| Math (post-cutoff) | MathArena **ArXivMath** monthly sets | monthly tabs through 09/2026 | Newer than both cutoffs, but research-level, so likely a floor for Non-reasoning models | [MathArena](https://matharena.ai/) |
| Logic | **BBEH mini** | 460 examples (full 4,520) | Built to be hard. Mini micro-avg: Gemini 2.0 Flash 27.0, GPT-4o 23.5, Gemma 3 27B 17.4, Llama 3.1 8B 11.5, random 8.4; o3-mini (high) 56.7. Small models sit near random, so pick sub-tasks the pilot shows are mid-difficulty. Apache-2.0 / CC-BY. | [bbeh repo](https://github.com/google-deepmind/bbeh), [leaderboard](https://github.com/google-deepmind/bbeh/blob/main/leaderboard.md) |
| Logic / mixed | **LiveBench** | 18 tasks in 6 categories (reasoning, math, coding, data analysis, …) | Contamination-limited and refreshed. The README names 2025-04-25 as the latest *public* release, but the [changelog](https://github.com/LiveBench/LiveBench/blob/main/changelog.md) lists releases 2025-11-25, 2025-12-23 and 2026-01-08. Check which questions are public before use. It works with OpenAI-compatible endpoints. | [LiveBench repo](https://github.com/LiveBench/LiveBench) |
| Planning | **NATURAL PLAN** (trip, meeting, calendar planning) | — | Rule-checkable answers. Trip planning: GPT-4 31.1%, Gemini 1.5 Pro 34.8%, so it is mid-difficulty for weaker models. **Update:** Gemini-3-flash scores 93.0 / 84.4 / 98.4 (calendar / meeting / trip), and GPT-5.4 gets 5.3 on trip because of label problems: calendar items "admit multiple valid solutions" and travel days are counted inconsistently ([2512.09629](https://arxiv.org/abs/2512.09629)). Drop trip planning, or re-grade it with a constraint checker | [arXiv:2406.04520](https://arxiv.org/abs/2406.04520) |
| Coding | **LiveCodeBench**, filtered to problems released after the model's cutoff | release-dated problems | Designed for date-window filtering against contamination. Needs a local code-execution grader. HumanEval/MBPP are saturated and contaminated. | [LiveCodeBench](https://livecodebench.github.io/), [repo](https://github.com/LiveCodeBench/LiveCodeBench) |

Ready-made loaders: inspect_evals ships `aime2024/2025/2026`, `gsm8k`, `math`, `bbh`, `bbeh`, `musr`, `gpqa`, `mmlu_pro`, `humaneval`, `mbpp`, `livebench`, `livecodebench_pro`, among others ([inspect_evals catalog](https://ukgovernmentbeis.github.io/inspect_evals/)). Even if you build a TS harness, they show how each dataset is graded.

Avoid LLM-as-judge grading. Every pick above can be graded by exact match or by rule or code execution, which keeps judge cost at $0 and adds no judge noise.

---

## 3. Harness: running a model in a tool loop against an MCP server for each Condition

| Option | MCP support | Providers | Tool loop | Fit |
|---|---|---|---|---|
| **AI SDK (TypeScript)** | `createMCPClient` from `@ai-sdk/mcp`; stdio via `StdioClientTransport` (`@modelcontextprotocol/sdk/client/stdio.js`) or `StdioMCPTransport` (`@ai-sdk/mcp/mcp-stdio`); `mcpClient.tools()` feeds `generateText` | Anthropic, OpenAI, and any OpenAI-compatible endpoint (Ollama `/v1`) | `generateText({ tools, stopWhen: isStepCount(N) })`; `steps[]` holds each step's tool calls and results; `onStepEnd` receives per-step `usage`. `toolChoice: 'auto'` is the default. | **Recommended.** Same stack as the repo (TS + official MCP SDK). About 200 lines of code you fully control. |
| **Inspect AI (Python)** | `mcp_server_stdio(name, command, args)`, `mcp_server_http`, `mcp_tools(server, tools=[…])`; `react(tools=[server])` | OpenAI, Anthropic, Ollama, vLLM, OpenRouter, `openai-api/…`; `--reasoning-effort`; tool emulation for models without native tools | `react()` agent | Strong alternative: built-in datasets (above) and stderr metrics. Downsides: Python, and `react()` brings its own prompt and submit tool, which you must keep identical across Conditions, including no-MCP. |
| promptfoo | `config.mcp.server(s)` with `command`/`args` or `url` | Gemini, OpenAI Chat Completions (+ compatible), Anthropic; **Ollama not listed** | Gemini: MCP "adds the server's tool definitions … but does not invoke those tools automatically"; not documented for others | Weak fit |
| OpenAI Agents SDK (JS) | `MCPServerStdio`, `MCPServerStreamableHttp` | OpenAI, plus others via an AI SDK adapter | `maxTurns` | Adds an extra layer over the AI SDK for no gain |

Sources: [AI SDK MCP](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools), [AI SDK tool calling](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling), [Inspect MCP](https://inspect.aisi.org.uk/tools-mcp.html), [Inspect providers](https://inspect.aisi.org.uk/providers.html), [promptfoo MCP](https://www.promptfoo.dev/docs/integrations/mcp/), [Agents SDK JS MCP](https://openai.github.io/openai-agents-js/guides/mcp/).

Harness design for each Condition (custom TS):
- **no MCP:** the same system prompt and user prompt, `tools: {}`.
- **Baseline:** `npx -y @modelcontextprotocol/server-sequential-thinking` over stdio. Its one tool is `sequential_thinking` (`thought`, `nextThoughtNeeded`, `thoughtNumber`, `totalThoughts`, optional revision/branch fields). It **keeps thought history for the client's connection**, and it needs Node 24+. Set `DISABLE_THOUGHT_LOGGING=true` ([source](https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking)). **Open a new client and process for every task** so history never leaks across tasks. Ultrathinking is Stateless, so this matters only for the Baseline, but treat both Conditions the same way.
- **Ultrathinking:** `node dist/index.js` over stdio, also one process per task.
- **User trigger:** decide once whether the prompt says "use sequential thinking" (today's real usage, per `map.md`) and use the same wording in both MCP Conditions. Record the **tool-call rate**, because a model that never calls the tool is effectively running the no-MCP Condition.
- **Log per run:** model, Condition, task id, repeat index, correct (0/1), number of Thoughts, input/output/cached tokens, wall time, stop reason (answer / step cap / error). Cap steps (e.g. `isStepCount(25)`) so a looping model cannot burn budget.
- Use the providers' Batch APIs only for the no-MCP Condition (single-turn, 50% off). Multi-turn MCP loops are a poor fit for batch.

---

## 4. How many tasks to separate a Regression from noise

Primary source: Evan Miller, *Adding Error Bars to Evals* (Anthropic, 2024), [arXiv:2411.00640](https://arxiv.org/html/2411.00640v1):
- SE for 0/1 scores: √(p(1−p)/n). Report SE and n.
- **Paired differences:** SE = √(Var(s_A − s_B)/n), which equals √(SE_A² + SE_B² − 2·SE_A·SE_B·Corr). Pairing helps whenever both arms find the same items hard. In the paper's example at correlation 0.5, variance drops by a third.
- **Resampling K times per question** shrinks within-question variance. The uniform-difficulty example gives a variance factor of (1 + 2/K)/3: **K = 2 → −1/3, K = 4 → −1/2**, with a floor of −2/3. Average the K answers per question. Don't treat K·n answers as independent.
- **Power:** n = (z_{α/2} + z_β)² · (ω² + σ_A²/K_A + σ_B²/K_B) / δ². Worked example: detecting **3 pp needs about 969 questions** (the paper's ~1,000 guideline). With n = 198 and correlation 0.5, raising K from 1 to 10 cuts the MDE from **13.2% to 7.5%**.
- Don't lower temperature to cut variance "unless the purpose is to study the model at the new temperature." This also lines up with Claude 5.x rejecting `temperature`.

Simple form for this eval *(derived)*: for paired 0/1 outcomes (McNemar setting), Var(d) ≈ p_d, the share of items where the Conditions disagree. So MDE ≈ (z_{α/2} + z_β)·√(p_d/n) × √((1 + 2/K)/3). Multipliers: 2.80 two-sided (α = .05, 80% power), 2.49 one-sided (a "no worse than" test fits Regression).

| n paired tasks | p_d = 0.1 | p_d = 0.2 | p_d = 0.3 |
|---|---|---|---|
| 40 (one category) | 14.0 pp | 19.8 pp | 24.2 pp |
| 100 | 8.9 | 12.5 | 15.3 |
| **160** | **7.0** | **9.9** | **12.1** |
| 300 | 5.1 | 7.2 | 8.9 |
| 500 | 4.0 | 5.6 | 6.9 |

Two-sided MDE at K = 1. Multiply by **0.82 for K = 2**, **0.75 for K = 3**, and **0.68 for K = 5** *(derived from Miller's uniform example; real gains depend on how stochastic each item is)*.

What this means:
- The Glossary defines a Regression as a drop "for any model on any task category." With 5 models × 4 categories there are **20 comparisons**, each at ~40 tasks, so only drops of about **15–20 pp** are detectable per cell. Adding a Bonferroni-style correction raises that further. Stating "no Regression" at a finer grain is not affordable.
- Workable rule: (1) the **primary test** is one-sided paired non-inferiority **per model, pooled over all 160 tasks**, with a margin of about 8–10 pp; (2) **per-category** results are reported with paired 95% CIs and flagged, not used to claim a Regression, when the point estimate drops by more than the margin. Fix this rule *before* the run.
- p_d is unknown until you measure it. Use the pilot to estimate it, then re-run the table.
- Supporting evidence on expected effect sizes: Anthropic's "think" tool raised τ-bench airline pass^1 from 0.370 to 0.570 (with an optimized prompt) but gained only about 1.6% on SWE-bench (n = 30 vs 144, Welch p < .001). The post says it does not help for "non-sequential tool calls" or "simple instruction following" ([Anthropic engineering](https://www.anthropic.com/engineering/claude-think-tool)). Expect large effects on multi-step items and near zero on easy ones, which is another reason to drop saturated items.

---

## 5. Implications for Ultrathinking

1. **Model list (5):** Claude Haiku 5.5 with `thinking: disabled` (Non-reasoning), GPT-6 Luna with `reasoning_effort: none` (Non-reasoning, the OpenAI stand-in for "Instant"), `qwen3:8b` with `think: false` (local Non-reasoning), Claude Haiku 5.5 with adaptive thinking (Reasoning), and GPT-6 Luna with effort `medium` (Reasoning). The same weights with thinking on and off isolates the thinking effect cleanly. **GPT Instant (`chat-latest`) does not fit the budget.** At $5/$30, 40 tasks × 3 Conditions × K = 1 costs about $12 *(derived)*. If the user insists on the real Instant model, the best you can afford is a ≤ 5-task smoke check.
   - **Update:**
     - Add a reference arm: the same model, thinking on at the lowest effort, no MCP. Anthropic and OpenAI both recommend this over thinking off. On GPT-5.6 Sol, native low effort (78.8%) was about equal to a forced scratchpad tool (81.3%) ([2609.26637](https://arxiv.org/abs/2609.26637)).
     - Log the tool-call rate, because every strong published result forced the first call.
     - Add an installed-but-unused refusal case on Opus 5.5 / Sonnet 5.5 / Fable 5.1 ([audit](evidence-freshness-audit.md) §4).
2. **Task set: 160 items, 40 per category** (math: AIME 2025/26 + GSM8K-Platinum flagged; logic: BBEH mini; planning: NATURAL PLAN; coding: post-cutoff LiveCodeBench), all graded without a judge. **Update:** use calendar and meeting only from NATURAL PLAN. Use GSM8K-Platinum only for the local slot. For Reasoning slots, competition math only probes Regression (it's at ceiling). Use the hard LiveCodeBench v6 problems. OptimalThinkingBench is a candidate for the "easy tasks stay near 1× tokens" constraint (license not checked). Draw about 300 candidates, run a **pilot** (no MCP, K = 2, cheap models), and keep items with mixed outcomes.
3. **Harness:** a custom TS script on the AI SDK, using `createMCPClient` with a fresh stdio process per task, `stopWhen: isStepCount(25)`, and per-step usage logging. Keep the system prompt and user prompt identical across Conditions, and record the tool-call rate.
4. **Stats:** paired per item, K repeats averaged per item, one-sided non-inferiority per model pooled (margin about 8–10 pp), and per-category CIs as descriptive only. Decide these rules before the run.
5. **Prompt caching** (cache hits at 10% of input price on Haiku 5.5 and Luna) should cut MCP-Condition input cost a lot, because each turn re-sends a growing prefix. The budget below ignores caching, so it is conservative.

### Rough budget

Token *assumptions* per run (replace them with pilot data): Non-reasoning no-MCP 400 in / 600 out. Non-reasoning MCP (~7 turns, ~1.5k-token tool schema + system, growing Transcript) 16.8k in / 1.9k out. Reasoning no-MCP 400 in / 4k out. Reasoning MCP 25k in / 5k out.

| Item | Price in/out per MTok | $/run no-MCP | $/run MCP | Design | Runs | Cost *(derived)* |
|---|---|---|---|---|---|---|
| Pilot (calibration, token measurement) | $0.10 / $0.50 | — | — | ~300 items no-MCP + 20 items × 2 MCP, Haiku 5.5 + Luna | ~700 | ~$0.40 |
| Haiku 5.5, thinking disabled | $0.10 / $0.50 | $0.0003 | $0.0026 | 160 × 3 Conditions × K = 2 | 960 | **$1.79** |
| GPT-6 Luna, effort none | $0.10 / $0.50 | $0.0003 | $0.0026 | 160 × 3 × K = 2 | 960 | **$1.79** |
| qwen3:8b local, think false | $0 | $0 | $0 | 160 × 3 × K = 2–3 | 960–1,440 | **$0** (overnight compute) |
| Haiku 5.5, adaptive (Reasoning) | $0.10 / $0.50 | $0.0020 | $0.0050 | 160 × 3 × K = 1 | 480 | **$1.92** |
| GPT-6 Luna, effort medium (Reasoning) | $0.10 / $0.50 | $0.0020 | $0.0050 | 160 × 3 × K = 1 | 480 | **$1.92** |
| **Total** | | | | | ~4,500 | **≈ $7.80** (≈ $2.20 headroom) |
| *Not affordable:* GPT Instant (`chat-latest`) | $5 / $30 | $0.020 | $0.141 | 40 × 3 × K = 1 | 120 | $12.08 |
| *Alternative:* Haiku 4.5 instead of Luna-none | $1 / $5 | $0.0034 | $0.0263 | 160 × 3 × K = 1 | 480 | $8.96 (breaks budget) |

Use the headroom to raise K to 3 on the two Non-reasoning API models (+$1.80, MDE from about 8 pp to about 7 pp at p_d = 0.2), or keep it as a buffer for retries and token-estimate error. Set a hard spend cap in the harness by summing `usage` per step.

### Open questions for the user
- Is GPT-6 Luna at `reasoning_effort: none` an acceptable stand-in for "GPT Instant", or is the actual `chat-latest` model a requirement? If it is required, the budget or task count has to change.
- Is it acceptable to claim "no Regression" at the per-model pooled level, with per-category results as descriptive only? A per-category Regression claim is not affordable at 15–20 pp resolution.
- Install Ollama locally. Its model choice (`qwen3:8b` vs `qwen3:4b`) depends on measured tok/s.
