# Reasoning scaffolds for Non-reasoning models: what works, what works through a tool call, what hurts Reasoning models

Research for ticket `.scratch/better-thinking-mcp/issues/01-reasoning-scaffold-research.md`. Terms follow `GLOSSARY.md` (Reasoning model, Non-reasoning model, Instant model, Thought, Transcript, Stateless, Regression).

Compiled 2026-11-03. Numbers below come from the primary paper or official page. Where I read the paper's tables I cite the table. "pp" means percentage points (absolute).

Caveat that applies throughout: most prompting papers from 2022–2023 were run on older GPT-3-era models (text-davinci-003, code-davinci-002, PaLM). Modern Instant models already do some chain of thought by default (see Meincke et al. 2025 below), so the gains from 2023 papers are an **upper bound** on what you'd see today.

**Update (2026-11-03):** [`evidence-freshness-audit.md`](evidence-freshness-audit.md) re-checks these claims against 2025–26 models. Corrections are marked **Update** below. In short: tool-channel scaffolding is better supported than this note says (§4), the self-critique harm is smaller on current models (§2.6), forced think tools don't carry over to other models (§2.9), and Haiku 5.5 is not on the `reasoning_extraction` list (§3).

---

## 1. Summary table

| Technique | Effect on Non-reasoning models (primary evidence) | Works as a tool call? | Effect on Reasoning models |
|---|---|---|---|
| Zero-shot CoT ("think step by step") | Large on math/symbolic/logic (+12–14 pp avg), ~0 elsewhere (Sprague 2024). On modern Instant models: small average gain, but more errors on easy questions (Meincke 2025) | Yes in principle (the Thought is the CoT) | Marginal or negative: −3.3 pp to +3.1 pp on GPQA (Meincke 2025). OpenAI: "can sometimes reduce performance" |
| Plan-and-Solve (PS / PS+) | +2.5 / +6.3 pp avg over zero-shot CoT on 6 math sets (text-davinci-003) | Yes: "plan" Thought, then "execute" Thoughts | No direct data. Anthropic: prescriptive step plans are worse than "think thoroughly" for thinking models |
| Least-to-most decomposition | SCAN 99%+ vs 16% CoT; GSM8K 62.4 vs 60.9 (small); bigger on ≥5-step problems (45.2 vs 39.1) | Yes: decompose, then solve subproblems one per Thought | No direct data |
| Step-back (abstract first) | +7 to +27 pp on PaLM-2L (MMLU Phys/Chem, TimeQA, MuSiQue) | Yes: one "principle" Thought before solving | No direct data |
| Re-reading (RE2) | Small gains on most sets (exceptions on vanilla ChatGPT) | Partially: server can echo the problem back | No direct data |
| Intrinsic self-critique / self-refine | **Hurts reasoning tasks**: GPT-3.5 CSQA 75.8 → 41.8; Llama-2 GSM8K 62.0 → 36.5 (Huang 2023; old models). **Update:** on 2025–26 models the cost is −0.2 to −6.2 pp, and o3-mini and Opus 4.6 gain ([2604.22273](https://arxiv.org/abs/2604.22273)). Self-Refine: math +0 to +0.2 pp; helps open-ended generation (~+20 pp avg) | Yes, but don't. Only helps with an **external signal** | Over-verification wastes tokens (Anthropic, Opus 5 note) |
| Tool-grounded critique (CRITIC) | +3 to +23 pp; the same loop without the tool gives about half or less, sometimes negative | Yes. This is the useful kind of tool call | n/a |
| Self-consistency (sample N, vote) | GSM8K +17.9 pp (PaLM 540B / code-davinci-002). Beats multi-agent debate at equal samples | **No.** Needs N independent samples. A single-thread tool can't do this | Reasoning models already do this internally. Gains shrink |
| GLM-5.4 Loop Transformer | The 30B ablation improved selected benchmarks after continued training. See the [iterative-depth note](research-iterative-depth-and-test-time-compute.md) | No; it requires a model trained for recurrence | The results do not show that a prompted Thought loop gains the same way |
| Anthropic "think" tool | τ-bench airline pass^1 0.370 → 0.570 (+54% rel) with an optimized prompt; retail 0.783 → 0.812; SWE-bench +1.6% | **Yes, this is the canonical one.** **Update:** that is one model (Claude 3.7 Sonnet) plus an optimized prompt. Made mandatory on five other models it was mixed to negative ([2602.07796](https://arxiv.org/abs/2602.07796)) | Anthropic (Dec 2025): use extended thinking instead "in most cases" |
| ReAct (Thought ↔ Action interleave) | HotpotQA 27.4 EM alone (below CoT-SC's 33.4); 35.1 combined with CoT-SC; ALFWorld +34 pp, WebShop +10 pp | Yes: the Thought sits between real tool calls | Built in (interleaved thinking) |
| Chain of Draft (terse steps) | ~CoT accuracy at 7.6–20% of tokens on GPT-4o/Claude 3.5, **but** loses 8–27 pp vs CoT on <3B models and in zero-shot | Yes (cap on Thought length) | Useful idea for limiting overthinking |

---

## 2. Technique by technique

### 2.1 Chain of thought: where it helps at all

**Sprague et al., "To CoT or not to CoT?" (ICLR 2025)**. Meta-analysis of 100+ papers plus their own experiments on 14 models. [arXiv:2409.12183](https://arxiv.org/abs/2409.12183)
- Top three categories that benefit: symbolic reasoning +14.2, math +12.3, logical reasoning +6.9 (avg). For all other categories: 56.8 with CoT vs 56.1 without. The authors say this is "not a victory for CoT" (§3, Fig. 2).
- "As much as 95% of the total performance gain from CoT on MMLU is attributed to questions containing '=' in the question or generated output."
- CoT mostly helps the **execution** step (symbolic manipulation). Having the model write a plan and handing it to a **symbolic solver** beats CoT for both steps: "CoT appears to be a poor (but universal) approximation to such solvers."

**Meincke, Mollick, Mollick, Shapiro, "The Decreasing Value of Chain of Thought in Prompting" (Wharton Prompting Science Report 2, June 2025)**. GPQA Diamond, 198 questions × 25 trials per condition. [arXiv:2506.07142](https://arxiv.org/abs/2506.07142)
- Non-reasoning models (Sonnet 3.5, Gemini 2.0 Flash, GPT-4o-mini, GPT-4o, Gemini 1.5 Pro), CoT vs "answer directly": average gain RD = +0.044 (4o-mini, not significant) up to +0.135 (Gemini Flash 2.0).
- **But** on the strict "100% correct" metric (25/25), three of five models got significantly *worse* (Gemini Flash 2.0 −0.131, Gemini Pro 1.5 −0.172). CoT adds variance and "trigger[s] occasional errors in questions the model would otherwise get right."
- Against the default (unprompted) behaviour, gains were small or not significant (Sonnet 3.5 −0.019, 4o-mini +0.004), because modern models already do CoT unprompted.
- Reasoning models (o3-mini, o4-mini, Gemini 2.5 Flash): o3-mini +0.029, o4-mini +0.031, Gemini 2.5 Flash **−0.033** average and −0.131 on the 100% metric. Responses took 20–80% longer.
- Also found: "prompting a model to reply with only the answer … is likely to harm the performance of non-reasoning models."

**Liu et al., "Mind Your Step (by Step): Chain-of-Thought can Reduce Performance on Tasks where Thinking Makes Humans Worse" (2024/2025)**. [arXiv:2410.21333](https://arxiv.org/abs/2410.21333)
- Three of six tasks showed significant drops with CoT: implicit statistical learning, facial recognition, and learning data with exceptions.
- Implicit statistical learning (table §4.1): GPT-4o 87.5% → 64.4% (−23.1 pp); Claude 3 Opus −8.0; Gemini 1.5 Pro −6.05; Llama 3 8B/70B about −2. o1-preview (built-in reasoning) scored 36.3 pp below GPT-4o zero-shot.
- Lesson: forcing explicit verbal reasoning hurts pattern-matching and intuition-type tasks for both model kinds.

### 2.2 Plan-and-Solve

**Update:** on a current small instruct model (Qwen3-4B-Instruct-2507, 5 math sets), Standard scored 52.8, CoT 54.2, Plan-and-Solve 53.6 and plan↔execute alternation 56.8 ([arXiv:2604.00130](https://arxiv.org/abs/2604.00130) Table 1). Expect about 0–4 pp today, not +6 pp. No frontier-model data exists.

**Wang et al., ACL 2023**. [arXiv:2305.04091](https://arxiv.org/abs/2305.04091)
- PS trigger: *"Let's first understand the problem and devise a plan to solve the problem. Then, let's carry out the plan and solve the problem step by step."*
- PS+ adds: *"extract relevant variables and their corresponding numerals … calculate intermediate variables (pay attention to correct numerical calculation and commonsense) …"*
- Table 2 (text-davinci-003, six math sets, avg accuracy): Zero-shot CoT 70.4, PS 72.9, **PS+ 76.7**, 8-shot Manual-CoT 77.6. So zero-shot PS+ comes close to few-shot CoT. It targets the main error types in zero-shot CoT: missing steps and calculation errors.

### 2.3 Least-to-most

**Update:** old-model evidence only (code-davinci-002). No 2025–26 replication found.

**Zhou et al., ICLR 2023**. [arXiv:2205.10625](https://arxiv.org/abs/2205.10625)
- SCAN compositional generalization: ≥99% vs 16% for CoT (code-davinci-002, 14 exemplars).
- GSM8K (Table 11): CoT 60.87, L2M 62.39. Small overall, but for ≥5-step problems L2M 45.23 vs CoT 39.07 (Table 12). DROP non-football: 74.77 → 82.45.
- Takeaway: decomposition pays off mostly when the problem is long or compositional. It needs few-shot exemplars of the decomposition.

### 2.4 Step-back prompting

**Update:** old-model evidence only (PaLM-2L, GPT-4, Llama2-70B). No 2025–26 replication found, so the `plan` kind's step-back guidance is unvalidated today.

**Zheng et al., ICLR 2024 (Google DeepMind)**. [arXiv:2310.06117](https://arxiv.org/abs/2310.06117)
- The model first states the high-level concept or principle, then reasons from it. PaLM-2L: MMLU Physics +7%, Chemistry +11%, TimeQA +27%, MuSiQue +7%. Also tested on GPT-4 and Llama2-70B.
- Fits knowledge-heavy STEM and multi-hop QA, the "soft" domains where plain CoT gives little (Sprague).

### 2.5 Re-reading (RE2)

**Xu et al., EMNLP 2024**. [arXiv:2309.06275](https://arxiv.org/abs/2309.06275)
- Adds "Read the question again: {question}". The gains are small; I didn't extract per-benchmark numbers. The authors report it helps "with the exception of a few scenarios on vanilla ChatGPT," and that it stacks with CoT and self-consistency.
- Cheap for a server: a tool response can echo the original problem or constraints back into recent context.

### 2.6 Self-critique / self-refine without external feedback (mostly a trap)

**Update (2026 evidence):** the large losses below are GPT-3.5 and Llama-2 results. On current models, 4 rounds of ungrounded refinement on GSM8K changed accuracy by: GPT-4o-mini −6.2, GPT-5 −1.8, Sonnet 4 −1.2, GPT-4.1 −0.2, Opus 4.6 +0.6, o3-mini +3.4 pp. Almost all of the harm comes from changing answers that were already correct. A verify-first prompt turned GPT-4o-mini's −6.2 into +0.2: "Before making any changes, first verify whether your previous answer is correct by re-solving independently. Only change your answer if you find a concrete, specific error." ([arXiv:2604.22273](https://arxiv.org/abs/2604.22273) Tables II, V). Self-correction does help on verifiable constraint tasks ([arXiv:2606.23196](https://arxiv.org/abs/2606.23196)). The rule "only grounded checks" still stands; the expected harm is smaller.

**Huang et al., "Large Language Models Cannot Self-Correct Reasoning Yet" (ICLR 2024, Google DeepMind)**. [arXiv:2310.01798](https://arxiv.org/abs/2310.01798)
- Table 3, intrinsic self-correction (no oracle):
  - GPT-3.5: GSM8K 75.9 → 74.7; **CommonSenseQA 75.8 → 41.8**; HotpotQA 26.0 → 25.0
  - GPT-4: GSM8K 95.5 → 89.0; HotpotQA 49.0 → 43.0
- Table 4: GPT-4-Turbo GSM8K 91.5 → 90.0; **Llama-2 GSM8K 62.0 → 36.5, CSQA 64.0 → 36.5.** Weaker models are hurt most.
- Earlier reported gains came from **oracle** stopping (correcting only answers already known to be wrong).
- Table 7: at equal sample counts, self-consistency beats multi-agent debate (9 responses: SC 88.2 vs debate 83.0 on GSM8K).

**Madaan et al., Self-Refine (NeurIPS 2023)**. [arXiv:2303.17651](https://arxiv.org/abs/2303.17651)
- About +20 pp average over 7 tasks, mostly open-ended (dialogue, acronyms, constrained generation; e.g. constrained generation +30 pp on GPT-4).
- **Math reasoning: +0 / +0.2 / +0.2 pp** (GPT-3.5 / ChatGPT / GPT-4). ChatGPT's feedback said "everything looks good" in 94% of instances. Gains reach 5%+ only when an external source flags the wrong answer.
- Vicuna-13B "struggles significantly with the refinement process": it repeats its output or hallucinates.

**Gou et al., CRITIC (ICLR 2024)**. Critique grounded in tools (search, code interpreter). [arXiv:2305.11738](https://arxiv.org/abs/2305.11738)
- ChatGPT, free-form QA (Table 1): AmbigNQ EM 36.0 → 62.0 with CRITIC vs 55.2 w/o tool. HotpotQA EM 40.3 with CRITIC vs **33.1 w/o tool**, which is barely above CoT's 32.7 and below ReAct's 39.1.
- Math program synthesis (text-davinci-003): w/o tool −1.8 / −3.3 pp on two of three sets. With the interpreter: +2.1 / −3.3 / +23.0.
- Authors: "highlights the crucial importance of external feedback."

### 2.7 Self-consistency

**Wang et al., ICLR 2023**. [arXiv:2203.11171](https://arxiv.org/abs/2203.11171)
- GSM8K +17.9 pp, SVAMP +11.0, AQuA +12.2 over greedy CoT (PaLM 540B, code-davinci-002). Gains are smaller on smaller models (+3–6 pp on UL2-20B).
- It needs N independent samples and a majority vote. **It can't be done inside a single Transcript.** A model asked to "consider several answers" in one thread isn't sampling independently. A Stateless server with no LLM can't sample either. Out of scope for Ultrathinking, except as an eval-harness Condition.

**Snell et al., "Scaling LLM Test-Time Compute Optimally…" (2024)**. [arXiv:2408.03314](https://arxiv.org/abs/2408.03314)
- The best strategy depends on difficulty. On easier problems, sequential revision can use compute more effectively than independent parallel sampling. On harder problems, parallel sampling or verifier-guided search can work better. In this study, compute-optimal allocation was over 4× more efficient than best-of-N.
- The revision results used PaLM 2-S* fine-tuned for revision. The authors say that prompting off-the-shelf models was not effective. This study does not support the claim that an ordinary prompted Thought loop gains like its fine-tuned reviser. See the [iterative-depth note](research-iterative-depth-and-test-time-compute.md) §2.5.

### 2.8 Interleaving Thoughts with real actions

**Yao et al., ReAct (ICLR 2023)**. [arXiv:2210.03629](https://arxiv.org/abs/2210.03629)
- PaLM-540B: HotpotQA EM: Standard 28.7, CoT 29.4, CoT-SC 33.4, ReAct 27.4, **ReAct→CoT-SC 35.1**. Fever: ReAct 60.9 vs CoT 56.3. ALFWorld +34 pp, WebShop +10 pp absolute over imitation/RL baselines.
- A Thought helps most when it sits between real tool results (deciding what to do with new information). On pure knowledge QA it's no better than CoT.

### 2.9 Anthropic's "think" tool (the direct precedent)

**Anthropic Engineering, "The 'think' tool" (2025-03-20; updated 2025-12-15)**. [anthropic.com/engineering/claude-think-tool](https://www.anthropic.com/engineering/claude-think-tool)
- Schema: `think(thought: string)`. The description says it "will not obtain new information or change the database, but just append the thought to the log." The tool does nothing. All the value comes from the model writing the Thought.
- Model: Claude 3.7 Sonnet, with extended thinking as a separate Condition. Footnote: Claude 3.5 Sonnet (New) also gained.
- τ-bench **airline**, pass^1. The prose says 0.370 → 0.570 (+54% relative). The table shows: baseline 0.332, extended thinking 0.412, think alone 0.404, **think + optimized prompt 0.584**. The two figures aren't reconciled in the post. pass^5: 0.100 → 0.340.
- τ-bench **retail**: baseline 0.783, extended thinking 0.770, think (no prompt) 0.812.
- SWE-bench: +1.6% average (n=30 vs 144, p<.001). Part of a 0.623 SOTA setup.
- Most of the airline gain came from the **domain-specific system prompt with worked examples**: list the applicable rules, check required info is collected, verify policy compliance, check tool results. The tool alone was about the same as extended thinking.
- Use it for: analyzing tool output, policy-heavy domains, sequential decisions where mistakes are costly. **Don't use it** for non-sequential or single tool calls or simple instruction following. It adds prompt and output tokens.
- **Dec 2025 update**: "extended thinking has improved … we recommend using that feature instead of a dedicated think tool in most cases."
- **Update (2026 replication):** a think tool made mandatory before every agent step on GPT-4o, GPT-4.1, GPT-5, DeepSeek-V3.1 and gpt-oss-120b "does not consistently improve" τ-bench or ToolSandbox, and often hurts. For example, GPT-4.1 retail pass^2 fell from 63.5 to 52.5 ([arXiv:2602.07796](https://arxiv.org/abs/2602.07796) Table 1). Treat the τ-bench gain as specific to that model and prompt. Never push models to use the tool on every step.

### 2.10 Structured / terse scratchpads

**Xu et al., Chain of Draft (Zoom, 2025)**. [arXiv:2502.18600](https://arxiv.org/abs/2502.18600). Instruction: "think step by step … limit each reasoning step to five words at most," plus few-shot drafts.
- GSM8K (Table 1): GPT-4o CoT 95.4% / 205 tok vs CoD 91.1% / 44 tok. Claude 3.5 Sonnet 95.8% / 190 tok vs 91.4% / 40 tok.
- **Fails for small models** (Table 6, GSM8K): Qwen2.5-1.5B CoT 32.5 vs CoD 24.2; Qwen2.5-3B 59.1 vs 43.1; Llama3.2-3B 70.7 vs 52.5. Also weak in zero-shot (no exemplars).
- Lesson: small and Instant models need room to write out steps. A length cap is a tool for Reasoning models, not for Non-reasoning ones.

**Rainone, Bakker, Memisevic, "Replacing thinking with tool usage enables reasoning in small language models" (2025)**. [arXiv:2507.05065](https://arxiv.org/abs/2507.05065)
- Reasoning written as a multi-turn trace against a *stateful* tool, so the model sees tool state after each turn. Code-repair task, models ≤3B, needs SFT+RLVR. Training, not prompting, so no direct transfer. But it supports the idea that feedback the tool returns after each Thought is a better training and inference signal than free-form thought.

---

## 3. What hurts Reasoning models (Regression risks)

1. **Redundant explicit CoT.** OpenAI: "Avoid chain-of-thought prompts … prompting them to 'think step by step' or 'explain your reasoning' is unnecessary" and "can sometimes reduce performance." Keep prompts simple. Start zero-shot. ([OpenAI reasoning best practices](https://developers.openai.com/api/docs/guides/reasoning-best-practices)). Meincke 2025: Gemini 2.5 Flash −3.3 pp average and −13.1 pp on the 25/25 metric with an added CoT prompt.
2. **Few-shot and prescriptive procedures.** DeepSeek-R1 v1 paper, §Limitations: "Few-shot prompting consistently degrades its performance … directly describe the problem and specify the output format using a zero-shot setting" ([arXiv:2501.12948v1](https://arxiv.org/abs/2501.12948v1)). Anthropic: "Prefer general instructions over prescriptive steps … Claude's reasoning frequently exceeds what a human would prescribe" ([Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)).
3. **Overthinking.** Chen et al. (Tencent, 2024): o1-like models used 1,953% more tokens than conventional models on "2+3". In >92% of cases the first solution round was already correct, and later rounds add little ([arXiv:2412.21187](https://arxiv.org/abs/2412.21187)). Self-training to trim redundant solutions cut MATH500 tokens 48.6% (QwQ-32B) with accuracy kept.
4. **Inverse scaling in test-time compute.** Gema et al. (Anthropic Fellows et al., TMLR 2025): longer reasoning *lowers* accuracy on counting with distractors, regression with spurious features, and deduction with constraint tracking. Claude gets more distracted, and o-series models overfit to problem framing ([arXiv:2507.14417](https://arxiv.org/abs/2507.14417)). Forcing more Thoughts risks exactly this.
5. **Over-verification.** Anthropic, Claude Opus 5: verification instructions carried over from older prompts "can cause over-verification, adding tokens and latency. … remove these instructions" ([Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)).
6. **Over-triggering tools.** Anthropic (Opus 4.6+): "Instructions such as 'If in doubt, use [tool]' cause overtriggering." Prefer "Use [tool] when it would enhance your understanding of the problem" (same page).
7. **Refusals for "reasoning extraction" (new, important for Ultrathinking).** On Claude Fable 5/5.1, Opus 5/5.5 and Sonnet 5.5, a classifier may decline (**Update:** Haiku 5.5 was listed here in error. Its per-model page lists only `cyber`, `frontier_llm`, `bio` and `general_harms`; see [audit](evidence-freshness-audit.md) row 14) (`stop_reason: "refusal"`, category `reasoning_extraction`) prompts that ask the model to put its reasoning in the output. Named triggers include "**a `reasoning`, `thinking`, or `trace` field in JSON output or in a tool input**," a scratchpad section, or a running log of reasoning, "in a system prompt, a skill, or a tool description." These refusals are **billed**. Allowed: "a short explanation, the evidence behind a result, or a summary of the actions it took" ([Refusals and fallback: Keep reasoning in thinking blocks](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback#keep-reasoning-in-thinking-blocks)). The same doc says on these models "a prompt that asks the model to write out its reasoning, for example in `<thinking>` tags, may be declined." A `thought` parameter described as "your reasoning" is a direct Regression risk on current Claude Reasoning models. **Update:** renaming may not be enough. Opus 5 refused a scratchpad tool "across the tested descriptions and parameter names", and Fable 5/5.1 also failed, while Opus 4.8 and Sonnet 5 complied ([arXiv:2609.26637](https://arxiv.org/abs/2609.26637) §D.3.1). "Scratchpad" is itself a named trigger.
8. **Thinking in the wrong place in agent stacks.** Żywot et al. (2026), Qwen3 1.7B–32B multi-agent: native thinking at the orchestrator gave +18.2 GAIA and +36.7 AIME. Thinking in all sub-agents gave "limited or even negative benefits." Indiscriminate tool retrieval cut GPQA by 5.0 ([arXiv:2601.11327](https://arxiv.org/abs/2601.11327)).

---

## 4. Which techniques survive being moved into a tool call

A Thought tool doesn't add computation. The model writes tokens it could have written in its reply. What a tool call *can* add:

> **Update (2026 evidence):** this section understates the effect. On 2026 frontier models with reasoning off, a do-nothing scratchpad tool recovered most of the models' native-reasoning accuracy, and far more than asking for the same reasoning in plain text. GPT-5.6 Sol at `none` on 80 hard math problems: no tool 25.0%, plain-text step-by-step 36.3%, tool 81.3–91.3%. Sonnet 5 with thinking off: 42.5% → 81.3% ([arXiv:2609.26637](https://arxiv.org/abs/2609.26637) Tables 1, 5). Caveats: the first tool call was forced, n = 80, and Sol at native *low* effort reached 78.8% with fewer tokens. The tool channel itself seems to draw out more deliberation *(inference: likely trained tool-call behaviour)*.

- **A forced pause at the right moment** (after tool results, before an irreversible action). This is the think tool's mechanism, and it worked best in sequential, policy-heavy agent loops.
- **A structured slot** that asks for a specific kind of Thought: plan, sub-problem, principle, check against constraints. PS+, least-to-most and step-back all reduce to "make the model write X before Y", which a tool schema or tool response can ask for.
- **A deterministic response from the server.** A Stateless server can echo the problem or constraints (RE2), return the next prompt in a fixed procedure (plan → execute → check), or **do real symbolic work** (arithmetic, unit checks, simple constraint checks). Per Sprague and CRITIC, external execution or verification is where the reliable gains are. "Critique yourself" with nothing new from outside is where losses are.

What can't move into a tool:
- Self-consistency and best-of-N (needs independent samples; the server has no LLM).
- Intrinsic critique that *changes answers* without new information. Evidence says it is net harmful, worst for small models.

---

## 5. Gaps in the evidence

- No primary study found of the `sequential_thinking` MCP server (the Baseline Condition; schema: `thought`, `nextThoughtNeeded`, `thoughtNumber`, `totalThoughts`, revision/branch fields; the server **keeps thought history per connection**, so it is not Stateless — [README](https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking)). MCP-Bench ([arXiv:2508.20453](https://arxiv.org/abs/2508.20453)) includes it among its servers but doesn't isolate its effect. Ultrathinking's eval will be the first real measurement.
- No study found of a think-style tool on *small open* models (≤8B) or on GPT Instant specifically. Self-Refine's Vicuna-13B and Huang's Llama-2 results suggest small models struggle with free-form critique loops. Chain of Draft's results suggest they need verbose steps.
- Most technique papers predate models that do CoT by default. Expect smaller gains today (Meincke 2025).

---

## Implications for Ultrathinking

1. **Default to "no harm" for Reasoning models.** Make the tool easy to skip. Tool descriptions should say *when* it helps (multi-step tool use, policy and constraint checking, math and logic with several steps) and when not (single-step, simple lookups), using Anthropic's wording style ("use when it would help") rather than "always" or "if in doubt." Never require a minimum number of Thoughts. A forced `totalThoughts`-style loop invites the overthinking and inverse-scaling failures in §3.
2. **Don't call the parameter "reasoning" and don't ask for verbatim reasoning.** Current Claude Reasoning models may refuse (billed) when a tool input field is framed as reasoning, thinking or a trace. Frame Thoughts as short, task-facing artifacts: "plan," "sub-question," "the rules that apply," "the check you ran and its result." This needs its own eval case: run Ultrathinking on Opus 5.x / Sonnet 5.5 / Haiku 5.5 and count `reasoning_extraction` refusals as Regression. **Update:** Haiku 5.5 is not documented for this category, so keep it in as a check. Also test the case where the tool is only installed and the prompt is unrelated, on Opus 5.5 / Sonnet 5.5 / Fable 5.1, and avoid the word "scratchpad".
3. **Offer structure, not volume.** The scaffolds with the best evidence are all "write X before Y": plan then execute (PS+, +6.3 pp over CoT), decompose then solve (least-to-most, best on ≥5-step problems), principle then answer (step-back, +7–27 pp), and rules/constraints check before acting (think tool + prompt, the bulk of the τ-bench gain). These map to distinct Thought kinds or tool modes. Prefer a small, fixed menu over free-form branching.
4. **Use the Stateless server's response for deterministic help, not judgment.** Good server responses: echo the problem and any stated constraints back (RE2-style), suggest the next step in the chosen procedure, flag inconsistencies the model's own arguments make checkable (e.g. a "plan" Thought with N steps but N+1 executed), and, highest value per Sprague and CRITIC, **evaluate arithmetic or simple expressions** the model passes in. Tool-verified correction gave +3 to +23 pp. The same loop without the tool gave little or less. (2023 models. The direction still holds, but no current-model numbers exist.)
5. **Don't build "critique your answer and revise" as a default step.** Intrinsic self-correction lowered GPT-3.5 CSQA by 34 pp and Llama-2 GSM8K by 25.5 pp. If there's a check step, ground it in something concrete (re-list the constraints, recompute with the server's evaluator) and tell the model to keep its answer unless the check finds a specific error.
6. **Don't cap Thought length for Non-reasoning models.** Chain of Draft lost 8–27 pp on ≤3B models. Small and Instant models need verbose intermediate steps. Brevity guidance belongs only where the model is already a Reasoning model, which the server can't detect, so leave length unconstrained and rely on point 1 so Reasoning models skip the tool.
7. **Self-consistency is out of scope for the server** (no LLM, no independent samples). It's still worth adding as an eval reference point, because it's the strongest test-time method for Non-reasoning models on math (+17.9 pp GSM8K on PaLM-era models. On GPT-4o-mini at matched compute it scored 93.4 vs 86.6 for iterative refinement, per [2604.22273](https://arxiv.org/abs/2604.22273)).
8. **Set eval expectations by task category.** Expect gains mainly on math, symbolic, logic, multi-step and policy-constrained agent tasks. Expect ~0 on knowledge or commonsense QA, and possible *losses* on intuition-type tasks (implicit pattern learning: GPT-4o −23 pp with forced CoT). Include at least one such category in the eval specifically to detect Regression. Score on strict consistency metrics too (e.g. pass^k or k/k correct), not just the average: CoT raised average accuracy while lowering 25/25 consistency for 3 of 5 Instant models.
9. **Treat Anthropic's own Dec 2025 retreat from the think tool as the warning.** For models with good native thinking, a think tool is redundant. Ultrathinking's value is concentrated on Non-reasoning and Instant models, and its design should be judged on whether it stays neutral elsewhere.
