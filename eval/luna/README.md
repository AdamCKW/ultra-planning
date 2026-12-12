# Luna planning comparison

This eval measures what happens when GPT-6 Luna can choose to use Chronovex MCP. All Conditions get the same tasks, instructions, and eight-request limit per trial. `no-mcp` supplies no MCP tools. `baseline` offers Sequential Thinking in the hard run. `ultrathinking` offers Chronovex with automatic tool selection. All Conditions use the operator's ChatGPT plan, reasoning effort `none`, and Standard processing.

| Category    | Tasks | Source or generator                                          | Repeats per Condition |
| ----------- | ----: | ------------------------------------------------------------ | --------------------: |
| Logic       |    40 | BBEH Mini subset                                             |                     2 |
| Planning    |    40 | NATURAL PLAN Meeting Planning subset                         |                     2 |
| Constraints |    40 | Seeded purchasing, routing, scheduling, and loading problems |                     2 |
| Debugging   |    40 | Task-owned JavaScript Probes executed by the host sandbox    |                     2 |
| Easy        |    40 | GSM8K test subset                                            |                     1 |

The last request runs with tools disabled if the model reaches it. The primary schedule contains 960 hard trials and 80 easy trials across 200 tasks. The run can send up to eight model requests per trial, depending on tool use. See the [benchmark inventory](../../docs/research/luna-benchmark-inventory.md) for the source selection rationale.

## Prepare the corpus

From the repository root, run:

```sh
node --import tsx eval/luna/prepare.ts
```

Preparation downloads pinned public sources into `tmp/luna-planning-v2/cache`. It checks the answer keys with the production graders and writes the task files, run configurations, and `corpus.json`. The manifest records source revisions, attribution, and SHA-256 hashes for the task files, configs, and grader. Preparation makes no model requests.

The hard run config pins the Node image used by the debugging Probes. Every Condition receives the same host `run_probe` tool, which accepts a Probe ID and runs only that task-owned Probe in the sandbox. Probe code stays out of the model prompt. A prompted Investigation run can reuse the debugging task file and sandbox config with a separate system prompt.

## Check tool use and run the paired comparison

Build the server and run the prompted-use diagnostic locally:

```sh
mkdir -p tmp/luna-planning-v2/server
cp package.json tmp/luna-planning-v2/server/
pnpm exec tsc -p tsconfig.build.json --outDir tmp/luna-planning-v2/server/dist
pnpm eval -- --config tmp/luna-planning-v2/prompted.run.json --chatgpt-plan
```

This diagnostic asks Luna to call the MCP server before answering 14 tasks from the earlier revision eval. Its tool-call count shows whether Luna invokes the server when asked. The primary comparison uses a separate corpus and leaves tool use discretionary. The diagnostic makes no claim about difficulty across the 200 primary tasks.

Run the two primary cohorts locally:

```sh
pnpm eval -- --config tmp/luna-planning-v2/hard.run.json --chatgpt-plan
pnpm eval -- --config tmp/luna-planning-v2/easy.run.json --chatgpt-plan
node --import tsx eval/luna/report.ts
```

The runner stores local results and token usage alongside each config. On a ChatGPT plan, a provider policy block records a failed trial and skips the remaining trials for that task. Saved policy-block rows restore that skip after an interruption or resume. Any other failed trial stops the run without saving the failed row, so `--resume` retries that same scheduled trial. Starting without `--resume` replaces the prior result file. For account setup and plan handling, see the [eval harness documentation](../README.md#answer-revision-experiment).

The report regrades saved answers and checks task prompts, task hashes, and model settings. In `comparison.json`, `hard` compares Ultra Planning with no MCP. `hardVsBaseline` compares Ultra Planning with the pinned Sequential Thinking server. Each interval treats a task as one unit and averages its two repeats. `hardOutcomesByCondition` reports correct, incorrect, ungraded, failed, budget-exhausted, step-limited, no-answer, missing, and duplicate trial counts.

The report calculates intervals from tasks with all repeats graded in both Conditions. If any task is incomplete, the report keeps the interval descriptive and marks the comparison inconclusive. If task differences have zero variance, the report omits the interval. For `hardVsBaseline`, the report marks superiority only when all pairs are complete and the two-sided 95% interval excludes zero. The category breakdown is exploratory. If Luna makes zero MCP calls, the primary comparison measures the effect of tool availability. The prompted-use diagnostic measures what happens when Luna is asked to call the tool.

The easy report includes accuracy, tool-call rate, and median paired no-call input-token overhead. The pass criteria are at most 20% tool use, no accuracy drop, and a median overhead no greater than 400 input tokens per no-call trial. The [2026-12-10 protocol change](protocol-change-2026-12-10.md) records this threshold.

Each expected pair must provide input tokens for every request and enough usage to derive its total. Missing, failed, duplicate, ungraded, or incomplete-usage pairs make the easy result inconclusive. The `comparison.json` field `easy.tokenCriterion` records the metric and ceiling.

Reports generated before 2026-12-10 remain historical under the previous median total-token ratio limit of 1.5. The new threshold does not regrade those results.

`comparison.json` reports Thought-count p50, p90 (nearest rank), and maximum. It also reports `isError` result counts by Condition and counts `run_probe` attempts rejected because their input was invalid or their Probe ID was not in that task's frozen Probe set. Rejected Probe attempts remain part of the recorded tool-call count. Its easy-token section gives mean and median paired input-token overhead for no-call trials. It gives mean paired total-token overhead for trials with a call and after subtracting provider-reported cached input tokens. Missing cache counts are treated as uncached. These values are token equivalents, not dollar costs. Missing rows or incomplete usage make the easy-token section inconclusive.

The 720 trials define an initial sample size. Luna's difficulty distribution, the rate of disagreement between its paired answers, and the size of any effect remain to be measured. All results describe this local selection and grading setup.
