# 06: Prepare the evaluation corpus and freeze scoring rules

**What to build:** An evaluator can select, grade and analyze the agreed task categories and easy tasks under explicit reproducible rules.

**Blocked by:** 05: Run a reproducible evaluation task across Conditions.

Status: needs-info

Source: [Ultrathinking v1 specification](../../better-thinking-mcp/spec.md).

- [ ] Prepare about 300 candidate tasks with provenance and license checks across competition math, BBEH mini logic, NATURAL PLAN calendar/meeting and hard LiveCodeBench v6; recheck planning labels.
- [x] Support selection of 160 mixed-outcome pilot-filtered tasks, 40 per category, and the local-slot GSM8K-Platinum math substitution.
- [x] Provide local code grading isolated from credentials and unrestricted host resources; verify graders with known passing and failing examples.
- [ ] Support LiveCodeBench v6's official per-problem checkers and required language runtimes, or approve a documented supported subset before freezing code tasks.
- [ ] Prepare 40 easy items using licensed OptimalThinkingBench data or the agreed GSM8K fallback; define the numeric mostly-skipped criterion before scoring.
- [x] Specify paired improvement and non-inferiority analysis, repeated-task dependence, confidence intervals, missing/failed runs and pilot-derived detectable-effect calculation; cap the non-inferiority margin at 10 percentage points.
- [x] Produce fixture-verified reports that distinguish success, failure and inconclusive evidence; category results and Baseline/low-effort comparisons remain descriptive.
- [x] Record the frozen analysis configuration before scored runs; do not treat pilot filtering or threshold tuning data as independent scored evidence.

## Implementation notes

The corpus catalog, hash-verified normalized-artifact loader, deterministic selection, Python-only Docker grader, paired scoring, frozen manifest and report CLI are implemented. The code grader currently checks exact stdout and does not implement LiveCodeBench's official per-problem checkers or full language matrix. The report and grader paths are fixture-verified. No benchmark prompts, answers, or code tests are bundled. The candidate inventory and 40 easy items still need local normalized source artifacts; AIME/HMMT and LiveCodeBench also require rights confirmation before use. This issue is waiting for those artifacts and rights decisions, so it remains `needs-info`.
