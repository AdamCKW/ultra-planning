# Benchmarks for Luna with reasoning set to none

I recommend a larger, paired suite built around **BBEH Mini, NATURAL PLAN Meeting Planning, seeded constraint problems, and evidence-backed debugging**. Add **IFBench** as a public instruction-following check. Use **When2Call** and **BFCL** to diagnose tool selection and transport. The AA headline suites help identify blind spots, but many measure a different system or rely on private data and specialist grading. [AA methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking) · [Existing corpus rules](../../eval/README.md)

The last Luna run was a useful smoke test. With no MCP and with Ultra Planning available, Luna solved the same eight of 14 tasks and made zero MCP calls. Six no-MCP misses argue against a ceiling across the whole set. Fourteen tasks and zero calls tell us little about how Luna uses planning support. A larger suite needs both difficulty and opportunities for the tool to help. [Recorded Luna run](luna-revision-eval.md)

## Artificial Analysis catalog

Scope checked on November 25, 2026. This covers every named evaluation on AA's public **AI Model Evaluations** directory, plus the Decision, Endpoint Accuracy, and Coding Agent methodology pages. The directory lists 40 individual evaluations, including legacy editions. The Intelligence Index is a composite. Current methodology is v5.0.2, while some model pages still cite older versions. Media arenas, serving-speed tests, and unpublished internal datasets are outside this inventory. The fit labels below are judgments about the current text-only Ultra Planning runner. Public access and reuse rights are separate. [AA evaluation directory](https://artificialanalysis.ai/evaluations/) · [AA benchmarking methodology](https://artificialanalysis.ai/methodology)

### Current Intelligence Index constituents

| Evaluation | Format and access | Fit for this project |
| --- | --- | --- |
| [AA-Briefcase v1.1](https://artificialanalysis.ai/evaluations/aa-briefcase) | Private knowledge-work tasks with files and rubric or pairwise judging. AA publishes [Briefcase Lite](https://huggingface.co/datasets/ArtificialAnalysis/AA-Briefcase-Lite) examples. | Study the workflows. A reproduction would need a file and artifact host. |
| [AutomationBench-AA](https://artificialanalysis.ai/evaluations/automationbench-aa) | Private SaaS simulation. Grading checks task objectives and guardrails. | Use state-based grading as a design pattern. |
| [GDP.pdf](https://artificialanalysis.ai/evaluations/gdp-pdf) | Source PDFs, free-form answers, and criteria judged by a model. AA includes document modalities depending on the endpoint. | Separate document lane. It combines evidence extraction, reasoning, and grading. |
| [FrontierCode-AA 2.0](https://artificialanalysis.ai/evaluations/frontiercode-2-0) | Private repository change tasks. Tests and rubric assess whether the change is mergeable. | Reproduction blocked by task access. Use benign repository tasks with pinned tests for comparable coverage. |
| [Terminal-Bench 4.1](https://artificialanalysis.ai/evaluations/terminalbench-4-1) | 66 tasks shared with 4.0. Version 4.1 updates verifiers. Requires a terminal agent and task environments. | Separate agent lane. Hold the host and task-specific tools fixed and vary only Ultra Planning. |
| [Terminal-Bench-Science 0.1](https://artificialanalysis.ai/evaluations/terminal-bench-science) | 70 science workflows executed and tested in task-specific terminal environments. | Specialist agent lane. Domain tooling drives a substantial part of difficulty. |
| [CritPt v2](https://artificialanalysis.ai/evaluations/critpt-v2) | Research physics with code execution. The index selects 40 of 70 tasks using a private roster. AA describes approval for access to official grading. | Defer. Expert prerequisites, the private roster, and grader access limit reproduction. |
| [AA-Omniscience v1.1](https://artificialanalysis.ai/evaluations/omniscience) | Private factual recall and hallucination evaluation. | Study abstention separately from planning. |
| [HLE-Diamond](https://artificialanalysis.ai/evaluations/hle-diamond) | Public [MIT-tagged dataset](https://huggingface.co/datasets/cais/hle-diamond). It labels 500 reasoning and 500 knowledge items and includes images. AA uses model-based answer checking. | Pilot text-only reasoning items with verifiable keys as a separately named slice. Watch for a floor. |

AA's composite also weights unlike metrics across domains. Its public Luna page reports a lower headline score for the non-reasoning variant than the max variant. That establishes that the AA suite is demanding under the published setup. It gives no project-specific estimate for Luna with Ultra Planning. [Intelligence methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking) · [AA Luna results](https://artificialanalysis.ai/models/gpt-6-luna)

### Other current directory entries

| Evaluation | What it measures and how it fits |
| --- | --- |
| [AA-3D](https://artificialanalysis.ai/evaluations/aa-3d) | Agent-built 3D scenes and preference voting. Needs a rendering and judging workflow. |
| [APEX-Agents-AA](https://artificialanalysis.ai/evaluations/apex-agents-aa) | Multi-app professional work. Consider for a later agent comparison with identical application tools. |
| [AA-AnalystAgent](https://artificialanalysis.ai/evaluations/aa-analyst-agent) | Private spreadsheet and document analysis. Useful design reference for numerically verifiable evidence synthesis. |
| [Harvey LAB-AA v1.1](https://artificialanalysis.ai/evaluations/harvey-lab-aa) | Private legal deliverables and source-grounded rubric grading. Specialist lane. |
| [EnterpriseOps-Gym-AA](https://artificialanalysis.ai/evaluations/enterprise-ops-gym-aa) | Stateful enterprise tasks graded against database state. Strong design reference for a fixed app-tool environment. |
| [AA-PersonalityBench](https://artificialanalysis.ai/evaluations/aa-personalitybench) | Communication traits and style. Exclude from an answer-quality comparison. |
| [GPQA Diamond](https://artificialanalysis.ai/evaluations/gpqa-diamond) | Expert science multiple choice. A compact domain control after gating and license checks. Domain knowledge can dominate. |
| [ITBench-AA](https://artificialanalysis.ai/evaluations/itbench-aa) | Offline incident diagnosis. Strong precedent for evidence-backed root-cause tasks. Use benign cases with independently reproducible evidence. |
| [MMMU-Pro](https://artificialanalysis.ai/evaluations/mmmu-pro) | Multimodal expert questions. Needs an image-capable eval path and a separately named comparison. |
| [IFBench](https://artificialanalysis.ai/evaluations/ifbench) | Verifiable instruction following. Add a public slice using the upstream checker. The [upstream repo](https://github.com/allenai/IFBench) lists Apache-2.0 code and ODC-BY-1.0 data, with separate terms for some generated outputs. |
| [MLCR-AA](https://artificialanalysis.ai/evaluations/mlcr-aa) | Long medical-record synthesis. The [AA methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking) links a public upstream release. Defer to a domain and long-context lane. |
| [Code2Video-AA](https://artificialanalysis.ai/evaluations/code2video-aa) | Product-video briefs and generated HTML deliverables. Needs an artifact and rendering workflow. |
| [HealthBench and HealthBench Professional](https://artificialanalysis.ai/evaluations/healthbench) | AA reports both health-dialogue suites on one page. Expert rubrics and model-based grading put them in a specialist lane. |
| [VIALS-AA](https://artificialanalysis.ai/evaluations/vials-aa) | Scientific image interpretation. Requires multimodal input and domain grading. |
| [MKA](https://artificialanalysis.ai/evaluations/mka) | Private multimodal files and professional deliverables. Requires a document and artifact host. |

### Legacy directory entries and versions

| Evaluation | What it measures and how it fits |
| --- | --- |
| [GDPval-AA v2.1](https://artificialanalysis.ai/evaluations/gdpval-aa) | Agentic professional deliverables assessed by rubric and preference. Study workflow design. |
| [τ³-Banking](https://artificialanalysis.ai/evaluations/tau3-banking) | Knowledge search and multi-turn customer support. Hold tools and user simulation identical for any Ultra Planning comparison. |
| [Terminal-Bench 2.1](https://artificialanalysis.ai/evaluations/terminalbench-2-1) | Older terminal tasks with revised environments and checks. Treat it as a separate snapshot from 4.1. |
| [Terminal-Bench 4.0](https://artificialanalysis.ai/evaluations/terminalbench-4-0) | Same task roster as 4.1 with earlier verifiers. Use 4.1 for any new matching comparison. |
| [FrontierCode 1.1](https://artificialanalysis.ai/evaluations/frontiercode) | Earlier private repository-change suite. Retain as historical context. |
| [AA-LCR v1.1](https://artificialanalysis.ai/evaluations/artificial-analysis-long-context-reasoning) | 100 multi-document questions, with AA's model-based equivalence grader. Good separate long-context slice. The [dataset card](https://huggingface.co/datasets/ArtificialAnalysis/AA-LCR) licenses the questions under Apache-2.0 and leaves source document rights with their respective holders. |
| [SciCode](https://artificialanalysis.ai/evaluations/scicode) | Scientific programming subproblems with tests. AA marks its evaluation under review. Defer to a specialist execution lane. |
| [Humanity's Last Exam](https://artificialanalysis.ai/evaluations/humanitys-last-exam) | Original expert QA. Use Diamond for a new public subset and identify the exact release. |
| [CritPt](https://artificialanalysis.ai/evaluations/critpt) | Original research physics challenges. Use v2 if official grading access is available for a specialist lane. |
| [Terminal-Bench Hard](https://artificialanalysis.ai/evaluations/terminalbench-hard) | Historical hard terminal subset. Separate runner and task environments. |
| [τ²-Bench Telecom](https://artificialanalysis.ai/evaluations/tau2-bench) | Interactive support where agent and user both take actions. Keep the simulator fixed in an integration study. |
| [MMLU-Pro](https://artificialanalysis.ai/evaluations/mmlu-pro) | Larger disciplinary multiple-choice set. Optional knowledge and reasoning control. |
| [LiveCodeBench](https://artificialanalysis.ai/evaluations/livecodebench) | Date-sliced contest coding with executable checks. Keep execution isolated and confirm contest-content rights before use. |
| [MATH-500](https://artificialanalysis.ai/evaluations/math-500) | Compact competition-math reference. Public exposure and symbolic grading limit its role as a sole target. |
| [AIME 2025](https://artificialanalysis.ai/evaluations/aime-2025) | Hard integer-answer contest problems. A 30-item set gives limited paired resolution. The repo requires confirmation of original contest rights. |
| [Global-MMLU-Lite](https://artificialanalysis.ai/evaluations/global-mmlu-lite) | Multilingual knowledge and reasoning. Separate language effects from an MCP effect. |

The [Intelligence Index history](https://artificialanalysis.ai/methodology/intelligence-benchmarking) also names AIME 2024 and prior versions of several listed tests. AA's [2024 report](https://artificialanalysis.ai/downloads/ai-review/2024/Artificial-Analysis-AI-Review-2024-Highlights.pdf) lists MMLU, GPQA Diamond, MATH-500, and HumanEval in the older Quality Index. Compare releases only with their own pinned tasks and scoring.

### AA's other language evaluation suites

| Suite | Named evaluations | Fit |
| --- | --- | --- |
| [Decision Index v2.1](https://artificialanalysis.ai/methodology/decision-index) | AA-Paperclip, EvalSafe-O*NET-AA, When2Call, AA-Omniscience-Decision v1.1, HLE-MultiChoice v1.1, AA-Symmetry v1.1. WildGuardTest is historical. | When2Call is the strongest diagnostic for whether a tool is appropriate. The other components cover document decisions, calibration, knowledge, consistency, and safety. |
| [Endpoint Accuracy Index v1.1](https://artificialanalysis.ai/methodology/endpoint-accuracy-index) | BFCL v4-500, HLE-250, AA-LCR-25. | BFCL verifies native tool-call forms and chains. HLE and LCR test difficult answers and context. The endpoint index compares hosting fidelity and its subsets have specialized weighting and repeats. |
| [Coding Agent Index v2.1](https://artificialanalysis.ai/methodology/coding-agents-benchmarking) | FrontierCode-AA 2.0, Terminal-Bench 4.1, SWE-Atlas-QnA-AA. History includes DeepSWE, SWE-Bench-Pro-Hard-AA, and earlier releases. | SWE-Atlas-QnA-AA is a repository reasoning candidate for a later read-only tool host. Keep the repo, allowed tools, and rubric fixed. |
| [Capability Indexes](https://artificialanalysis.ai/methodology/capability-indexes) and [Progress Index](https://artificialanalysis.ai/methodology/progress-index/) | Aggregations of domain capabilities and model results. | Use as context for coverage. The individual evaluations supply the tasks. |

NVIDIA's public [When2Call](https://huggingface.co/datasets/nvidia/When2Call) release is CC BY 4.0 and offers a multiple-choice test set. It distinguishes tool use, clarification, and answering directly. Score it as a diagnostic. Answering a tool-choice question and successfully invoking the real Ultra Planning MCP server are different measurements. The [public BFCL](https://gorilla.cs.berkeley.edu/leaderboard.html) checks native function calling and multi-turn tool use. Use its published harness and name any local subset explicitly.

## Other benchmark candidates

| Benchmark | What is available and how it grades | Use in the Luna eval |
| --- | --- | --- |
| [BBEH Mini](https://github.com/google-deepmind/bbeh) | 460 questions across 23 task types. Public answer matcher. CC BY 4.0 tasks and Apache-2.0 software. | Start here. Sample across constraint ordering, state tracking, and other locally gradable text tasks. Call a subset a subset. |
| [NATURAL PLAN](https://github.com/google-deepmind/natural-plan) | The [paper](https://arxiv.org/abs/2406.04520) describes 3,600 test examples across trip, meeting, and calendar tasks. Public inputs and scorers. CC BY 4.0 materials and Apache-2.0 software. | Start with Meeting Planning. Check route, time, travel, and participant constraints. Verify that distinct valid plans pass. Defer Trip and exact-slot calendar scoring until their answer contracts are checked. |
| [Reasoning Gym](https://github.com/open-thought/reasoning-gym) | Apache-2.0 code with seeded, configurable generators and local verifiers. Scorers can award partial credit. | Start here for fresh integer, graph, and scheduling problems at multiple difficulty levels. Pin the generator and seed. Specify when an answer passes. |
| [PlanBench](https://github.com/harshakokel/PlanBench) | Natural-language and PDDL planning tasks. MIT repository. Plans can be validated independently. Verify component terms for redistributed material. | Use if generated scheduling lacks depth. Report ordinary and renamed action domains separately. |
| [ZebraLogic](https://huggingface.co/datasets/WildEval/ZebraLogic) | Public grid and multiple-choice representations. Check reuse rights. Full grids are deterministically checkable. | A separate constraint-tracking slice. Count one observation per puzzle and stratify by grid size. |
| [MuSR](https://huggingface.co/datasets/TAUR-Lab/MuSR) | Narrative multi-step inference with answer choices. | Pilot the team-allocation split for planning with distracting information. Pin the data terms and answer parser. |
| [LiveBench](https://github.com/LiveBench/LiveBench) | Release-specific public slices with per-task objective graders. A public release can expose fewer tasks than the leaderboard describes. | Useful cross-check for reasoning and math. Pin the public roster and release-matched scorer before comparing. |
| [ARC-AGI-1](https://github.com/fchollet/ARC-AGI) and [ARC-AGI-2](https://github.com/arcprize/ARC-AGI-2) | Public grids and exact output checks with different published attempt limits. Apache-2.0 repositories. | Separate abstraction diagnostic. Grid serialization and low pass rates can dominate the planning signal. |
| [ARC-GEN](https://github.com/google/ARC-GEN) | Seeded grid generation across hundreds of families. A generated input-output pair still needs demonstrations to form a full episode. | Optional fresh abstraction checks. Group by rule family and verify terms for the generator and any hosted dataset separately. |
| [MathArena](https://matharena.ai/competitions) | Rolling contest and research math. SmallMath offers difficulty-banded integer-answer tasks. Original competition rights still matter. | A rights-cleared middle band is a better pilot than Apex alone. Keep public math exposure and exact-answer formatting visible. |
| [LongBench v2](https://longbench2.github.io/) | 503 multiple-choice questions with long contexts. The [dataset release](https://huggingface.co/datasets/zai-org/LongBench-v2) supplies labeled difficulty and length. | Consider short or medium multi-document tasks as a deterministic alternative to AA-LCR's judge. Keep context length fixed per pair. |
| [Inspect Evals](https://ukgovernmentbeis.github.io/inspect_evals/) | Reference implementations for many public benchmarks. | Use to cross-check loaders and graders. Match prompts and parsing to the intended variant before comparing numbers. |

## A larger comparison for Ultra Planning

The table proposes a project-specific 200-task cohort. The counts are design targets. BBEH and NATURAL PLAN already have entries in the corpus catalog. Seeded tasks and debugging need new candidates and validation before they can enter a frozen scored corpus. Keep the existing corpus's category rules intact. [Source catalog](../../eval/analysis/corpus.ts) · [Debugging fixture](../../eval/debugging/README.md)

| Target | Cases | What the slice should expose |
| --- | ---: | --- |
| BBEH Mini subset | 40 | Multi-step reasoning across several task families |
| NATURAL PLAN Meeting Planning | 40 | Travel, time windows, and alternative valid schedules |
| Seeded constraints | 40 | Known difficulty knobs and objective violations a revision gate can actually detect |
| Evidence-backed debugging | 40 | A plausible initial diagnosis with a safe reproducible check that can distinguish it from the real cause |
| Easy controls | 40 | Whether the tool stays quiet and avoids unnecessary requests on simple tasks |

1. Use a disjoint pilot to find task families with usable Luna accuracy and check the graders on independently validated answers. If the pilot is used to select mixed-outcome items, label the scored result as conditional on that selection. Freeze the scored IDs, source revisions, licenses, prompt hashes, and validator revisions before comparing.
2. Compare `no-mcp` with optional `ultrathinking` on the same tasks, model settings, answer contract, and available task-specific tools. Two repeats for each of 160 hard tasks and one for each of 40 easy tasks would make 720 trials across the two conditions. Multiple requests can occur inside each trial.
3. Report paired correctness with task-level uncertainty and actual MCP calls. Also report tool-definition and extra-turn token overhead, ungraded answers, and failures. The proposed count is a starting point. Use the pilot's paired disagreement rate and a meaningful effect size to size a more conclusive run. [Adding Error Bars to Evals](https://arxiv.org/abs/2411.00640)
4. Keep a small separate prompted-use diagnostic on a disjoint subset. It answers whether prompting Luna to use the tool changes the result. The optional-use comparison answers what users get when the tool is available. To test the revision gate, log its activation and grade the initial and final answers with an independent scorer. Give the gate only information derived from the task, such as stated constraints or independently produced observations.
5. Add IFBench and When2Call as separate diagnostics before expanding to agent, long-context, or specialist suites. A benchmark with private data, inaccessible graders, or a different tool host has an explicit adaptation cost. Treat any adapted result as a local comparison.

This research did not run a new model evaluation. Difficulty bands, hidden-test quality, and attainable sample sizes remain pilot questions.
