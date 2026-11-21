# 08: Prepare the held-out debugging evaluation

**What to build:** An evaluator can reproduce repository bug cases and check the grading and comparison setup offline before running a scored comparison.

**Blocked by:** None (can start immediately).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] Prepare held-out repository cases with known causes and reproducible Observations. Include cases where the first plausible explanation is wrong.
- [ ] Define how to grade a correct root cause with a supporting reproducible Observation. Verify that a deterministic offline grading run distinguishes evidence-backed and unsupported diagnoses.
- [ ] Demonstrate the configuration for the three Conditions: Ultra Planning, published Sequential Thinking, and no MCP. Hold tasks, model, host, other tools, and budget constant. Record the version of each server used for a scored run.
- [ ] Verify tool-call and token reporting with offline fixtures and identify the output as fixture results. Scored model runs are a separate milestone.
