# Investigations

The stdio CLI and Streamable HTTP server can expose `investigation` for long debugging sessions. The default tool list contains only `work_through`. To add Investigation at launch, set `ULTRATHINKING_TOOLS=work_through,investigation`. The server reads this setting once, so its tool list stays fixed for the process. Stdio keeps Investigations in memory for the lifetime of its process. Each HTTP server keeps them in isolated scopes. Restarting either server clears its Investigations.

| Action     | Arguments besides `action`                                        | Result                                               |
| ---------- | ----------------------------------------------------------------- | ---------------------------------------------------- |
| `open`     | `title`, `content`; HTTP accepts an optional `scopeId`            | Investigation, initial Branch, initial Thought       |
| `list`     | Optional `offset`, `limit`                                        | Investigation summaries ordered by most recent write |
| `delete`   | `investigationId`                                                 | `deleted: true`, `investigationId`                   |
| `inspect`  | `investigationId`, optional `offset`, `limit`                     | Investigation, Branch summaries, page of Conclusions |
| `history`  | `investigationId`, `branchId`, optional `offset`, `limit`         | Branch summary and page of Thoughts in order         |
| `fork`     | `investigationId`, source `branchId`, `fromThoughtId`, `title`    | New Branch and its inherited current Thought         |
| `extend`   | `investigationId`, `branchId`, `expectedThoughtId`, `content`     | New Thought                                          |
| `revise`   | Same as `extend`, plus `revisesThoughtId`                         | New Revision                                         |
| `observe`  | `investigationId`, `branchId`, `expectedThoughtId`, `observation` | New Observation Thought with an optional Nudge       |
| `conclude` | `investigationId`, `finding`, `observationIds`, `openQuestions`   | New Conclusion                                       |

For HTTP, pass `scopeId` to every action except the first `open`. Pass it to additional `open` calls. Stdio actions do not take `scopeId`.

Use the `branch.id` returned by a fork when advancing it. The fork inherits history through the selected Thought. A Revision cites a Thought visible on its Branch and keeps the original in history. On a `conflict`, inspect the returned `error.currentThought` before deciding whether to retry.

## Observations and conclusions

An Observation has `kind` (`probe` or `check`), `probe`, and `outcome`. A Check also requires `claim` and `source`. Run the Check in the host and record its result. The tool labels that evidence `caller_reported`.

To enable repeated-Probe Nudges, add a `comparison` object with stable `identity`, `conditions`, and `outcome` strings. Omit the object when you lack comparison data. A matching Observation recorded on the same Branch yields a Nudge with the earlier Thought ID. The new Observation is still recorded.

Use Observation Thought IDs in `observationIds`. A Conclusion can cite multiple Branches of the same Investigation. Supply an empty `openQuestions` array when all questions are resolved.

`delete` removes the selected Investigation and its Branches, Thoughts, and Conclusions. It frees one Investigation slot. A repeated delete returns `unknown_investigation`. Later actions for that Investigation also return `unknown_investigation`.

## HTTP scopes

For the first HTTP `open`, omit `scopeId`. The reply includes a server-generated `scopeId`. Pass that handle to every later action, including `list`, `delete`, and additional `open` calls. An `open` without a `scopeId` starts a separate scope.

Each running HTTP server owns its scope registry. One scope cannot list or change another scope's Investigations. An unknown or expired handle returns `unknown_scope`. The server does not recreate it. Treat `scopeId` as a bearer capability and keep it private. It does not identify or authenticate a person.

An HTTP server accepts up to 16 scopes. Each scope can hold up to 16 Investigations. A scope expires after 30 minutes without activity. The server removes idle scopes and clears all scopes on shutdown. Stdio needs no `scopeId` and keeps the existing call shapes.

## Limits

Stdio retains 16 Investigations per process. HTTP retains 16 Investigations per scope, with at most 16 scopes per server. Each Investigation retains 16 Branches, 512 unique Thoughts, and 32 Conclusions. Writes that exceed these record counts return a `limit` error. Retained records remain readable.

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
