# Iterative depth and test-time compute: what a tool-call scaffold can borrow from looped transformers

Research for the Ultra Planning improvement plan. Vocabulary follows `GLOSSARY.md` (Thought, Digest, Nudge, Investigation, Observation, Non-reasoning model, Reasoning model).
Researched 2026-12-10. Numbers are quoted from the primary source and name the table, figure or section they come from. "(inference)" marks my reasoning, not a source's. "pp" means percentage points.

This note does not repeat what earlier notes establish. It builds on [`reasoning-scaffolds.md`](reasoning-scaffolds.md) (Self-Refine, Huang et al., CRITIC, self-consistency, Snell et al.), [`cross-thought-checks.md`](cross-thought-checks.md) (loops, over-thinking, ESC, Adaptive-Consistency, s1 as a counter), and [`evidence-freshness-audit.md`](evidence-freshness-audit.md) (2025-26 self-correction numbers, scratchpad-tool results). It adds the looped-model literature, checks the GLM-5.4 claims, and corrects one framing in the earlier notes (finding 5.2).

## TL;DR

- The core benefit of a looped transformer is extra hidden-state depth per token with no extra output tokens. No tool-call scaffold can reach that. Every looped result needed training (pre-training, continued training or a retrofit curriculum), and inference-only "thinking slots" (pause and filler tokens) also need training. A scaffold buys depth only as explicit tokens, which is the opposite trade.
- GLM-5.4 is real (released 2026-11-23). Its 30B iso-parameter figure checks out: AIME25 19.17 to 30.42, GPQA-Diamond 47.58 to 56.26, with shorter outputs. The blog's "10-14% shorter" is loose. The same figure shows AIME25 only 2% shorter and MMLU-Pro 14.9% shorter. No flagship scores exist, and two passes are fixed.
- Adaptive halting is the one loop mechanism with a usable external analog. In Ouro, a plain "stop when the hidden state stops changing" rule came within 1-2% of a trained exit gate. Ultra Planning's stable-answer Nudge is the same idea applied to the only state a server sees, the answer field.
- More iterations past the useful depth hurt, inside and outside the model. Ouro-2.6B-Thinking fell from 76.44 to 39.26 on OlympiadBench when run at 8 loops instead of 4. s1 says forcing more thinking "can lead the model into repetitive loops", and Z.ai says GLM-5.4 "tends to get caught in overly long loops". This supports a cap and stability-based stopping, not "more Thoughts".
- Correction to earlier notes: Snell et al.'s sequential-revision gains came from a model fine-tuned to revise. The paper says prompting off-the-shelf models was not effective. A prompted Thought loop is not evidence-backed sequential revision.
- The big small-model gains from test-time compute (a 1B model beating a 405B model on MATH-500) need parallel sampling plus a reward model. A Stateless MCP server cannot sample, and MCP sampling is deprecated in the 2026-07-28 spec.
- Loops do not add knowledge. Looped and non-looped models store about 2 bits per parameter, and a looped model trails a deeper unlooped model of equal compute on closed-book QA. Grounded facts from tools are where an external scaffold can beat a loop, which favours the `investigation` tool's Observations.
- Loop gains are documented mostly at small scale (7M to 3.5B parameters), plus one 30B vendor ablation. The external analogs are weakest on small models, where ungrounded self-correction and terse scaffolds do the most harm.

## 1. What the looped-model literature actually shows

### 1.1 Universal Transformer (2018, old models)

- Weight-shared depth with per-position dynamic halting (ACT). On bAbI 10K joint training, average error fell from 22.1 (Transformer, 12 of 20 tasks failed) to 0.47 (UT) and 0.29 (UT with dynamic halting, 0 failed) (Dehghani et al., Table 1).
- On LAMBADA reading comprehension, accuracy rose from 0.3988 (Transformer) to 0.5216 (UT, 6 fixed steps) and 0.5625 (UT with dynamic halting) (Table 3).
- Ponder time grew with task difficulty: 2.3 steps for one supporting fact, 3.1 for two, 3.8 for three (Section 3.1). The model spent more depth on harder inputs without being told to.
- These are small, task-trained models from 2018. They show the mechanism, not a modern LLM effect.

### 1.2 Recurrent depth at 3.5B (Geiping et al., 2025)

- Huginn-0125 has 3.5B parameters, trained on 800B tokens, with a recurrent block that "unfolds to an effective depth of 2+4r+2=132 layers" at r=32 (Section 3.2).
- Test-time recurrence drives the gains. ARC-E rose from 49.07 at r=4 to 69.91 at r=32, and ARC-C from 27.99 to 38.23 (Table 1). At 0.18T tokens, GSM8K CoT went from 1.82 for a fixed-depth baseline to 9.02 for the recurrent model (Table 4).
- In absolute terms it trails ordinary 7B models. GSM8K CoT is 32.60 at r=32 against 61.94 for OLMo-2-1124-7B (Table 2). The authors call it "ultimately still a proof-of-concept" (Section 10).
- Adaptive exit stops when the KL divergence between successive steps falls below 5×10⁻⁴ (Section 6.1). MT-Bench was 5.63 standard and 5.56 with early exit. The paper reports no overall compute saving.
- An independent probe found "limited evidence of interpretable latent CoT" in Huginn, and that "increasing recurrence depth yields only marginal gains and falls well short of models that explicitly externalize reasoning steps" on arithmetic ([arXiv:2507.02199](https://arxiv.org/abs/2507.02199), abstract).

### 1.3 Looped language models at 1B to 2.6B

- Saunshi et al. (ICLR 2025) trained 1B-class models on 250B Pile tokens. At equal parameters, a 12-layer model looped twice beat the unlooped 12-layer model on math word problems (26.7 to 34.3) and reasoning primitives (35.7 to 51.2). It even beat the 24-layer baseline (29.3 and 47.5). It did not close the perplexity gap (7.90 against 7.40) or the closed-book QA gap (9.3 against 11.2) (Table 3). The paper says "the looped models are worse on perplexity and closed book QA (memorization benchmarks)."
- Ouro (ByteDance Seed and others, v6 2026-10-11) pre-trained 1.4B and 2.6B looped models on 7.7T tokens with 4 recurrent steps. The abstract claims they "match the results of up to 12B SOTA LLMs" and that the gain comes "not from increased knowledge capacity, but from superior knowledge manipulation". Looped and unlooped models "all attain around a similar capacity ratio ≈ 2 bits/parameter" (Section on knowledge capacity, Figure 6).
- Ouro's training had to drop from 8 to 4 recurrent steps because 8 "led to loss spikes and gradient oscillations" (Section 4.3).
- Retrofitted recurrence (McLeish et al., [arXiv:2511.07384](https://arxiv.org/abs/2511.07384)) converted TinyLlama, OLMo-2-1B and Llama-3.2-1B into recurrent models. For TinyLlama, GSM8K was 51.2 against 45.2 for the non-recurrent baseline after two-phase training (Table 1, equal tokens, not equal FLOPs). Test recurrence 1 gave 25.6 and recurrence 32 gave 52.0. The authors say larger scales are untested (Section 5).
- Mixture-of-Recursions adds per-token learned recursion depth. At 16.5e18 FLOPs, MoR with 167M parameters reached validation NLL 2.7511 and few-shot average 43.1, against 2.7824 and 42.3 for a 315M vanilla model (Table 3). Scales run from 135M to 1.7B.
- Tiny Recursive Model is not a language model. A 2-layer, 7M-parameter network reached 45% on ARC-AGI-1 and 8% on ARC-AGI-2 (abstract). It shows recursion helps narrow puzzle solvers, not chat models.

### 1.4 GLM-5.4 (Z.ai, 2026-11-23): what checks out

Primary source: the Z.ai blog text in the scratchpad copy and its embedded ablation figure, which I viewed directly. Release date from [Simon Willison's 2026-11-23 post](https://simonwillison.net/2026/Nov/23/glm-54/).

| Claim in the brief | Status | Evidence |
|---|---|---|
| 28 layers looped twice | Verified | "GLM-5.4 loops 28 layers of the GLM-5 base model for two iterations." |
| Converted, not trained from scratch | Verified | "we adapted an already pre-trained base model into a Loop Transformer through continued training." Z.ai also says looped models "trained from scratch still lag behind unshared models under the same pre-training compute budget." |
| Per-token gates | Verified | "independent per-token gates for each iteration". The first pass "writes conservatively with small gate values". On harder tokens "the first pass writes more aggressively". |
| Hybrid KV cache | Verified | "an extra loop only costs one sliding window of KV cache rather than a full context cache." |
| Sparse index reuse | Verified | The second loop reuses the first loop's indices and "performs nearly identically to recomputing indices on every pass." |
| 30B iso-parameter ablation, about 10% more training compute | Verified | Text plus figure. Evaluated "after 200K long-context SFT, with thinking mode enabled." |
| Output length down 10-14% | Partly correct | The figure shows AIME25 −635 tokens (−2%), GPQA-Diamond −2,473 (−11.7%), AA-LCR −539 (−9.7%), MMLU-Pro −863 (−14.9%), IFBench −763 (−13.0%). The text says "across most benchmarks". The real range is 2% to 14.9%. |
| No standard benchmark scores for the flagship | Verified | The blog has none. The "comparable to 2T-3T parameter models" claim is unbacked. A 51.1% win and 23.1% loss rate against GLM-5.3 appears only in secondary write-ups. I did not find it in the primary text. |
| Long loops | Verified | "it tends to get caught in overly long [...] loops, though this prolonged reflection and self-correction does consistently improve accuracy beyond its parameter count." |
| Adaptive compute | Not built | Listed as open work: "how to achieve adaptive compute so harder tokens dynamically get more iterations". |

30B ablation scores from the figure (baseline to looped, gain): AIME25 19.17 to 30.42 (+11.3), GPQA-Diamond 47.58 to 56.26 (+8.7), AA-LCR 40.33 to 47.67 (+7.3), MMLU-Pro 71.65 to 75.05 (+3.4), IFBench 50.20 to 53.47 (+3.3).

There is a tension in the vendor's own claims. Average output is shorter, but the model "tends to get caught in overly long" loops. *(inference)* The averages may hide a long tail of runaway outputs. Z.ai publishes no length distribution.

## 2. Findings by question

### 2.1 Can a scaffold supply hidden-state depth?

No. Three lines of evidence.

1. **Every looped gain needed weight updates.** GLM-5.4 used continued training. Retrofitting used a curriculum and Muon. Ouro and Huginn were pre-trained looped. Running a frozen model's layers again was never shown to help without training (GLM-5.4 blog; McLeish et al. Section 3; Ouro Section 4).
2. **Inference-only extra computation slots do not work without training.** Pause tokens helped "when the model is both pre-trained and finetuned with delays" ([Goyal et al., arXiv:2310.02226](https://arxiv.org/abs/2310.02226), abstract). Filler tokens help only on specific algorithmic tasks, and "learning to use filler tokens is difficult and requires specific, dense supervision to converge" ([Pfau et al., arXiv:2404.15758](https://arxiv.org/abs/2404.15758), abstract).
3. **Latent reasoning needs a trained model.** Coconut used GPT-2 with a curriculum. On GSM8k it reached 34.1% against 42.9% for explicit CoT, with 8.2 tokens against 25.0 (Table 1). Without the curriculum it fell to 14.4%. On Llama 3-8B the gain over no-CoT was 42.2 to 43.6 (Appendix C.2).

What a scaffold can do is the reverse substitution. Saunshi et al. prove looped models "can simulate T steps of CoT with T loops" (abstract). Depth and explicit steps trade against each other. A loop turns tokens into depth, so GLM-5.4's outputs get shorter. A Thought loop turns depth into tokens, so it costs more. Ultra Planning's own eval shows that cost: a 65.7× median token ratio on easy tasks and 22.3× on hard ones ([README](../../README.md#evaluation-results)).

### 2.2 Which loop mechanisms have external analogs?

| Mechanism | Verdict | External analog and evidence |
|---|---|---|
| Weight-shared depth (the loop itself) | Not transferable | Needs training (2.1). The nearest analog is explicit Thoughts, which costs tokens instead of saving them. |
| Gated progressive updates (light first pass, full second pass) | Not transferable as a mechanism | *(inference)* The shape resembles a short `plan` Thought before `step` Thoughts. Plan-first gives about 0-4 pp on current small models ([evidence-freshness-audit.md](evidence-freshness-audit.md) row 3). No source links the two. |
| Adaptive halting (ACT, KL exit, learned exit gate) | Partly transferable | Answer-stability stopping. Ouro's "hidden state difference threshold" came "within 1%-2% of the specialized trained gate" at 2-3 average rounds, which the authors read as "representation stability provides a reasonable proxy for computational convergence" (Ouro Section 5, Figure 5). Huginn's exit is the same idea with KL (Section 6.1). A server sees no hidden state, only the `answer` field, so stable-answer is the proxy available. ESC and Adaptive-Consistency already validate answer agreement for independent samples ([cross-thought-checks.md](cross-thought-checks.md) §1.3). |
| Fixed iteration count | Transferable as a cap | Thought soft cap. See 2.3 on why extra passes hurt. |
| Hybrid KV cache, sparse index reuse | Not transferable | Serving optimisations. *(inference)* The Digest plays a loosely similar role, carrying a small summary of earlier state instead of the whole history. |
| Latent reasoning (Coconut, Huginn) | Not transferable | Needs training (2.1). The tool channel is always explicit text. |
| Budget forcing (s1) | Partly transferable | Capping maps to the soft cap. Extending maps to a "keep going" or "Wait"-style prompt in a tool result. See 2.4. |
| Compute-optimal allocation (Snell) | Partly transferable, mostly not | Needs difficulty estimates from 2,048 samples and a fine-tuned reviser or a reward model. See 2.5. |

### 2.3 Do more iterations keep helping?

No. The loop literature shows a peak, then decline.

- Ouro was trained at 4 steps. Ouro-2.6B-Thinking on OlympiadBench scored 18.96 (T=1), 68.59 (T=2), 75.56 (T=3), 76.44 (T=4), 71.85 (T=5) and 39.26 (T=8). AIME 2025 went from 50.30 at T=4 to 24.33 at T=8 (Table 13). Ouro-1.4B-Thinking on AIME 2024 went from 65.00 at T=4 to 38.67 at T=8 (Table 12).
- Most of the gain is in the second pass. For Ouro's static exit on MMLU, "the dramatic jump from 1.0 to 2 rounds (40% to 60% accuracy) contrasts with the marginal gain from 3 to 4 rounds (67.35% accuracy)" (Section 5, finding 5). GLM-5.4 uses exactly two passes.
- s1: budget forcing "does eventually flatten out at six times". The paper adds that "suppressing the end-of-thinking token delimiter too often can lead the model into repetitive loops" (Sections 4.2 and 6.2).
- GLM-5.4: the flagship "tends to get caught in overly long [...] loops" (blog).

These match the over-thinking results already in [cross-thought-checks.md](cross-thought-checks.md) §1.2 and the 2026 open-model numbers in [evidence-freshness-audit.md](evidence-freshness-audit.md) §3.5. The new point is that the decline shows up in the architecture too, not only in long chain-of-thought.

### 2.4 Budget forcing through a tool

The earlier notes cover s1 as a counter. What is new:

- The gains from extending are small. s1-32B went from 50.0 to 56.7 on AIME24 with budget forcing (Table 1). Ignoring the end-of-thinking delimiter twice gave 50.0 with no appended string and 53.3 with "Wait" (Table 4).
- Asking the model to hit a token budget fails. Token-conditional control scored 40.0 on AIME24 with a scaling score of −24, because "our model cannot reliably count tokens". Rejection sampling to a length gave "an inverse scaling trend" (Table 3, Figure 6).
- A "Wait" cue does help one specific failure. Across 14 open-source Non-reasoning models, models fixed errors attributed to the user but missed identical errors attributed to themselves, a "64.5% Self-Correction Blind Spot". Appending "Wait" "reduces the blind spot by 89.3%" ([Tsui, arXiv:2507.02778](https://arxiv.org/abs/2507.02778), abstract, COLM 2026). This is measured on open models only.
- Budget forcing acts at the decoder: it suppresses one token. An MCP server answers after the model has already ended its turn segment. *(inference)* The server can only suggest continuing in its reply, which is weaker than forcing.

### 2.5 Adaptive test-time compute and compute-optimal scaling

The earlier note says "a single-thread Thought loop is a *sequential-revision* strategy, so expect it to help most on moderate-difficulty items" ([reasoning-scaffolds.md](reasoning-scaffolds.md) §2.7). That needs a correction.

- Snell et al.'s revision results used PaLM 2-S* "finetune[d] ... to iteratively revise their answers", trained on trajectories built from 64 parallel samples per question (Sections 2 and 6.1). The paper notes that prompting off-the-shelf models was not effective for revisions.
- Difficulty bins came from pass@1 over 2,048 samples (oracle) or a PRM score averaged over 2,048 samples, which the authors call "extremely costly" (Section 3.2, Appendix C).
- On the hardest questions "we observe very little benefits from scaling up test-time compute" (Section 1), and at level 5 "no method makes much meaningful progress" (Section 5.3). The ">4×" headline is the upper end. The Discussion says "a factor of 2−4×".
- For long-CoT models, "longer CoTs contain more self-revisions, which often lead to performance degradation", and "parallel scaling achieves better coverage and scalability" ([Zeng et al., arXiv:2502.12215](https://arxiv.org/abs/2502.12215), abstract; QwQ, R1, LIMO).
- Intrinsic self-correction can be trained in. SCoRe used multi-turn RL and says SFT on correction traces is "often insufficient". It reports gains of 15.6% and 9.1% on MATH and HumanEval for Gemini 1.0 Pro and 1.5 Flash ([arXiv:2409.12917](https://arxiv.org/abs/2409.12917), abstract). This is again training, not prompting.

The large small-model results are external scaffolds, but of a kind Ultra Planning cannot run.

- "a 3B LLM surpasses a 405B LLM, and a 7B LLM beats o1 and DeepSeek-R1" on MATH-500 and AIME24, using compute-optimal search with a process reward model ([Liu et al., arXiv:2502.06703](https://arxiv.org/abs/2502.06703), abstract).
- Llemma-7B with tree search "consistently outperforms the Llemma-34B model across all tested inference strategies" on MATH ([Wu et al., arXiv:2408.00724](https://arxiv.org/abs/2408.00724), abstract).
- Both need many samples and a verifier. A Stateless server has no model to sample. MCP sampling is deprecated in the 2026-07-28 spec and unsupported in Claude's connectors ([mcp-spec-and-hosts.md](mcp-spec-and-hosts.md) item 10).

### 2.6 Iterative self-refinement as the external loop

Self-Refine, Huang et al. and CRITIC are covered in the earlier notes, and their 2025-26 numbers are in [evidence-freshness-audit.md](evidence-freshness-audit.md) §3.4. Two additions:

- The blind-spot result (2.4) gives a mechanism for Huang et al.'s finding. Models can correct the error. They do not activate that skill on their own output. The authors trace this to post-training data: "supervised fine-tuning datasets lack error-correction sequences" (abstract).
- *(inference)* The external analog of a loop's second pass is a re-read of a fixed candidate. Loop evidence says the second pass carries most of the gain (2.3), and the blind-spot result says the re-read works better when the candidate is framed as not the model's own. Neither has been tested in a tool loop.

### 2.7 Do loop gains show up on small models specifically?

Mostly yes, because most of the evidence is at small scale.

| Scale | Source | Result |
|---|---|---|
| 7M (puzzle network) | TRM | ARC-AGI-1 45%, ARC-AGI-2 8% |
| 98M-1.7B | MoR | Beats vanilla at equal FLOPs above 360M |
| about 1B | Saunshi et al.; McLeish et al. | Math word problems 26.7 to 34.3 at equal parameters; GSM8K 45.2 to 51.2 |
| 1.4B, 2.6B | Ouro | Claims to match models up to 12B |
| 3.5B | Huginn | Below 7B unlooped models in absolute terms |
| 30B | GLM-5.4 ablation | AIME25 +11.3, GPQA-Diamond +8.7 |
| 750B | GLM-5.4 | No benchmark scores |

Two caveats. Z.ai says from-scratch looped models "still lag behind unshared models under the same pre-training compute budget" (blog). And loop gains are in manipulation, not knowledge (Saunshi Table 3; Ouro, about 2 bits per parameter in both cases).

The external analogs run the other way on small models. Ungrounded self-correction hurt Llama-2 the most (Huang et al.). Chain of Draft lost 8-27 pp on models of 3B or less ([reasoning-scaffolds.md](reasoning-scaffolds.md) §2.10). The blind spot was measured on open Non-reasoning models. The external method that does help small models, PRM-guided search (2.5), needs sampling. *(inference)* For a small model, a Thought loop is most likely to help when the server adds information, and least likely when it only asks for another pass.

## 3. Implications for Ultra Planning

1. **Do not describe `work_through` as external looping or latent depth.** It buys sequential compute as tokens, the opposite trade from a loop. Position it as explicit, checkable steps. (2.1, 2.2)
2. **Keep stopping stability-based.** The loop analog with evidence is "stop when the state stops changing" (Ouro within 1-2% of a trained gate; Huginn KL exit). The stable-answer Nudge already does this on the `answer` field. Do not replace it with a count. (2.2)
3. **Test a two-agreement stop in the eval.** `processThought` fires the stable-answer Nudge only when the current answer matches the last two recorded answers. Loop evidence puts most of the gain in the second pass (Ouro 40% to 60% from round 1 to 2, marginal from 3 to 4; GLM-5.4 uses two passes). *(inference)* Agreement between two dependent Thoughts is weaker evidence than between independent samples, so treat this as an eval Condition, not a change. (2.3)
4. **Keep the soft cap, and treat runaway length as the main loop risk.** Iterating past the useful depth lowered Ouro AIME 2025 from 50.30 to 24.33, and both s1 and GLM-5.4 report long loops. Record the distribution of Thought counts per trial in the eval, not only the median, to catch a long tail like the one GLM-5.4's averages may hide. (2.3, 1.4)
5. **Never ask the model to budget by tokens.** s1's token-conditional control failed because the model "cannot reliably count tokens". Thought counts, which the Digest already tracks, are the right unit. (2.4)
6. **Correct `reasoning-scaffolds.md` §2.7.** Snell's sequential revision used a fine-tuned reviser, and the paper reports that prompting off-the-shelf models did not work for revisions. Remove the claim that a prompted Thought loop should help most on moderate-difficulty items, or mark it as unsupported. (2.5)
7. **Consider a blind-spot framing for `check`.** Present the earlier candidate as one to verify, not as the model's own answer, alongside the existing verify-first wording. Evidence is from open models only, so this is an eval Condition. (2.4, 2.6)
8. **Do not plan parallel voting inside the server.** The large small-model gains need sampling plus a verifier, and MCP sampling is deprecated. If voting matters, it belongs in the host or the eval harness. (2.5)
9. **Lean on grounding where loops cannot help.** Loops add no knowledge (about 2 bits per parameter either way; closed-book QA trails the deeper unlooped baseline). `investigation` Observations from real Probes add facts the model lacks, which is the one area where an external scaffold has an advantage over internal depth. (1.3, 2.7)
10. **Not calling the tool on easy items is consistent with this evidence.** Loops spend less depth on easy inputs (UT ponder time 2.3 steps for one-fact tasks against 3.8 for three; Ouro's exit gate sends simple inputs out early). *(inference)* A model that skips `work_through` on an easy task is doing what an adaptive-depth model does. The cost problem is in the trials that do call it. (1.1, 2.2)

## 4. Open questions

- Does a stable-answer stop after two agreeing Thoughts lose accuracy compared with three, on Luna at `none`? No source tests answer-agreement stopping between dependent Thoughts.
- Does the blind-spot effect (64.5%, cut 89.3% by "Wait") hold for closed frontier models, and does it survive being delivered in a tool result instead of the model's own continuation?
- What is GLM-5.4's output-length distribution? Z.ai reports averages only, and the "overly long loops" remark suggests a heavy tail.
- Will looped frontier models (GLM-5.4 and successors) need scaffolds less than unlooped models of equal size? *(inference)* Shorter native chains suggest less headroom for a Thought loop, but no data exists.
- Is there any test of a prompted, tool-mediated "second pass" against a single pass on current Non-reasoning models? The closest data is the scratchpad-tool study in [evidence-freshness-audit.md](evidence-freshness-audit.md) §3.2 and the small Luna revision run in [luna-revision-eval.md](luna-revision-eval.md), which had one trial per task.

## Sources

1. Z.ai, "GLM-5.4" blog post and 30B ablation figure, 2026-11-23. https://z.ai/blog/glm-5.4 (JS-rendered; read from a saved text copy and the figure at https://z-ai-bj.oss-cn-beijing.aliyuncs.com/prompts-rich-media-resources/5.4-blog/img_v3_0217n_2d1a655c-5bce-4b3f-9115-2ad7c397ce5g.png)
2. Willison, "GLM-5.4", 2026-11-23 (release date only). https://simonwillison.net/2026/Nov/23/glm-54/
3. Dehghani et al., "Universal Transformers", ICLR 2019. https://arxiv.org/abs/1807.03819
4. Geiping et al., "Scaling up Test-Time Compute with Latent Reasoning: A Recurrent Depth Approach", 2025. https://arxiv.org/abs/2502.05171
5. Lu et al., "Latent Chain-of-Thought? Decoding the Depth-Recurrent Transformer", 2025. https://arxiv.org/abs/2507.02199
6. Saunshi et al., "Reasoning with Latent Thoughts: On the Power of Looped Transformers", ICLR 2025. https://arxiv.org/abs/2502.17416
7. Zhu et al., "Scaling Latent Reasoning via Looped Language Models" (Ouro), v6 2026-10-11. https://arxiv.org/abs/2510.25741
8. McLeish et al., "Teaching Pretrained Language Models to Think Deeper with Retrofitted Recurrence", 2025. https://arxiv.org/abs/2511.07384
9. Bae et al., "Mixture-of-Recursions: Learning Dynamic Recursive Depths for Adaptive Token-Level Computation", 2025. https://arxiv.org/abs/2507.10524
10. Jolicoeur-Martineau, "Less is More: Recursive Reasoning with Tiny Networks", 2025. https://arxiv.org/abs/2510.04871
11. Hao et al., "Training Large Language Models to Reason in a Continuous Latent Space" (Coconut), 2024. https://arxiv.org/abs/2412.06769
12. Goyal et al., "Think before you speak: Training Language Models With Pause Tokens", ICLR 2024. https://arxiv.org/abs/2310.02226
13. Pfau, Merrill, Bowman, "Let's Think Dot by Dot: Hidden Computation in Transformer Language Models", 2024. https://arxiv.org/abs/2404.15758
14. Muennighoff et al., "s1: Simple test-time scaling", 2025. https://arxiv.org/abs/2501.19393
15. Tsui, "Self-Correction Bench: Uncovering and Addressing the Self-Correction Blind Spot in Large Language Models", COLM 2026. https://arxiv.org/abs/2507.02778
16. Snell et al., "Scaling LLM Test-Time Compute Optimally can be More Effective than Scaling Model Parameters", 2024. https://arxiv.org/abs/2408.03314
17. Zeng et al., "Revisiting the Test-Time Scaling of o1-like Models", 2025. https://arxiv.org/abs/2502.12215
18. Kumar et al., "Training Language Models to Self-Correct via Reinforcement Learning" (SCoRe), 2024. https://arxiv.org/abs/2409.12917
19. Liu et al., "Can 1B LLM Surpass 405B LLM? Rethinking Compute-Optimal Test-Time Scaling", 2025. https://arxiv.org/abs/2502.06703
20. Wu et al., "Inference Scaling Laws: An Empirical Analysis of Compute-Optimal Inference for Problem-Solving with Language Models", 2024. https://arxiv.org/abs/2408.00724
21. Repo notes cited for prior findings: `docs/research/reasoning-scaffolds.md`, `docs/research/cross-thought-checks.md`, `docs/research/evidence-freshness-audit.md`, `docs/research/mcp-spec-and-hosts.md`, `docs/research/luna-revision-eval.md`, `README.md`, `src/mcp/thought.ts`.
