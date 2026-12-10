# Luna planning comparison

This eval measures what happens when GPT-6 Luna can choose to use Ultra Planning MCP. Both Conditions get the same tasks, instructions, and eight-request limit per trial. `no-mcp` supplies no tool definitions. `ultrathinking` offers the real MCP server with automatic tool selection. Both Conditions use the operator's ChatGPT plan, reasoning effort `none`, and Standard processing.

| Category    | Tasks | Source or generator                                          | Repeats per Condition |
| ----------- | ----: | ------------------------------------------------------------ | --------------------: |
| Logic       |    40 | BBEH Mini subset                                             |                     2 |
| Planning    |    40 | NATURAL PLAN Meeting Planning subset                         |                     2 |
| Constraints |    40 | Seeded purchasing, routing, scheduling, and loading problems |                     2 |
| Debugging   |    40 | Original cases with deterministic observations               |                     2 |
| Easy        |    40 | GSM8K test subset                                            |                     1 |

The last request runs with tools disabled if the model reaches it. The paired corpus has 200 tasks and 720 trials. The run can send up to eight model requests per trial, depending on tool use. See the [benchmark inventory](../../docs/research/luna-benchmark-inventory.md) for the source selection rationale.

## Prepare the corpus

From the repository root, run:

```sh
node --import tsx eval/luna/prepare.ts
```

Preparation downloads pinned public sources into `tmp/luna-planning-v2/cache`. It checks the answer keys with the production graders and writes the task files, run configurations, and `corpus.json`. The manifest records source revisions, attribution, and SHA-256 hashes for the task files, configs, and grader. Preparation makes no model requests.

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

The report checks which prompts, task hashes, and model settings were used and regrades the saved answers. `comparison.json` records paired accuracy and approximate task-level 95% intervals for the hard cohort. The category breakdown is exploratory. When all task-level differences are identical, the report omits the interval and leaves the comparison inconclusive. If Luna makes zero MCP calls, the primary comparison measures the effect of tool availability. The prompted-use diagnostic provides separate evidence of what happens when Luna is asked to call the tool.

The easy cohort reports accuracy, the fraction of `ultrathinking` trials with tool calls, and the median paired token ratio. Its thresholds are at most 20% tool use, a median token ratio at most 1.5, and no accuracy drop. Missing, failed, duplicate, or ungraded outcomes make the affected claim inconclusive. A trial contributes a token total only when every request reports a total, or both input and output token counts; incomplete usage makes the token claim inconclusive. `comparison.json` reports usage by Condition and counts requests with reported token usage.

The 720 trials define an initial sample size. Luna's difficulty distribution, the rate of disagreement between its paired answers, and the size of any effect remain to be measured. All results describe this local selection and grading setup.
