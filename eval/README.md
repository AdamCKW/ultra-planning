# Evaluation harness

The harness runs each task with the same system prompt and task prompt under `no-mcp`, `baseline`, and `ultrathinking`. Tool selection is `auto`; each task/Condition/repeat gets a new MCP stdio process. Runs are sequential so one durable ledger can reserve costs before model requests.

## Deterministic local path

Run the mechanics fixture without API credentials or model calls:

```sh
pnpm eval -- --config eval/fixtures/run.json --fixture
```

The fixture writes `eval/fixtures/out/fixture-results.jsonl`, a manifest beside it, a summary beside it, and a durable ledger under `eval/fixtures/out/`. The fixture Baseline implements the pinned tool name and required input fields so the harness can exercise tool calling. It does not run or reproduce `@modelcontextprotocol/server-sequential-thinking@2.0.0`; its results verify harness mechanics only and are not Baseline behavior or benchmark scores. The Chronovex MCP fixture server returns a deterministic marked Nudge to exercise that telemetry path.

The local checks cover all Conditions, repeats, successful and incorrect answers, provider failure, the 25-step cap, estimate reservation and budget exhaustion, tool counts, check transitions, Nudge counts, step usage, durable spend carry-over and manifest/results writing. They make no paid provider requests.

The [evidence cohort](evidence/README.md) prepares a pinned 40-task MuSiQue-Full and HoVer dataset and reports answer-only accuracy, citation support precision and recall, investigation call rate, and tokens. Preparation makes no model requests.

## Answer revision experiment

The [Luna planning comparison](luna/README.md) provides a larger paired `no-mcp` and `ultrathinking` corpus. The answer revision experiment below measures the extra revision conditions.

The [GPT-6 Luna run configuration](revision/run.luna.json) compares four Conditions on the same [scenario file](revision/tasks.jsonl).

| Condition                   | Behavior after the first answer                                                                                                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-mcp`                    | Grade the first answer. The model receives no MCP tool definitions in this Condition.                                                                                                                      |
| `ultrathinking`             | Grade the first answer.                                                                                                                                                                                    |
| `ultrathinking-revision`    | Give the model one more request if its answer violates a declared integer constraint. Include the violation in the request. Keep the first answer if the replacement fails the check or cannot be checked. |
| `ultrathinking-second-pass` | Give the model one more request to reconsider the first answer without check feedback.                                                                                                                     |

Use `no-mcp` as the control for measuring the effect of offering Chronovex MCP. Pair results by task, model slot, and repeat. Check the tool-call records separately for evidence that the model used the MCP server. See the [recorded Luna comparison](../docs/research/luna-revision-eval.md).

Derive each `revisionCheck` from the task prompt. An `integer-constraints` check accepts optional inclusive `minimum` and `maximum` bounds and an optional positive `multipleOf`. Passing a check can leave the answer incorrect. The grader uses the answer key after the revision decision.

Both extra passes share the run's step limit, and each uses one model request without tools. API runs also charge the extra pass to the same spend ledger. The result's `revision` field records the first answer, the outcome, and the correctness transition when both answers were graded. Use the per-step token counts and `wallTimeMs` to compare resource use. The ungated Condition measures ordinary reconsideration, so it may make more requests across the same tasks.

Run locally to use your ChatGPT plan. Build the MCP server and start the eval. If Chronovex MCP needs to connect your account, follow the browser link to authorize it.

```sh
pnpm build
pnpm eval -- --config eval/revision/run.luna.json --chatgpt-plan
```

The configuration requests GPT-6 Luna with reasoning effort set to `none` and Standard processing. The runner verifies that Luna appears in your connected account's model list before dispatching an eval request. It uses the plan's allowance and records token usage where available. The preview has no per-request output cap. The local `maxSteps` still limits model requests per task and Condition. A provider policy block records a failed trial and skips the remaining trials for that task; any other failed trial stops the run without saving the failed row, so `--resume` retries it. Read the [ChatGPT plan usage research](../docs/research/chatgpt-subscription-evals.md) for eligibility, consent, and CI restrictions.

Chronovex MCP reuses the authorized account across runs. It stores the session under `chronovex-mcp/siwc` in the owner's local configuration directory and renews access as needed. It sends task prompts and any tool results for those tasks to OpenAI. Run results contain the prompts and answers and stay in the configured output directory. Manage plan usage or revoke access in [ChatGPT settings](https://chatgpt.com/settings/usage). See the [OpenAI privacy policy](https://openai.com/policies/privacy-policy/).

## Live run

Create a JSON config and JSONL task file, then invoke the CLI explicitly with `--execute`. The flag prevents an ordinary config from making model calls by accident. Provider credentials are read from environment variables; config values should contain only the variable name in `credentialEnv`.

Config sketch:

```json
{
  "version": 1,
  "runId": "pilot-2026-11-06-a",
  "phase": "pilot",
  "systemPrompt": "Solve the task and give a concise answer. Use tools only when useful.",
  "conditions": ["no-mcp", "baseline", "ultrathinking"],
  "models": [
    {
      "id": "api-haiku",
      "provider": "anthropic",
      "model": "<provider-model-id>",
      "credentialEnv": "ANTHROPIC_API_KEY",
      "inputUsdPerMillion": 1,
      "outputUsdPerMillion": 1,
      "maxOutputTokens": 2048,
      "repeats": 2
    }
  ],
  "taskFile": "./tasks.jsonl",
  "maxSteps": 25,
  "budgetLimitUsd": 9.5,
  "baselineServer": {
    "package": "@modelcontextprotocol/server-sequential-thinking",
    "version": "2.0.0",
    "command": "pnpm",
    "args": ["dlx", "--yes", "@modelcontextprotocol/server-sequential-thinking@2.0.0"]
  },
  "ultrathinkingServer": {
    "command": "node",
    "args": ["dist/index.js"]
  },
  "ledgerPath": "./out/budget-ledger.json",
  "resultsPath": "./out/pilot-results.jsonl"
}
```

The `inputUsdPerMillion` and `outputUsdPerMillion` values must be replaced with current prices before a real run. The task file has one object per line with `id`, `category`, `prompt`, and `expectedAnswer`:

```jsonl
{
  "id": "math-001",
  "category": "math",
  "prompt": "What is 2 + 2? Give the answer as an integer.",
  "expectedAnswer": "4"
}
```

Paths in the config are relative to the config file. A run manifest records the resolved config, the config file SHA-256, the task file SHA-256, task count, commit, and pinned Baseline package/version. Server environment values are omitted. Provider options are retained for reproducibility, with secret-shaped keys such as authorization, API keys, credentials, passwords and access tokens replaced by `[REDACTED]`; use environment variable names in `credentialEnv` for model credentials. Each result is one JSON object per line. The summary JSON reports completed/failed/incorrect results, tool-call rate, accuracy conditional on tool use, check transitions, marked Nudges, Thought count, token totals, spend, and remaining reservations.

`--resume` requires the manifest, including `integrationCommit`, to match the checked-out revision that created the results. Resume with that original revision and config; use a new results path for a run from changed code. This keeps rows from different code revisions out of one result file. Use the recorded revision to replay older files. The current format requires explicit telemetry on every row and request.

Each result row records the total o200k token count of tool definitions sent across its requests and a SHA-256 of their ordered per-request hashes. Each step names the source of the count and hash, such as the provider request or the MCP catalog used in fixtures. A request without tools records zero and the hash of `[]`. Counts and hashes are null when unavailable. Rows and steps also record the number of MCP results with `isError: true`.

Task rows may set a deterministic `graderId` and `graderData`. The runner applies that grader before persisting the row, writes `gradingStatus`/`gradingError`, uses the same grader for both answers in a `check` transition, and recomputes the summary from the graded rows. Unsupported or unavailable grading produces `correct: null`; it is not counted as a wrong answer.

## Corpus artifacts and provenance

No benchmark prompts, answers, or code tests are bundled in this repository. Keep normalized candidate JSONL artifacts in a local directory outside the repository and pass their paths to `readCorpusCandidates`. Each artifact declaration includes a full 40-character upstream commit, the SHA-256 of the artifact bytes, the catalogued license and attribution, and an explicit rights confirmation when the source requires one. The loader hashes the actual bytes before parsing rows, checks the metadata against the source catalog, and rejects any task whose category differs from its source category. `referenceCandidateCount` values in the catalog are source-size references; candidate files can contain subsets for pilot selection.

Normalized rows have this shape; the values here are synthetic fixtures, not benchmark data:

```jsonl
{
  "id": "fixture-01",
  "sourceTaskId": "source-001",
  "category": "math",
  "prompt": "Synthetic prompt",
  "expectedAnswer": "4",
  "graderId": "numeric-exact-v1"
}
```

`graderData` holds task-specific checker inputs such as synthetic meeting constraints or code test cases. The frozen manifest records task IDs, prompt/answer hashes, source revisions and artifact hashes, license/attribution, grader IDs and evaluator revisions, per-slot task assignments, repeat counts, pilot/tuning run IDs, and the exact statistical policy. GSM8K-Platinum requires both the original GSM8K MIT license/attribution and the annotation CC BY-SA 4.0 license/attribution. BBEH and NATURAL PLAN are CC BY 4.0; GSM8K is MIT. OTB is research/noncommercial and requires explicit rights confirmation. AIME, HMMT, and LiveCodeBench content remain external unless rights to the original contest material are confirmed.

Prepare the candidate inventory and frozen manifest with functions in `eval/analysis/corpus.ts` and `eval/analysis/scoring.ts`. Use `readCorpusCandidates`, then `selectPilotFilteredTasks` with one pilot run ID and model slot. Use `selectLocalMathSubstitutionTasks` for the verified or revised GSM8K-Platinum slice. Use `selectEasyTasks` for 40 GSM8K test items.

Pilot filtering requires exactly two no-MCP pilot results per task and keeps tasks with mixed outcomes. The deterministic hash order freezes 40 tasks per scored category. API and local non-reasoning slots use K=2. Reasoning slots use K=1. The two non-reasoning API slots use K=1 for easy tasks.

The frozen-analysis report retains its manifest-pinned easy-task gate: at most 20% tool use, a median token ratio no greater than 1.5, and no accuracy drop. The Luna report uses the separately preregistered absolute overhead budget in [its protocol-change note](luna/protocol-change-2026-12-10.md). The Luna report also shows no-call input-token overhead, calling-trial total-token overhead, and cache-adjusted token overhead by paired task.

## Graders and code isolation

`exact-answer-v1`, `numeric-exact-v1`, and `aime-integer-v1` support normalized exact answers, rational numeric forms, and AIME's integer range. Unsupported symbolic forms, including HMMT expressions outside the supported rational forms, are ungraded. `bbeh-match-v1` is a faithful port of Google DeepMind's official `bbeh/evaluate.py` at commit [`80d12ca916b7158f22293fcf3144f4d3d854d4be`](https://github.com/google-deepmind/bbeh/blob/80d12ca916b7158f22293fcf3144f4d3d854d4be/bbeh/evaluate.py), licensed Apache-2.0; the BBEH benchmark data is CC BY 4.0. NATURAL PLAN calendar grading compares the parsed day/start/end slot exactly, which can reject a valid alternative. Meeting grading checks supplied route, time-window, travel, duration, conflict, and target-count constraints; recheck source labels before freezing.

The code grader supports only Python 3 source on a pinned image digest. It strips one outer `python`/`py` Markdown fence, runs each test in a fresh unprivileged Docker container with no network, credentials, project/home mounts, or writable host mounts, and applies CPU, memory, process, time, and output limits. The candidate source directory is read-only and accessible to the container's unprivileged UID; the container receives only that source mount and a bounded temporary filesystem. Timeout/output overflow triggers container kill/removal through a cidfile. Docker daemon/socket, image, signal, and runtime failures are ungraded; candidate code is never run in the host process or shell. If Docker isolation is unavailable there is no host-execution fallback.

The exact-output contract compares `stdout.trim()` with `expectedOutput.trim()`: surrounding whitespace is ignored and internal characters/whitespace must match. The official LiveCodeBench reliability guard is not a sandbox. This checker does not include LiveCodeBench's official per-problem checkers or all required languages, so it does not claim full LiveCodeBench v6 coverage; unsupported languages and checker formats must remain ungraded.

## Frozen report

Run `pnpm eval:report -- --config analysis.json` after scored and easy result files exist. The JSON config points to the frozen manifest, local source artifact declarations, the run manifests emitted by `pnpm eval`, scored/easy JSONL results, and output paths. The report command re-hashes source artifacts, verifies the frozen manifest SHA, checks each frozen task against the reloaded source bytes and grader metadata, checks every result row's prompt/answer/category and model-slot assignment, and requires the run manifests' IDs, phases, slots, and repeats to match the frozen policy. It then grades rows again, writes those rows and a summary, and produces the report.

The report contains per-slot one-sided superiority and non-inferiority results, paired-task-cluster 95% confidence intervals by category, and descriptive-only Baseline comparisons. Missing, failed, ungraded, and duplicate outcomes remain separate and make the affected paired claim inconclusive. The overall decision is `success`, `regression`, or `inconclusive`; category and Baseline results do not change it. Pilot and tuning run IDs cannot be reused as scored or easy evidence. The pilot-derived non-inferiority margin uses one-sided alpha 0.05 and 80% power, is capped at 10 percentage points, and is frozen with the report manifest.

## Budget accounting

The JSON ledger is shared across phases when they use the same `ledgerPath`, so pilot, tuning, hint and scored runs draw from one cumulative limit. The limit cannot exceed $9.50 and a later run cannot raise a ledger's stored limit. Before every model request the harness serializes the prompt and conversation history together with the complete MCP tool metadata and input schemas, counts UTF-8 bytes, adds 2,048 tokens for framing and hidden metadata, then reserves that estimate plus the configured maximum output tokens. Counting one token per serialized byte is intentionally conservative for ordinary text and avoids character-based undercounting for multilingual text and code. It sets SDK retries to zero. The ledger is locked while a run is active and persisted after each reservation and settlement.

When the provider returns token usage, the harness charges those input and output tokens at the configured per-million rates. Cached tokens are included at the input rate. Non-local model slots must configure positive input and output prices; a local OpenAI-compatible endpoint may use zero prices. If usage is absent, the request estimate remains charged. Provider billing can exceed the estimate due to hidden/provider-specific accounting or differences between serialized bytes and the provider tokenizer; a dispatched request cannot be canceled or its charge undone. Settlement persists observed spend and stops the evaluation immediately if it exceeds the configured limit, preventing later requests. The configured limit is therefore a pre-dispatch estimate guard with an observed-overrun stop, not a strict invoice cap for a single request. A crash leaves its reservation in the ledger to avoid silently reusing that budget; inspect and reconcile the ledger before manually removing any abandoned reservation. Do not delete the ledger between phases if they must share the cap.

Each result distinguishes an incorrect completed answer from a failed request, a no-answer stop, a step-limit stop and budget exhaustion. Per-step token usage, tool calls, tool-definition telemetry, `isError` result counts, estimates, observed cost and marked Nudges are retained for review. The Luna comparison reports per-Condition Thought p50, p90 and maximum counts, along with per-Condition `isError` counts.
