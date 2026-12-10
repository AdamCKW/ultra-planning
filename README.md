# Ultra Planning

Ultra Planning is a Model Context Protocol (MCP) server that gives an AI assistant two tools for multi-step work.

- Use `work_through` when one step depends on another. The assistant passes a short token, the Digest, from one call to the next. That lets the tool flag repeated steps or answers without keeping a history on the server. [Digest and effort settings](docs/digest-and-effort.md)
- Use `investigation` when you need to keep a debugging history. The assistant can fork a branch for each suspected cause, record the results of tests the host runs, and cite those observations in a conclusion. The server keeps the investigation in memory until you delete it, its HTTP scope expires, or the server stops. [Investigation actions and limits](docs/investigations.md)

## Build the local preview

The preview package is `ultra-planning@0.2.0-rc.0`. Build it from this checkout with pnpm 12.26.0. Use Node.js 24.11.0 or later in the 24.x series, or Node.js 26 or later.

```sh
pnpm install
pnpm build
```

### Connect over stdio

For a host that launches its own server process, pack the build from the repository root. The second command prints the path to use in your host configuration.

```sh
pnpm pack
realpath ultra-planning-0.2.0-rc.0.tgz
```

For hosts that use `mcpServers`, add the following entry and replace the example tarball path with yours. The host needs `npx` on its path.

```json
{
  "mcpServers": {
    "ultra-planning": {
      "command": "npx",
      "args": [
        "--yes",
        "--package",
        "/absolute/path/ultra-planning-0.2.0-rc.0.tgz",
        "ultra-planning"
      ],
      "env": {
        "ULTRATHINKING_TOOLS": "work_through,investigation"
      }
    }
  }
}
```

If you run the host from this checkout, you can also set the command to `node` and use the absolute path to `dist/index.js` as its only argument.

By default, the server offers only `work_through`. Set `ULTRATHINKING_TOOLS` to `work_through,investigation` to include `investigation`. Reconnect the host to refresh its tool list.

### Connect over Streamable HTTP

From the repository root, start the built server and leave it running.

```sh
node dist/index.js --transport http
```

Select Streamable HTTP in your MCP host and enter `http://127.0.0.1:3000/mcp` as the server URL. By default, the host lists only `work_through`.

To offer both tools over HTTP, set `ULTRATHINKING_TOOLS=work_through,investigation` in the server process environment before starting it.

On the first HTTP `investigation` call, use `action: "open"` and omit `scopeId`. Save the returned `scopeId` and pass it to every later investigation call in that scope, including `list`, `delete`, and additional `open` calls. Keep the handle private. Anyone who has it can access the scope. Stdio uses the server process as its scope.

For remote access, put the listener behind a gateway that enforces authentication and terminates TLS. [HTTP settings and gateway setup](docs/streamable-http.md)

## Development

Run `pnpm dev` to restart the stdio server as you edit. To try a tool call interactively, run `pnpm inspect` to build the server and launch MCP Inspector.

Run `pnpm check` to check formatting, lint rules, types, and tests. Use `pnpm format` to apply formatting. To test the packaged CLI in a fresh install, follow the [clean-install check](docs/investigations.md#clean-install-check).

If `git config --local --get core.hooksPath` prints `.husky/_`, switch this clone to the Vite+ pre-commit hook.

```sh
git config --local --unset core.hooksPath
pnpm exec vp hooks enable
```

## Evaluation results

GPT-6 Luna ran the checked-in planning evaluation with reasoning effort `none`, two trials per hard task, and discretionary MCP access. The table reports accuracy on fully graded task pairs.

These live scores come from runs that launched the candidate over stdio (`node dist/index.js` with no arguments). All 744 recorded tool calls were to `work_through`; the artifacts contain no `investigation` calls or HTTP runs.

| Cohort           | Unit                                         | Ultra Planning available |            No MCP |
| ---------------- | -------------------------------------------- | -----------------------: | ----------------: |
| Hard overall     | 153 paired tasks; 2 trials per condition     |       120 of 306 (39.2%) | 70 of 306 (22.9%) |
| Meeting planning | 38 paired tasks; 76 trials per condition     |         26 of 76 (34.2%) |    3 of 76 (3.9%) |
| BBEH Mini logic  | 40 paired tasks; 80 trials per condition     |             0 of 80 (0%) |    1 of 80 (1.3%) |
| Constraints      | 35 paired tasks; 70 trials per condition     |         23 of 70 (32.9%) |    3 of 70 (4.3%) |
| Debugging        | 40 paired tasks; 80 trials per condition     |         71 of 80 (88.8%) |  63 of 80 (78.8%) |
| Easy GSM8K       | 39 complete pairs; 1 ungraded trial excluded |         38 of 39 (97.4%) |  38 of 39 (97.4%) |

![Grouped horizontal bars compare GPT-6 Luna accuracy with Ultra Planning available and with no MCP. Rates are: hard overall 39.2% versus 22.9%; meeting planning 34.2% versus 3.9%; BBEH Mini logic 0% versus 1.3%; constraints 32.9% versus 4.3%; debugging 88.8% versus 78.8%; and Easy GSM8K 97.4% in both conditions. Labels show exact correct and graded trial counts.](docs/luna-benchmark-accuracy.png)

The report estimates a +16.3 percentage-point difference, with an approximate 95% interval from +10.8 to +21.9 points. It marks the result inconclusive because 10 runs failed or returned no answer and 3 were ungraded. Only 153 of 160 task pairs had complete, graded results. Ultra Planning was called in 163 of 320 scheduled hard trials, for 723 tool calls. It was called in 25 of 26 correct meeting-planning trials. Category results are exploratory.

In the separate 14-task prompted-use diagnostic, Luna called MCP in all 14 trials and answered 13 correctly. In the easy cohort, the median paired provider-reported token ratio was 65.7× for Ultra Planning relative to No MCP. The preregistered easy criteria are at most 20% tool use, a median paired token ratio at most 1.5×, and no accuracy drop. Luna used `work_through` in 1 of 40 easy trials (2.5%, within the tool-use limit), with 2 tool calls, and there was no accuracy drop. The 65.7× ratio exceeds the 1.5× limit. Because one tool-available answer was ungraded, `comparison.json` formally marks the easy check inconclusive.

![Log-scale provider-reported total-token ratios use No MCP as the 1× baseline. The Easy GSM8K median is 65.7× across 39 complete pairs, above the easy-only 1.5× target. The hard secondary median is 22.3× across 315 of 320 scheduled task-repeat pairs with complete request usage. MCP was available for automatic selection in all 40 easy trials; Luna called work_through in 1 trial (2.5%, 2 calls).](docs/luna-benchmark-token-ratio.png)

A secondary descriptive hard-token ratio is 22.3×: the median of paired trial ratios after summing provider-reported request totals within each trial. It covers 315 of 320 scheduled task-repeat pairs whose logged requests had complete usage in both conditions; this denominator differs from the 153 task pairs used for hard accuracy.

See the [Luna evaluation method](eval/luna/README.md) for task selection and scoring. To check the evaluation workflow locally without a live model, run `pnpm eval:fixtures`. [Fixture evaluation guide](eval/README.md)
