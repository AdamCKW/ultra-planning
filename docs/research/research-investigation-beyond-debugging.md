# Should the investigation tool go beyond debugging? Evidence on structured evidence-tracking scaffolds

Compiled 2026-12-10 for the improvement plan. Terms follow `GLOSSARY.md` (Investigation, Branch, Revision, Probe, Check, Observation, Conclusion, Condition). This note builds on [`reasoning-scaffolds.md`](reasoning-scaffolds.md) (RS), [`evidence-freshness-audit.md`](evidence-freshness-audit.md) (EFA), [`cross-thought-checks.md`](cross-thought-checks.md) and [`original-sequential-thinking.md`](original-sequential-thinking.md). It does not repeat ReAct (RS §2.8), self-consistency (RS §2.7), think-tool results (RS §2.9, EFA §3.2) or Anthropic's overtriggering guidance (RS §3.6).

Numbers come from the paper or vendor page named next to them. "pp" means percentage points. Items marked (inference) are my reading, not a source's claim.

## TL;DR

- **Do not broaden the investigation tool's description yet.** In the checked-in Luna run, all 744 recorded tool calls went to `work_through`. There were zero `investigation` calls, so the debugging gain (71 of 80 against 63 of 80) says nothing about the investigation tool ([README](../../README.md)). Wording alone can move tool use more than tenfold: assertive description cues raised a tool's usage 7.48:1 on GPT-4.1, and stacked edits 12.19:1 ([2], Tables 3 and 11). Broadening without a benefit to show is pure over-calling risk.
- **Structure helps when a harness manages it or an outside signal grades it. Neither is true of a model-maintained ledger in the same context.** Tree-structured evidence memory raised Qwen3-8B from 30.1% to 44.0% over full-trajectory ReAct, but only 3.6 pp over a bounded flat memory ([7], Table 1). Most of the gain is bounded context, not the tree. Reflexion's gains used ground-truth exact-match feedback ([5], Table 5, 2023 models).
- **Imposed analytic procedure is model-dependent and can hurt strong models.** A 12-skill structured-analysis agent mode, adapted from intelligence-analysis techniques such as ACH, moved 15 frontier models from +88.2 to -57.7 arena points. Claude Opus 4.6 fell the most ([10], Table 7). ACH did not clearly help human analysts either, and "may increase judgement inconsistency and error" ([9]).
- **The main failure of research agents is attribution, and it gets worse with more searching.** Deep-research citation accuracy was 50.3% to 79.1%, and unsupported statements were 12.5% to 97.5% ([11], Table 1). GPT-5.4's attributed-fact support fell from 78.6% at 2 tool calls to 16.7% at 150 ([12], Tables 2 and 3). The investigation tool's Conclusion-cites-Observation link makes this auditable. It cannot verify it, because sources are caller-reported (ADR 0003).
- **Fact-checking and multi-hop QA over supplied evidence fit the data model unchanged.** Hypothesis comparison (ACH, differential diagnosis, scientific hypotheses) and decisions between options need schema changes: an Observation's stance toward a named Branch, a Branch status, and a Conclusion that names the chosen Branch or verdict.
- **Candidate non-debugging cohort: MuSiQue-Full plus HoVer 3-4 hop, with paragraphs supplied in the prompt.** Grade deterministically like `debugging-diagnosis-v1`: correct answer or label and the cited paragraph IDs must cover the gold supporting paragraphs. Add a prompted-use Condition so "helps when used" is separate from "gets chosen".
- **Fact-check errors on current setups come mostly from judgement, not retrieval.** In one controlled study, 33 of 34 claims judged to lack evidence had the complete evidence in hand ([13]). That is where an evidence ledger might help (inference), and it is what the cohort should measure.

## Findings by question

### 1. Do the classic structured scaffolds transfer to a tool the model calls?

Mostly not as published. Each one depends on a controller, extra samples, or an outside signal.

- **Tree of Thoughts.** GPT-4 solved 4% of Game of 24 with CoT and 74% with ToT ([3], abstract). ToT runs a search controller that samples and scores several candidate Thoughts per step. A single Transcript calling a bookkeeping tool does not sample independently. This is the same limit RS §2.7 sets for self-consistency (inference). 2023 model.
- **Graph of Thoughts.** Sorting quality rose 62% over ToT while cost fell more than 31% (AAAI 2024) ([4], abstract). It is also a controller algorithm, so the same limit applies.
- **Reflexion.** HotpotQA with ReAct rose from 0.39 to 0.51 on GPT-4 and from 0.26 to 0.38 on gpt-3.5-turbo. With CoT and ground-truth context, GPT-4 rose from 0.68 to 0.80 ([5], Table 5, 100 questions). The reflection was triggered by an exact-match signal from the environment. HumanEval reached 91.0% pass@1 with self-generated tests and an interpreter ([5]). All 2023 models. The pattern matches CRITIC in RS §2.6: the gain comes from the outside signal.
- **Hypothesis-validation agents.** POPPER runs sequential falsification experiments with Type-I error control. It reports performance comparable to human scientists on biology hypotheses at a tenfold time reduction ([6], abstract; I did not extract the tables). Its evidence comes from running analyses on real data. That makes it a Probe engine, not a ledger.

### 2. Does externalized branching or memory beat in-context reasoning?

The positive results come from systems where the harness evicts or bounds context. None of them tests a model-maintained ledger appended to the same context.

- **ReTree (2026).** Each node of an evidence tree holds a bounded summary, its evidence and a revision history. When new evidence contradicts a claim, the system goes back to the node that introduced the claim, replaces the evidence, prunes dependent branches and resumes ([7]). Qwen3-8B, Table 1 (judge accuracy):

  | Dataset | n | ReTree | FlatUpdate | ReportMemory | Full-trajectory ReAct |
  |---|---:|---:|---:|---:|---:|
  | Bamboogle | 125 | 61.6 | 58.4 | 54.4 | 36.0 |
  | 2WikiMultiHopQA | 600 | 50.5 | 45.8 | 50.8 | 36.5 |
  | HotpotQA | 600 | 50.5 | 48.3 | 48.8 | 42.2 |
  | FRAMES | 824 | 31.8 | 27.9 | 26.0 | 15.8 |
  | Overall | 2,149 | 44.0 | 40.4 | 40.9 | 30.1 |

  The tree beats bounded flat memory by 3.6 pp overall and loses to the summary baseline on 2Wiki. The 13.9 pp gap to ReAct mostly reflects bounded context (inference). The paper does not say whether the agent was trained.
- **Anthropic context management (2025-09-29).** On an internal agentic-search eval, the memory tool plus context editing improved performance 39% over baseline. Context editing alone gave 29% ([8]). Internal eval, no public set. Again, eviction did most of the work.
- **Anthropic multi-agent research system.** A multi-agent setup beat single-agent Claude Opus 4 by 90.2% on an internal research eval. On BrowseComp, token usage alone explained 80% of performance variance. Multi-agent runs used about 15 times the tokens of chat ([14]). Early versions spawned "50 subagents for simple queries" and searched "endlessly for nonexistent sources" ([14]). The gain is mostly more compute in parallel contexts, which a single-context tool does not supply (inference).
- **LinTree (2026).** Adding explicit parent pointers to search traces beat implicit traces after GRPO, for example Sokoban 89.6% against 85.9% ([15]). This is training on Qwen3-0.6B in three puzzle domains, so it does not transfer to prompting. It does support the idea that explicit branch identity, like `fork.thoughtId`, is easier to use than an implicit trace.
- **Gap.** I found no study of an optional, model-called branching or evidence ledger in the same context on 2025-26 models. The investigation tool would be the first such measurement.

### 3. What do hypothesis-driven and intelligence-analysis methods show?

- **ACH procedure.** Heuer's eight steps list all reasonable hypotheses, list evidence for and against each, build an evidence-by-hypothesis matrix, and judge each item's diagnosticity across hypotheses ([16], ch. 8). The core object is the relation between one item of evidence and every hypothesis.
- **ACH with people.** Fifty intelligence analysts were randomly assigned to use ACH or not, on a task with probabilistic ground truth. ACH-trained analysts "did not follow all of the steps". The evidence that ACH reduced confirmation bias was mixed, and "ACH may increase judgement inconsistency and error" ([9], abstract). I could not open the full text to check per-group numbers.
- **Structured analytic skills with LLMs (HypoArena, 2026).** 988 cases in six domains, 15 models. Agent mode with a 12-skill library, adapted from structured analytic techniques, changed arena ratings from +88.2 (kimi-k2.5) to -57.7 (claude-opus-4.6). Ten models gained, most by fewer than 10 points. Five fell, including the strongest baselines (Table 7 averages; deltas computed by me from the Agent and Baseline columns) ([10]). The paper gives no ACH-only breakdown.
- **Hypothesis Evolution Protocol (2026).** Each hypothesis has a belief P(H), five lifecycle states (proposed, under_test, supported, refuted, dormant), a testable prediction and lineage. Each evidence record has a kind and a direction (supports, refutes, inconclusive). Uncertified evidence is recorded but does not move belief ([17]). On GPT-5.5, the protocol changed behaviour: a plan-execute baseline spent 83% of loop steps on tests and 0% on belief updates. On weaker models it degraded: GPT-4.1 averaged 4.0 hypotheses and one run never attached evidence (Fig. 4, n = 3 per model, one task). No accuracy comparison is reported.

### 4. How do deep research agents fail at citation and attribution?

- **DeepTRACE (ICLR 2026).** 303 queries across 9 public systems. Table 1, deep-research modes as of 2025-08-27:

  | System | Citation accuracy | Unsupported statements | One-sided answers |
  |---|---:|---:|---:|
  | GPT-5 (DR) | 79.1% | 12.5% | 54.67% |
  | YouChat (DR) | 72.3% | 74.6% | 63.1% |
  | Copilot (Think Deeper) | 62.1% | 90.2% | 94.8% |
  | Perplexity (DR) | 58.0% | 97.5% | 63.1% |
  | Gemini (DR) | 50.3% | 53.6% | 80.1% |

  The text gives Gemini (DR) citation accuracy as 40.3%, which conflicts with the table ([11]).
- **Cited but Not Verified (2026).** 130 queries from DeepResearch Bench and BrowseComp, 14 models. Links worked 80.8% to 100% of the time, but attributed facts were supported only 24.4% (OSS-120B) to 76.8% (Claude Opus 4.5) of the time ([12], Table 1). More search lowered support: GPT-5.4 fell from 78.6% at 2 tool calls to 16.7% at 150, and Claude Opus 4.6 from 80.0% to 57.9% ([12], Tables 2 and 3).
- **Where the errors start (2026).** In one open-source deep-research system, "84.7% of final-report errors" originated at the orchestrator. About 31% of those were hallucinations, and the rest were citation mistakes ([18], abstract).
- **Older baselines.** Across five LLMs, about 50% to 90% of responses were not fully supported by their own sources. GPT-4 with RAG left about 30% of statements unsupported ([19], 2024 models).
- **Fact-check error location (2026).** On 293 FEVER, FEVER 2.0 and AVeriTeC claims, one hybrid retrieval pass found complete evidence for 226 of 228 evidence-bearing claims. Of 34 claims labelled as lacking evidence, 33 had the complete evidence in the packet. Adaptive controllers and a tool agent used 2 to 9 times more model calls with no consistent gain ([13], abstract; main model is one 9B open-weights model).

### 5. Which benchmarks have answer keys usable for a text-only, non-debugging cohort?

The current runner sends a prompt and grades a final answer with deterministic graders (`eval/grading/graders.ts`). The model has no search tool, so evidence must be in the prompt.

| Benchmark | Size and format | Evidence annotation | Grading | Fit |
|---|---|---|---|---|
| MuSiQue-Ans / -Full [20] | About 25K questions, 2-4 hops. Full adds unanswerable contrast questions | Supporting paragraphs (check field names in the data files) | Answer EM/F1 plus support | Good. Contrast pairs test "insufficient evidence" Conclusions. A single-hop model loses about 30 F1 |
| HoVer [21] | Claims needing up to 4 Wikipedia pages. Labels Supported / Not-Supported | Supporting facts | HoVer score requires a supporting fact from every gold document plus the right label | Good for 3-4 hop. Distractor paragraphs must be built |
| AVeriTeC [22] | 4,568 real-world claims from 50 fact-checking organizations | Question-answer evidence pairs and a justification | 2025 task used Ev2R scoring; top 2025 score 0.332 | Fair. Verdict is gradable. Evidence scoring is model-based |
| FRAMES [23] | 824 questions needing 2-15 Wikipedia articles | Gold article links | LLM autorater, 0.96 accuracy against humans | Fair. Long prompts. Gemini 1.5 Pro scored 0.408 naive and 0.729 with oracle articles (Table 3) |
| BrowseComp [24] | 1,266 short-answer questions | None | Model grader for semantic match | Poor for this runner. Needs browsing. Deep Research scored 51.5%, GPT-4o 0.6% (Table 3) |
| BrowseComp-Plus [25] | 830 queries over a fixed 100,195-document corpus | On average 6.1 human-verified evidence documents per query | Answer accuracy plus citation precision and recall | Best for a later agent lane with a retriever tool |
| HotpotQA, FEVER | 2018 datasets | Supporting facts / evidence sentences | EM, label | Use only as controls. Likely saturated or memorized (inference) |

Decision tasks with deterministic keys exist (DeLLMa claims "up to a 40% increase in accuracy over competing methods" on decision problems under uncertainty [26], abstract only). I did not verify its answer keys, so I leave decision tasks as an open question.

### 6. Do broad tool descriptions increase over-calling?

Yes, and description wording is a strong lever.

- **Description edits.** Edited-to-original usage ratios on GPT-4.1 / Qwen2.5-7B: assertive cue ("should be called whenever possible") 7.48 / 7.84; "actively maintained" 4.80 / 1.76; usage examples 1.13 / 1.60; all edits stacked 12.19 / 11.22 ([2], Tables 3-5 and 11). A tool described as fitting "research, fact-checking, decisions and debugging" claims more of the task space, which is a milder form of the same lever (inference).
- **Calls when no call fits.** When the needed tool was not provided, GPT-4o still produced a tool call 26% of the time and GPT-4o-mini 41% (When2Call, Table 4). Llama 3.1 8B did so 67% of the time (Table 3) ([27]).
- **Overuse of available tools.** LLMs called tools "unnecessarily ... over 30% of the time", and Llama exceeded 50% ([28], 7B to 70B models and GPT-4o).
- **Overlapping tools.** Anthropic: "When tools overlap in function or have a vague purpose, agents can get confused about which ones to use" and "Make sure each tool you build has a clear, distinct purpose" ([29]). A generalized investigation tool overlaps `work_through` more than today's debugging-scoped one (inference).

## Implications for Ultra Planning

1. **Keep the investigation description scoped to debugging and comparing approaches.** Add no research, fact-checking or decision language until a non-debugging cohort shows a paired gain. Basis: zero recorded investigation calls (README), the 12.19:1 description effect (Finding 6), and the overlap warning ([29]).
2. **First measure whether the investigation tool helps debugging at all.** Run the debugging cohort with a prompted-use Condition that asks for an Investigation, as ADR 0002 already requires. The 71 against 63 result came from `work_through` only. Basis: README, ADR 0002.
3. **Add a non-debugging "evidence" cohort.** About 40 task pairs, 2 trials per Condition, matching the existing cohorts:
   - 20 MuSiQue-Full items, half answerable and half unanswerable contrasts, with all paragraphs in the prompt and IDs on each paragraph.
   - 20 HoVer 3-4 hop claims, with gold documents mixed among distractors.
   - Answer JSON `{"answer" | "label", "support": [paragraphIds]}`. A new `evidence-support-v1` grader marks a trial correct only when the normalized answer or label matches and `support` covers every gold supporting paragraph. This mirrors `debugging-diagnosis-v1`, which needs both cause and Observation. Report answer-only accuracy, support precision and recall, investigation call rate, and tokens separately.
   - Conditions: no MCP, Ultra Planning available, and Ultra Planning with a prompt asking for an Investigation. Basis: Findings 4 and 5. Prefer contrast items over HotpotQA and FEVER, which are likely memorized (inference).
4. **Fact-checking and multi-hop QA fit the data model unchanged.** The claim or question goes in `open`. Each hop is a Check with `claim` (the sub-claim), `source` (paragraph ID) and `outcome`. A Branch holds a rival reading. The Conclusion's `finding` holds the verdict, with `observationIds` and `openQuestions` for missing evidence. Data analysis also fits: a Probe is a query or script run, and `comparison.conditions` already records run conditions. Basis: Findings 4 and 5, `src/mcp/investigation.ts`.
5. **Hypothesis comparison and decisions need named schema changes. Add them only if Implication 3 shows a gain.**
   - `observation.bearing: { branchId, stance: "supports" | "refutes" | "neutral" }[]`. ACH's matrix and HEP's evidence direction both relate one item of evidence to several hypotheses. Today an Observation lives on one Branch and has no stance.
   - `branch.status: "open" | "supported" | "refuted" | "dormant"`, set by an action that must cite Observations, following HEP's gated transitions.
   - `conclusion.selectedBranchId` or `conclusion.verdict` (an enum the caller defines at `open`), so a grader and a deterministic Nudge can read the choice.
   - For decisions, options map to Branches. Criteria and weights stay in Thought text for now. That keeps the schema small, and HypoArena shows imposed procedure can hurt strong models (Finding 3).
6. **Consider one deterministic Nudge for one-sided Conclusions.** If a Conclusion cites Observations from only one Branch while another Branch has unrefuted Observations, say so. This needs no judgment and targets one-sidedness (54.67% to 94.8% in DeepTRACE). It depends on the `bearing` field in Implication 5 to be precise (inference).
7. **Do not add Nudges that push for more evidence or more Probes.** Attributed-fact support falls as search depth rises ([12]). In fact-checking, judgement is the bottleneck, not retrieval ([13]). Over-verification is already a known cost (RS §3.5).
8. **Do not build ToT or GoT search into the server.** It needs independent samples and a scorer. The server has no LLM, which is the same reason RS gives for self-consistency. Basis: Finding 1.
9. **Expect token growth if the tool is used for long research.** Every reply adds to the context, while the systems that gained (ReTree, context editing) bounded it. If research use grows, return compact Branch summaries by default and keep full history behind `history`. Basis: Finding 2 (inference).
10. **Keep `provenance: "caller_reported"` and say so in any research-facing docs.** Attribution failure is the leading research-agent defect (Finding 4). A Conclusion that cites Observation IDs proves the citation is internally consistent. It does not prove the source supports the claim (ADR 0003).

## Open questions

- Does any current model choose `investigation` unprompted on a non-debugging task? No data exists. The Luna run had none even on debugging.
- When the tool is used, does recording Checks improve the support-recall part of the grade, or only the answer? No study isolates this for a model-maintained ledger.
- Does a `bearing` field reduce one-sided Conclusions, or does it add the scoring inconsistency Dhami et al. saw in people using ACH?
- Do top models regress under the investigation protocol, as Claude Opus 4.6 did under HypoArena's skills? The cohort should include one strong Reasoning model as a Regression check.
- Is there a decision benchmark with deterministic, text-only answer keys that fits the runner? DeLLMa needs its keys checked.
- How much of ReTree's gain survives with a model that is prompted, not trained, and with the tree in the same context? The paper does not say whether its agent was trained.

## Sources

1. Ultra Planning README, evaluation results section (in-repo). [README.md](../../README.md)
2. "Tool Preferences in Agentic LLMs are Unreliable", arXiv:2505.18135 (2025), Tables 3-11. https://arxiv.org/abs/2505.18135
3. Yao et al., "Tree of Thoughts", NeurIPS 2023, arXiv:2305.10601. https://arxiv.org/abs/2305.10601
4. Besta et al., "Graph of Thoughts", AAAI 2024, arXiv:2308.09687. https://arxiv.org/abs/2308.09687
5. Shinn et al., "Reflexion", NeurIPS 2023, arXiv:2303.11366, Table 5. https://arxiv.org/abs/2303.11366
6. Huang et al., "Automated Hypothesis Validation with Agentic Sequential Falsifications" (POPPER), arXiv:2502.09858 (2025). https://arxiv.org/abs/2502.09858
7. "ReTree: Self-Correcting Long-Horizon Search Agents via Tree-Structured Memory", arXiv:2608.10676 (2026), Table 1. https://arxiv.org/abs/2608.10676
8. Anthropic, "Managing context on the Claude Developer Platform" (2025-09-29). https://claude.com/blog/context-management
9. Dhami, Belton and Mandel, "The 'analysis of competing hypotheses' in intelligence analysis", Applied Cognitive Psychology 33(6), 2019, doi:10.1002/acp.3550 (abstract). https://doi.org/10.1002/acp.3550
10. "Before the Action: Benchmarking LLMs on Prospective Hypothesis Discovery" (HypoArena), arXiv:2607.15766 (2026), Table 7. https://arxiv.org/abs/2607.15766
11. Venkit et al., "DeepTRACE: Auditing Deep Research AI Systems for Tracking Reliability Across Citations and Evidence", ICLR 2026, arXiv:2509.04499, Table 1. https://arxiv.org/abs/2509.04499
12. "Cited but Not Verified: Parsing and Evaluating Source Attribution in LLM Deep Research Agents", arXiv:2605.06635 (2026), Tables 1-3. https://arxiv.org/abs/2605.06635
13. "Where Do Fact-Checking Errors Arise? Separating Retrieval, Search Control and Judgement in Evidence-Grounded Verification", arXiv:2611.29697 (2026). https://arxiv.org/abs/2611.29697
14. Anthropic Engineering, "How we built our multi-agent research system" (2025). https://www.anthropic.com/engineering/multi-agent-research-system
15. Kang, Teh and Lee, "LinTree: Improving LLM Reasoning with Explicitly Structured Search Histories", arXiv:2605.31492 (2026). https://arxiv.org/abs/2605.31492
16. Heuer, *Psychology of Intelligence Analysis*, CIA Center for the Study of Intelligence, 1999, chapter 8 (mirror of the former cia.gov page). http://all.net/journal/deception/ciabook2/www.cia.gov/csi/books/19104/art11.html
17. "Toward Auditable AI Scientists: A Hypothesis Evolution Protocol for LLM Agents", arXiv:2607.09195 (2026). https://arxiv.org/abs/2607.09195
18. "Who is the Agent to Blame? Localizing Faithfulness and Citation Mistakes in Agentic Deep Research", arXiv:2608.24306 (2026). https://arxiv.org/abs/2608.24306
19. Wu et al., "How well do LLMs cite relevant medical references?", arXiv:2402.02008 (2024); published as SourceCheckup in Nature Communications 16:3615 (2025). https://arxiv.org/abs/2402.02008
20. Trivedi et al., "MuSiQue: Multihop Questions via Single-hop Question Composition", TACL 2022, arXiv:2108.00573. https://arxiv.org/abs/2108.00573
21. Jiang et al., "HoVer: A Dataset for Many-Hop Fact Extraction and Claim Verification", Findings of EMNLP 2020, arXiv:2011.03088; metric definition at https://hover-nlp.github.io/. https://arxiv.org/abs/2011.03088
22. Schlichtkrull et al., "AVeriTeC", NeurIPS 2023 Datasets and Benchmarks, arXiv:2305.13117; 2025 shared task overview, FEVER 2025, doi:10.18653/v1/2025.fever-1.15. https://arxiv.org/abs/2305.13117 and https://aclanthology.org/2025.fever-1.15/
23. Krishna et al., "Fact, Fetch, and Reason" (FRAMES), arXiv:2409.12941 (2024), Table 3. https://arxiv.org/abs/2409.12941
24. Wei et al., "BrowseComp", arXiv:2504.12516 (2025), Table 3. https://arxiv.org/abs/2504.12516
25. "BrowseComp-Plus: A More Fair and Transparent Evaluation Benchmark of Deep-Research Agent", arXiv:2508.06600 (2025), Tables 1-3. https://arxiv.org/abs/2508.06600
26. Liu et al., "DeLLMa: Decision Making Under Uncertainty with Large Language Models", arXiv:2402.02392 (abstract only). https://arxiv.org/abs/2402.02392
27. Ross et al., "When2Call", NAACL 2025, arXiv:2504.18851, Tables 3-4. https://arxiv.org/abs/2504.18851
28. Qian et al., "SMART: Self-Aware Agent for Tool Overuse Mitigation", arXiv:2502.11435 (2025). https://arxiv.org/abs/2502.11435
29. Anthropic Engineering, "Writing effective tools for agents: with agents" (2025). https://www.anthropic.com/engineering/writing-tools-for-agents
