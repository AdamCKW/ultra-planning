# 07: Pilot, tune and report the budgeted evaluation

**What to build:** An evaluator receives a reproducible report of measured Non-reasoning improvement, Reasoning-model non-inferiority and easy-task overhead within the agreed budget.

**Blocked by:** 06: Prepare the evaluation corpus and freeze scoring rules.

Status: needs-info

Source: [Evaluation workflow](../../../eval/README.md); [evaluation research](../../../research/cheap-eval.md).

- [ ] Verify actual model availability, thinking settings and prices before running; use the agreed provisional slots or obtain user selection for substitutions, and use securely configured evaluation credentials.
- [ ] Run the no-MCP pilot with K=2, select the agreed corpus and tune the soft cap on hard math/code within the shared budget; freeze task selection, threshold and analysis configuration before scored runs.
- [ ] Run three Conditions with K=2 for Non-reasoning API/local slots and K=1 for Reasoning slots; run the easy-task comparison with K=1.
- [ ] If pilot tool use is below roughly 20% for a Non-reasoning slot, run the separately reported hint variant only if the remaining budget permits.
- [ ] Report per-slot paired improvement/non-inferiority results, descriptive category intervals, Baseline/low-effort comparisons, tool-use telemetry, easy-task accuracy and median token ratio against the 1.5 target.
- [ ] Track all pilot, tuning, scored and optional spend under the $9.50 pre-dispatch estimate guard; stop on an observed overrun and report any single-request provider overrun and partial or inconclusive results.
- [ ] Include reproducibility metadata and limitations: no blanket Reasoning-model compatibility claim, unused-tool refusal risk remains untested, and no publication or hosting deployment is included.

## Implementation notes

The reproducible harness and frozen report path are available. A November 25, 2026 GPT-6 Luna run compared four Conditions across 14 tasks once each (56 trials), but Luna made no MCP calls and the results leave the effect of tool availability unresolved; see [the Luna revision report](../../../research/luna-revision-eval.md). This exploratory run does not complete the planned scored evaluation. That work still needs the rights-cleared corpus, authenticated provider preflight, and confirmation that the $9.50 cap is authorized for paid API requests. No benchmark success claim is established.
