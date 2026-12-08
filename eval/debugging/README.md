# Debugging evaluation

## Reproduce the Observations

The starter holdout contains two historical repository bugs. Each task includes a plausible initial explanation and a Probe that distinguishes it from the actual cause. Keep the answer keys, upstream fixes, and reproduction script out of the model's context.

| Case                 | Buggy release       | Upstream fix                                                                                                 |
| -------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------ |
| Detached limiter map | `p-limit@7.3.0`     | [`p-limit` #108](https://github.com/sindresorhus/p-limit/pull/108)                                           |
| Empty path segments  | `es-toolkit@1.47.1` | [`es-toolkit` v1.48.0 changelog](https://github.com/toss/es-toolkit/blob/v1.48.0/CHANGELOG.md#version-v1480) |

Install the pinned buggy releases in a temporary directory. The reproduction can then run offline. It calls the published packages and asserts that each Observation matches its answer key.

```sh
cases=$(mktemp -d)
(cd "$cases" && npm install --ignore-scripts --no-audit --no-fund \
  p-limit@7.3.0 yocto-queue@1.2.2 es-toolkit@1.47.1)
node --import tsx eval/debugging/reproduce.ts "$cases"
```

## Check the workflow offline

```sh
pnpm exec vp test tests/eval/debugging/debugging.test.ts tests/eval/grading/graders.test.ts
node --import tsx eval/cli.ts --config eval/debugging/run.json --fixture
```

The fixture writes its results, manifest, and summary under `eval/fixtures/out/`. It runs the real Ultra Planning stdio CLI and a local Sequential Thinking stand-in. The Ultra Planning script opens an Investigation and checks the returned ID before continuing. The test verifies tool calls and token usage for each Condition. The `debugging-diagnosis-v1` grader requires the correct cause and a JSON Observation with exact values. Formatting and object property order do not affect the grade.

## Run a scored comparison

Freeze the task file before running any Condition. Expand the holdout before drawing comparative conclusions. Use historical bugs with known causes and reproduce each supporting Observation. The two public starter cases only cover the mechanics of the comparison.

Copy `run.json`. Change the run ID and output paths, replace the fixture model with the same real model slot across Conditions, and build Ultra Planning at the candidate revision. Use `--execute` with the copied configuration. The live run uses the pinned published Sequential Thinking package, the built Ultra Planning CLI, and no MCP. Keep the host, prompts, other tools, step and token limits, and budget policy fixed. Record the Node and host versions and the candidate version and build hash with the run manifest. See the [evaluation guide](../README.md) for model and budget settings.

Pair outcomes by task, model slot, and repeat. Report evidence-backed root-cause accuracy per Condition and the paired differences. Report `toolCallCount`, input tokens, and output tokens separately. Read token usage from `steps[].usage`. Account for failed or missing trials and missing token usage in the report.
