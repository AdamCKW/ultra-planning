# 07: Pilot, tune and report the budgeted evaluation

**What to build:** An evaluator receives a reproducible report of measured Non-reasoning improvement, Reasoning-model non-inferiority and easy-task overhead within the agreed budget.

**Blocked by:** 03: Nudge stable or repeated work; 06: Prepare the evaluation corpus and freeze scoring rules.

Status: needs-info

Source: [Ultrathinking v1 specification](../../better-thinking-mcp/spec.md).

- [ ] Verify actual model availability, thinking settings and prices before running; use the agreed provisional slots or obtain user selection for substitutions, and use securely configured evaluation credentials.
- [ ] Run the no-MCP pilot with K=2, select the agreed corpus and tune the soft cap on hard math/code within the shared budget; freeze task selection, threshold and analysis configuration before scored runs.
- [ ] Run three Conditions with K=2 for Non-reasoning API/local slots and K=1 for Reasoning slots; run the easy-task comparison with K=1.
- [ ] If pilot tool use is below roughly 20% for a Non-reasoning slot, run the separately reported hint variant only if the remaining budget permits.
- [ ] Report per-slot paired improvement/non-inferiority results, descriptive category intervals, Baseline/low-effort comparisons, tool-use telemetry, easy-task accuracy and median token ratio against the 1.5 target.
- [ ] Track all pilot, tuning, scored and optional spend under the $9.50 pre-dispatch estimate guard; stop on an observed overrun and report any single-request provider overrun and partial or inconclusive results.
- [ ] Include reproducibility metadata and limitations: no blanket Reasoning-model compatibility claim, unused-tool refusal risk remains untested, and no publication or hosting deployment is included.

## Implementation notes

The reproducible harness and frozen report path are available, but no real corpus or model calls have been run. Execution needs rights-cleared normalized task artifacts, credentials configured in the environment, and confirmation that the specification's $9.50 cap is authorized for paid API requests. Public provider documentation was checked on 2026-11-06: GPT-6 Luna (`gpt-6-luna`) supports `none` and `low` reasoning effort, and the Responses API supports function calling; standard short-context pricing is $0.10 input / $0.50 output per million tokens ([model docs](https://developers.openai.com/api/docs/models/gpt-6-luna), [pricing](https://developers.openai.com/api/docs/pricing)). Claude Haiku 5.5 (`claude-haiku-5-5`) uses adaptive thinking with an effort parameter; `thinking: disabled` is accepted at effort `high` or below. Pricing is $0.10 / $0.50 per MTok for prompts up to 100,000 tokens and $0.50 / $2.50 above that ([model docs](https://platform.claude.com/docs/en/models/haiku-5-5/overview), [thinking settings](https://platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting)). API/account availability and credentials still require authenticated preflight. No benchmark scores are claimed.
