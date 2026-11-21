# 05: Run a reproducible evaluation task across Conditions

**What to build:** An evaluator can run and grade one task across no MCP, the original sequential-thinking Baseline and Ultrathinking, with comparable inputs and cost accounting.

**Blocked by:** 01: Use work_through through the local CLI.

Status: resolved

Source: [Ultrathinking v1 specification](../../better-thinking-mcp/spec.md).

- [x] Build the TypeScript harness using AI SDK MCP support; use identical neutral prompts, auto tool choice and a fresh stdio server per task.
- [x] Enforce the 25-step limit and a cumulative $9.50 hard spend stop, including pilot, tuning and optional hint runs; reserve estimated request cost before dispatch and document accounting limits.
- [x] Log correctness, calls, accuracy conditional on calling, check answer transitions, marked Nudges, Thought counts and per-step tokens; distinguish failures from incorrect answers.
- [x] Identify pinned Baseline and task/run configurations so runs can be reproduced; support repeats and configurable model slots without embedding credentials.
- [x] Verify the complete task-to-result path using deterministic local fixtures, including all Conditions, limits, failures and budget exhaustion before paid execution.
- [x] Do not execute paid evaluation as part of harness verification.

## Answer

Implemented the AI SDK + MCP evaluator in `eval/`. The executable `pnpm eval` command loads a JSON run config and JSONL tasks, constructs the configured provider, opens the durable cumulative budget ledger, writes a run manifest and JSONL result rows plus a summary, and closes the ledger. It requires an explicit `--fixture` or `--execute` mode. The fixture mode uses deterministic local models and stdio MCP servers; the Baseline fixture implements the original `sequentialthinking` tool name and required input fields for harness mechanics only. It does not reproduce the pinned Baseline server and its outputs are not behavior measurements or benchmark scores.

The harness uses `toolChoice: "auto"`, fresh stdio servers per task/Condition/repeat, up to 25 model steps, pre-request reservation against a durable $9.50 ledger, repeat/model configuration, exact-normalized answer grading, and the requested call, correctness, check-transition, Nudge, Thought and per-step token telemetry. Cost estimate limitations and CLI configuration are documented in `eval/README.md`. Scope is complete without paid credentials; no live model or scored evaluation was run.

Verification: `pnpm typecheck`, `pnpm build`, `pnpm lint`, changed-file Prettier checks, `pnpm exec vitest run eval` (10 tests), `pnpm test` (53 tests), and `pnpm eval:fixtures` all pass. Repository-wide `pnpm format:check` still reports pre-existing formatting issues in unrelated `.scratch` and `research` files.
