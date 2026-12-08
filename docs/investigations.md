# Investigations

The stdio CLI exposes `investigation` for long debugging sessions. Each process owns its Investigations in memory. After a restart, `list` returns an empty page and old Investigation IDs return `unknown_investigation`.

| Action     | Arguments besides `action`                                        | Result                                               |
| ---------- | ----------------------------------------------------------------- | ---------------------------------------------------- |
| `open`     | `title`, `content`                                                | Investigation, initial Branch, initial Thought       |
| `list`     | Optional `offset`, `limit`                                        | Investigation summaries ordered by most recent write |
| `inspect`  | `investigationId`, optional `offset`, `limit`                     | Investigation, Branch summaries, page of Conclusions |
| `history`  | `investigationId`, `branchId`, optional `offset`, `limit`         | Branch summary and page of Thoughts in order         |
| `fork`     | `investigationId`, source `branchId`, `fromThoughtId`, `title`    | New Branch and its inherited current Thought         |
| `extend`   | `investigationId`, `branchId`, `expectedThoughtId`, `content`     | New Thought                                          |
| `revise`   | Same as `extend`, plus `revisesThoughtId`                         | New Revision                                         |
| `observe`  | `investigationId`, `branchId`, `expectedThoughtId`, `observation` | New Observation Thought with an optional Nudge       |
| `conclude` | `investigationId`, `finding`, `observationIds`, `openQuestions`   | New Conclusion                                       |

Use the `branch.id` returned by a fork when advancing it. The fork inherits history through the selected Thought. A Revision cites a Thought visible on its Branch and keeps the original in history. On a `conflict`, inspect the returned `error.currentThought` before deciding whether to retry.

An Observation has `kind` (`probe` or `check`), `probe`, and `outcome`. A Check also requires `claim` and `source`. Run the Check in the host and record its result. The tool labels that evidence `caller_reported`.

To enable repeated-Probe Nudges, add a `comparison` object with stable `identity`, `conditions`, and `outcome` strings. Omit the object when you lack comparison data. A matching Observation recorded on the same Branch yields a Nudge with the earlier Thought ID. The new Observation is still recorded.

Use Observation Thought IDs in `observationIds`. A Conclusion can cite multiple Branches of the same Investigation. Supply an empty `openQuestions` array when all questions are resolved.

## Limits

A process retains 16 Investigations. Each Investigation retains 16 Branches, 512 unique Thoughts, and 32 Conclusions. Writes that exceed these record counts return a `limit` error. Retained records remain readable.

Each text field accepts up to 1,000 characters after trimming. Each Conclusion cites 1 to 16 Observations and lists up to 8 open questions. Inputs outside these bounds return an argument validation error.

Pages default to 5 items and accept limits from 1 to 10. Supply the returned `nextOffset` to continue. A null offset marks the last page. Writes can reorder `list` results between pages.

## Clean-install check

Build and pack the candidate, install it into a fresh directory, and run the MCP acceptance test against the installed binary.

```sh
pnpm build
pnpm pack
candidate="$PWD/ultra-planning-0.2.0-rc.0.tgz"
install_dir=$(mktemp -d)
(cd "$install_dir" && npm install --no-audit --no-fund "$candidate")
ULTRA_PLANNING_TEST_BIN="$install_dir/node_modules/.bin/ultra-planning" \
  pnpm exec vp test tests/integration/investigation.test.ts
```
