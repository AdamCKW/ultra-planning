# Cross-Thought checks: do they help, and can a Stateless server do them?

Research for ticket `.scratch/better-thinking-mcp/issues/07-cross-thought-checks-research.md`.
Vocabulary follows `GLOSSARY.md` (Thought, Transcript, Stateless, Non-reasoning model, Instant model, Baseline, Regression).
Researched 2026-11-03. Every number below is quoted from the linked primary source unless marked *(derived)* or *(inference)*.

## TL;DR

- Most research on loop/over-thinking detection and early stopping studies **Reasoning models**, and the techniques that work best read **logits, confidence or hidden states**. An MCP server never sees those. It only sees the tool-call arguments the model writes.
- What is left and still works is **deterministic**: exact or near-duplicate detection (n-gram/hash), streak counters (OpenHands-style), and answer-agreement stopping (ESC / Adaptive-Consistency). These are simple, and the published effect is mostly **cost savings at equal accuracy**, not higher accuracy.
- For **Non-reasoning models**, the strongest finding is a warning. Intrinsic "check your previous step" prompting with no external signal **lowers** accuracy (Huang et al., ICLR 2024). **Update:** on 2025–26 models the loss is small (−0.2 to −6.2 pp, and some models gain), and verify-first wording prevents most of it ([arXiv:2604.22273](https://arxiv.org/abs/2604.22273); see [`evidence-freshness-audit.md`](evidence-freshness-audit.md) §3.4). Checks only help when they add information the model lacks, such as a computed fact, a detected duplicate or a vote.
- None of these checks needs server memory if the model **re-sends the material to check** (the recent Thought texts, or a server-minted digest). The risk is not tampering, since a model has no motive to cheat its own nudges. The risk is **sloppy echoing**: LLMs copy high-entropy strings unreliably and can misreport their own reasoning. Design so that a bad echo **fails safe** (no nudge) and never causes a false alarm.

---

## 1. What the research says

### 1.1 Loop / repetition

| Source | Finding | Effect size |
|---|---|---|
| Xu et al., *Learning to Break the Loop*, NeurIPS 2022 — [arXiv:2206.02369](https://arxiv.org/abs/2206.02369) | Sentence-level repetition **self-reinforces**: "the more times a sentence is repeated in the context, the higher the probability of continuing to generate that sentence." | Mechanism only. Their fix (DITTO) is a training method. |
| Pipis et al., *Wait, Wait, Wait… Why Do Reasoning Models Loop?*, ICML 2026 spotlight — [arXiv:2512.12895](https://arxiv.org/abs/2512.12895) | Defines looping **deterministically**: "We mark a response as looping if it contains some n-gram appearing at least k times" (n=30, k=20). "The base instruction-tuned models loop very little, while their reasoning counterparts loop a lot." | Greedy decoding on AIME: R1-Distill-Qwen 1.5B **76%**, 7B 49%, 32B 37%; OpenThinker3-1.5B 30%; QwQ-32B 4%. Llama-3.1-8B-Instruct and Qwen2.5-1.5B-Instruct loop "some". Higher temperature mostly removes looping. |
| DeepSeek-R1 model card (usage recommendations) — [HF commit](https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-32B/commit/10d6a0388c80991c8fd8b54223146e7cbe33dfa5) | Vendor advice: temperature 0.5–0.7 (0.6 recommended) "to prevent endless repetitions or incoherent outputs." | n/a (sampling setting the server cannot control) |
| OpenHands agent SDK `StuckDetector` — [source](https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-sdk/openhands/sdk/conversation/stuck_detector.py), [thresholds](https://github.com/OpenHands/software-agent-sdk/blob/main/openhands-sdk/openhands/sdk/conversation/types.py) | A production, **purely deterministic** loop detector. It flags (1) the same action+observation 4× (`action_observation=4`), (2) the same action+error streak (`action_error=3`, with a nudge message when it first hits the threshold), (3) agent monologue of 3 consecutive messages with no user turn (`monologue=3`), (4) an A,B,A,B alternation over 6 (`alternating_pattern=6`). It scans the last 20 events and compares content while ignoring IDs. | No published benchmark effect. It is an engineering safeguard. |

**Takeaway for Ultrathinking:** Non-reasoning and Instant models in their normal mode loop rarely (Pipis). Loops mostly show up in small or distilled reasoning models under greedy decoding. A loop check is a cheap safety net, not a source of score gains. Its value is avoiding a run of wasted Thoughts that ends in a timeout or the token limit.

### 1.2 Over-thinking (and under-thinking)

| Source | Finding | Effect size |
|---|---|---|
| Chen et al., *Do NOT Think That Much for 2+3=?* — [arXiv:2412.21187](https://arxiv.org/abs/2412.21187) | o1-like models keep producing redundant extra "solutions" after the first correct one. "In more than 92% of cases, the initial round of solutions produces the correct answer." Defines **outcome efficiency** (tokens up to the first correct answer ÷ total) and **process efficiency** (share of tokens that bring a *new* strategy). The paper used GPT-4o to cluster strategies, so the clustering is not deterministic. | QwQ-32B MATH500: 93.0% acc, 2,408 tokens → after SimPO training 92.8%, 1,331 tokens (≈ −45% tokens *(derived from Table 4)*). GSM8K 94.8→96.0. AIME24 46.7→43.3. The fix is **training**, not monitoring. |
| Wang et al., *Thoughts Are All Over the Place* (under-thinking) — [arXiv:2501.18585](https://arxiv.org/abs/2501.18585) | Frequent thought-switching correlates with wrong answers. Their fix, TIP, is a **decoding-time logit penalty** on switch tokens. | The abstract gives no numbers. It needs logit access, so it cannot be done over MCP. |
| Gema et al., *Inverse Scaling in Test-Time Compute*, TMLR 2025 — [arXiv:2507.14417](https://arxiv.org/abs/2507.14417) | Tasks were built where longer reasoning **lowers** accuracy (distractors, spurious features). | Five failure modes. Shows that "more Thoughts" is not always better. |
| Ghosal et al., *Does Thinking More Always Help?*, NeurIPS 2025 — [arXiv:2506.04210](https://arxiv.org/abs/2506.04210) | Accuracy rises with more thinking and then falls. **Parallel** independent paths plus majority vote beat one long extended chain. | "up to 20% higher accuracy compared to extended thinking." |
| Wu et al., *When More is Less* — [arXiv:2502.07266](https://arxiv.org/abs/2502.07266) | Accuracy follows an **inverted U** in chain-of-thought length. The best length "increases with task difficulty" and is **shorter for more capable models**. | Theory plus experiments. No single headline number. |

**Takeaway:** Over-thinking is real but measured almost entirely on Reasoning models. The published fixes are training, decoding or logit-based. For a server, the usable signal is narrow: **"you already stated an answer, and later Thoughts keep restating it or re-deriving it the same way"**. That signal is deterministic if Thoughts carry an explicit answer field (see §2).

### 1.3 Early stopping / adaptive compute

| Source | Mechanism | Deterministic? | Effect size |
|---|---|---|---|
| Li et al., *Early-Stopping Self-Consistency (ESC)*, ICLR 2024 — [arXiv:2401.10480](https://arxiv.org/abs/2401.10480) | Sample in windows and stop when every answer in a window of *w* is identical (w=8 for MATH, 5 otherwise). Tested on **GPT-4, GPT-3.5-Turbo, LLaMA-2-7B**, all Non-reasoning. | **Yes**. Only needs extracted final answers. | Samples cut: MATH −33.8%, GSM8K −80.1%, StrategyQA −76.8%, CSQA −78.5%, Coin Flip −84.2%, Last Letters −67.4%, "while attaining comparable performances." |
| Aggarwal et al., *Adaptive-Consistency*, EMNLP 2023 — [arXiv:2305.11860](https://arxiv.org/abs/2305.11860) | A lightweight stopping rule on the agreement so far. | **Yes** (statistics over answers). | "reduces sample budget by up to 7.9 times with an average accuracy drop of less than 0.1%." |
| Wang et al., *Self-Consistency*, ICLR 2023 — [arXiv:2203.11171](https://arxiv.org/abs/2203.11171) | Majority vote over sampled reasoning paths. This is the accuracy source that ESC and AC make cheaper. | **Yes** (the vote is deterministic). | GSM8K **+17.9%**, SVAMP +11.0%, AQuA +12.2%, StrategyQA +6.4%, ARC-c +3.9% over CoT (PaLM/GPT-3 era, Non-reasoning). |
| Yang et al., *DEER: Dynamic Early Exit in Reasoning Models* — [arXiv:2504.15895](https://arxiv.org/abs/2504.15895) | At reasoning transition points, try an answer and exit if the model's **confidence** in it is high. | **No**. Needs token probabilities. | CoT length −19.1% to −80.1%, accuracy +0.3% to +5.0%, across 11 reasoning LLMs. |
| Muennighoff et al., *s1: budget forcing* — [arXiv:2501.19393](https://arxiv.org/abs/2501.19393) | Cap thinking by forcing the end-of-thinking delimiter, or extend it by appending "Wait". | **Yes** (counter-based), but it acts on the decoder. | Extending raised s1-32B AIME24 from 50% to 57%. |

**Takeaway:** The only early-stopping family that is both deterministic and validated on Non-reasoning models is **answer-agreement stopping** (ESC/AC). Its gain is **cost** (fewer samples at the same accuracy). The **accuracy** gain comes from voting itself (self-consistency). That needs several *independent* paths, which a single sequential Thought chain does not give you unless the server asks for them.

### 1.4 Process supervision without a model

| Source | Finding | Effect size |
|---|---|---|
| Lightman et al., *Let's Verify Step by Step* — [arXiv:2305.20050](https://arxiv.org/abs/2305.20050) | A learned process reward model (PRM800K, 800,000 step labels) checks each step. | Solves 78% of a MATH test subset. **Requires a trained model**, so it is out of scope. |
| Huang et al., *LLMs Cannot Self-Correct Reasoning Yet*, ICLR 2024 — [arXiv:2310.01798](https://arxiv.org/abs/2310.01798) | Asking a model to review and fix its own reasoning with **no external feedback** hurts. | GPT-3.5 GSM8K 75.9 → 75.1 → 74.7; GPT-3.5 CSQA 75.8 → **38.1**; GPT-4 GSM8K 95.5 → 91.5 → 89.0; Llama-2 GSM8K 62.0 → 36.5. With *oracle* labels: GPT-3.5 GSM8K 84.3. Multi-agent debate is worse than plain self-consistency at the same number of responses (83.0 vs 88.2 with 9). |
| Gou et al., *CRITIC*, ICLR 2024 — [arXiv:2305.11738](https://arxiv.org/abs/2305.11738) | Self-correction **does** help when the critique is grounded in tool output (search, code execution). It "highlights the crucial importance of external feedback." | Consistent gains on QA, math program synthesis and toxicity (see the paper's tables). |
| Gao et al., *PAL* — [arXiv:2211.10435](https://arxiv.org/abs/2211.10435) | Hand the computation to an interpreter instead of the model. | GSM8K: beats PaLM-540B CoT "by absolute 15% top-1". |
| Turpin et al., NeurIPS 2023 — [arXiv:2305.04388](https://arxiv.org/abs/2305.04388); Chen et al. (Anthropic) 2025 — [arXiv:2505.05410](https://arxiv.org/abs/2505.05410) | A chain of thought does not reliably reflect what actually drove the answer. Accuracy drops "as much as 36%" under biased prompts that the CoT never mentions. Reasoning models reveal hint use "often below 20%" of the time. | Relevant to §3: model-written self-reports are weak evidence. |

**Takeaway:** "Process supervision without a model" works only when the server adds **ground truth the model lacks**: arithmetic it recomputes, structure it validates, a duplicate it detects, a vote it counts. A generic "reflect on your last Thought" nudge is the intrinsic self-correction that Huang et al. found harmful for Non-reasoning models, so it is a likely **Regression** source.

**Update (2026 evidence):** Huang et al. measured GPT-3.5, GPT-4 and Llama-2. On GPT-4.1, Sonnet 4, GPT-5 and GPT-4o-mini, 4 ungrounded refinement rounds cost 0.2–6.2 pp, while o3-mini (+3.4) and Opus 4.6 (+0.6) gained. "When models change answers on previously correct problems, the change is harmful in nearly 100% of cases." A "verify by re-solving independently; only change on a concrete, specific error" instruction removed the loss on GPT-4o-mini ([arXiv:2604.22273](https://arxiv.org/abs/2604.22273)). Asking the model for a confidence rating cost accuracy in its own right (87.4% vs 91.2%), so a stability Nudge must never ask for confidence. The takeaway stands, but an ungrounded nudge is a small Regression risk on current models, not a large one.

### 1.5 How much does it improve scores for Non-reasoning / Instant models?

Direct evidence is thin. No paper I found measures loop or over-thinking monitoring on Instant models (e.g. GPT Instant) inside a tool-mediated thinking loop. What exists:

- **Loop checks:** near-zero expected accuracy gain, because instruct models rarely loop (Pipis et al.). Value: guards against the rare runaway.
- **Over-thinking checks:** measured on reasoning models only. Non-reasoning models tend to *under*-think, and the optimal CoT length is longer for weaker models (Wu et al.), so stopping them early has more downside than upside *(inference)*.
- **Answer-agreement stopping:** large cost cuts (34–84% fewer samples) at about equal accuracy on GPT-3.5/GPT-4 (ESC).
- **Self-consistency voting:** the real accuracy lever for Non-reasoning models (+4 to +18 points in 2022–23 models). Expect it to be smaller on current frontier Instant models *(inference)*.
- **Ungrounded self-check nudges:** **negative** (Huang et al.: −1 to −37 points).

---

## 2. Which checks are doable with pure deterministic logic?

| Check | Inputs needed | Deterministic? | Evidence of value |
|---|---|---|---|
| Exact duplicate Thought | Normalized text hash of the current Thought + earlier hashes | Yes | OpenHands action-observation repeat (4×) |
| Near-duplicate / looping | n-gram counts (Pipis: n=30, k=20 within one text). Across Thoughts: shingle Jaccard or MinHash | Yes | Pipis loop definition |
| A,B,A,B oscillation | Sequence of Thought hashes | Yes | OpenHands alternating pattern (6) |
| Same-error streak | Hash of (step, reported failure) | Yes | OpenHands action-error (3, with nudge) |
| Answer stability / early stop | Explicit `answer` field per Thought; stop when the last *w* answers agree | Yes | ESC / Adaptive-Consistency |
| Over-thinking after a settled answer | Answer field + count of Thoughts since it first appeared and stopped changing | Yes | Chen et al.'s outcome efficiency (they measured it offline) |
| Budget / Thought count | Counter vs. a cap | Yes | s1 budget forcing (capping) |
| Revision/branch reference validity | `revisesThought` ≤ current number, branch exists | Yes | The original server does **not** check this (see below) |
| Arithmetic / expression recompute | Expressions the model writes in a structured field | Yes (safe evaluator) | PAL, CRITIC (external feedback) |
| "Is this step logically valid?" | Semantics | **No**. Needs a model (PRM) | Lightman |
| Confidence-based exit | Logprobs / hidden states | **No**. Not visible to an MCP server | DEER, TIP |
| "New strategy vs. same strategy" | Semantic clustering | **No** (Chen et al. used GPT-4o). Only a crude lexical proxy is deterministic | Chen et al. |

**Reference point, the Baseline:** the original sequential-thinking server ([lib.ts](https://github.com/modelcontextprotocol/servers/blob/main/src/sequentialthinking/lib.ts)) keeps `thoughtHistory` and `branches` in RAM, but **runs no cross-Thought checks**. It raises `totalThoughts` if `thoughtNumber` exceeds it, does not check that `revisesThought` or `branchFromThought` point at real Thoughts, does not act on `nextThoughtNeeded`, and returns only `thoughtNumber`, `totalThoughts`, `nextThoughtNeeded`, branch keys and `thoughtHistoryLength`. Its memory is used for logging and a length count, not for monitoring. So "A" as implemented in the Baseline buys nothing that the scores could show.

---

## 3. Can a Stateless server do the same checks with model-supplied state?

### 3.1 Feasibility: yes, for every deterministic check in §2

Every check in §2 is a pure function of (current Thought, some summary of earlier Thoughts). The options, from most to least robust:

1. **Model re-sends the raw material.** For example, the last *k* Thought texts or the last *w* `answer` values as an array argument. The server recomputes hashes and n-grams itself. Cost: argument tokens grow with *k*. Copying recent text the model just wrote is far easier than copying random strings, though not guaranteed verbatim *(inference)*.
2. **Server-minted digest echoed back.** The server returns a compact state blob (recent hashes, answer history, counters). The model passes it unchanged on the next call. This is the pattern the MCP spec now prescribes. The **2026-07-28 revision removed protocol sessions**, and "Servers that need cross-call state use explicit, server-minted handles passed as ordinary tool arguments" ([changelog, SEP-2567](https://modelcontextprotocol.io/specification/2026-07-28/changelog)). The MRTR `requestState` field works the same way but is echoed by the **client software**, not the model, and only for `input_required` retries ([MRTR](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr.md)). It does not carry state across separate Thoughts.
3. **Model-computed counters/hashes.** The model reports "this is my 3rd Thought restating answer X" or computes a hash itself. **Not recommended**: LLMs cannot compute hashes, and self-reports are unfaithful (Turpin; Chen et al. 2025).

Note that the Baseline already trusts model-supplied state: `thoughtNumber`, `totalThoughts`, `revisesThought` and `branchId` are all model-written arguments. Even "A" depends on the model for numbering.

### 3.2 Reliability risks of trusting model-supplied state

| Risk | Evidence | Consequence | Mitigation |
|---|---|---|---|
| **Corrupted echo** of opaque blobs (one character off, truncated) | Verbatim transcription of high-entropy values degrades with length and should be treated as untrusted ([arXiv:2601.03640](https://arxiv.org/abs/2601.03640)) | Blob fails to decode and the check is skipped | Keep blobs short. Add a checksum or HMAC and on a mismatch **fail open** (no nudge, reset). Prefer human-readable arrays (answers, short hashes) over base64. |
| **Omitted state** (model drops the argument) | Models fill or skip optional arguments arbitrarily when unclear ([Reliability Alignment, arXiv:2412.04141](https://arxiv.org/abs/2412.04141)) | Check silently disabled | Make the field required in the schema. Treat empty state as "first Thought". |
| **Stale/forked state** (model echoes the digest from two calls ago, or mixes branches) | *(inference)* Same mechanism as the original server's unvalidated `revisesThought` | False "duplicate" or missed duplicate | Include `thoughtNumber` plus a running chain hash in the digest. Reject (ignore) the digest if the sequence does not line up. |
| **Unfaithful self-summary** (the model's summary of earlier Thoughts differs from what it wrote) | CoT unfaithfulness: Turpin et al. (−36%), Chen et al. 2025 (<20% reveal rate) | The check runs on fiction | Check **raw text or server-computed hashes**, never model prose summaries. |
| **Deliberate tampering** | MCP MRTR rule: `requestState` "MUST" be treated as attacker-controlled, but integrity "MAY be omitted only when tampering can cause nothing worse than request failure" | For a thinking helper, the worst case is a missed nudge. There is no authorization risk | HMAC is optional. A plain checksum to catch accidental corruption is enough. |
| **Token cost** | *(derived)* About 16 short hashes plus a few answers ≈ 100–200 tokens per call. Raw last-*k* Thoughts cost much more | Hurts Instant-model latency and context | Default to a digest of hashes and answers. Send raw text only for the current Thought. |

**Asymmetry to design for:** in every row, a bad echo can only cause (a) a missed check or (b) a **false alarm**. (a) is harmless, because the outcome is the same as having no MCP. (b) is the Regression risk, because a spurious "you are repeating yourself" nudge on a Non-reasoning model is the kind of ungrounded self-correction prompt shown to lower accuracy (Huang et al.). So any check driven by echoed state should fire only on **positive server-verified evidence**: hashes the server itself minted and whose integrity it verified.

---

## 4. Open questions / gaps

- No primary source measures loop/over-thinking monitoring inside an **MCP thinking tool** or on **Instant models**. Ultrathinking's own eval would be the first data. Add a Condition that turns checks off to isolate them.
- Echo fidelity for *short, structured* digests in current frontier models has not been measured publicly. Measuring it is cheap: log the digest-decode failure rate in the eval.
- Over-thinking stop rules can cut correct-but-slow chains (AIME24 −3.4 points in Chen et al. after their fix). Track per-category Regression.

---

## Implications for Ultrathinking

1. **Server memory (A) is not needed for any check that is worth doing.** Every deterministic check (duplicate/near-duplicate, A-B oscillation, answer stability, Thought budget, revision-reference validity) is a pure function of the current call plus a small digest. The Baseline's in-RAM history does no checks at all. This supports keeping **Stateless (B)**, and it matches the MCP 2026-07-28 spec direction (no sessions; cross-call state as server-minted handles in tool arguments).
2. **Use a server-minted digest, not model-computed state.** Each response returns a short `digest` (e.g. the last ~8 normalized Thought hashes, the last few `answer` values, a count and a checksum). The model echoes it in the next call's arguments. The server verifies the checksum and recomputes everything. Never ask the model to count, hash or summarize for the checker.
3. **Fail open.** If the digest is missing, malformed or out of sequence, skip the checks and continue. Only nudge on positive, verified evidence. A false nudge is the main Regression risk for Non-reasoning models.
4. **Prioritise by evidence:**
   - *Highest:* **answer-stability stop.** Add an optional `answer` field per Thought and say "answer unchanged for *w* Thoughts, consider finishing." This is ESC-style, validated on GPT-3.5/GPT-4, and saves cost. It also blocks over-thinking.
   - *Medium:* **duplicate / oscillation guard** (OpenHands thresholds 3–4 repeats, alternation 6). It is a cheap safety net. Expect little score change on instruct models, more on small reasoning models.
   - *Low / avoid:* generic "reflect on your previous Thought" or "are you sure?" nudges with no grounded signal. Huang et al. show −1 to −37 points.
   - *Out of scope deterministically:* step validity, strategy-novelty, confidence-based exit. These need a model or logits.
5. **Do not frame checks as accuracy features for Instant models.** Literature effect sizes are mostly token or call savings at equal accuracy. The accuracy lever with good evidence for Non-reasoning models is **voting over independent paths** (self-consistency +4 to +18 points). If Ultrathinking wants an accuracy-oriented cross-Thought feature, a "propose N independent answers, server tallies the vote" tool is better supported than monitoring.
6. **Eval plan:** add a "checks-off" Condition next to Baseline / no-MCP / Ultrathinking. Log the number of nudges fired, the false-alarm rate (nudged chains that were correct and changed answer) and the digest-decode failure rate. Treat any per-category drop as a Regression gate before enabling checks by default.
