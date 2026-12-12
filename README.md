# Chronovex MCP

Chronovex MCP is a Model Context Protocol (MCP) server that gives an AI assistant two tools for multi-step work.

- Use `work_through` when one step depends on another. The assistant passes a short token, the Digest, from one call to the next. That lets the tool flag repeated steps or answers without keeping a history on the server. [Digest and effort settings](docs/digest-and-effort.md)
- Use `investigation` when you need to keep a debugging history. The assistant can fork a branch for each suspected cause, record the results of tests the host runs, and cite those observations in a conclusion. The server keeps the investigation in memory until you delete it, its HTTP scope expires, or the server stops. [Investigation actions and limits](docs/investigations.md)

## Build the local preview

The preview package is `chronovex-mcp@0.2.0-rc.0`. Build it from this checkout with pnpm 12.26.0. Use Node.js 24.11.0 or later in the 24.x series, or Node.js 26 or later. The host must support MCP `2026-07-28`.

```sh
pnpm install
pnpm build
```

### Connect over stdio

For a host that launches its own server process, pack the build from the repository root. The second command prints the path to use in your host configuration.

```sh
pnpm pack
realpath chronovex-mcp-0.2.0-rc.0.tgz
```

For hosts that use `mcpServers`, add the following entry and replace the example tarball path with yours. The host needs `npx` on its path.

```json
{
  "mcpServers": {
    "chronovex-mcp": {
      "command": "npx",
      "args": [
        "--yes",
        "--package",
        "/absolute/path/chronovex-mcp-0.2.0-rc.0.tgz",
        "chronovex-mcp"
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

Run `pnpm dev` to restart the stdio server as you edit. Use a host that supports MCP `2026-07-28` to try calls interactively.

Run `pnpm check` to check formatting, lint rules, types, and tests. Use `pnpm format` to apply formatting. To test the packaged CLI in a fresh install, follow the [clean-install check](docs/investigations.md#clean-install-check).

## Evaluation results

The recorded hard and easy comparisons used GPT-6 Luna with reasoning effort `none`, the default stdio tool set, and automatic tool selection. The Investigation runs enabled both tools. [Luna evaluation method](eval/luna/README.md)

### Default tool set

| Run                                      |   No MCP | Sequential Thinking | Chronovex |
| ---------------------------------------- | -------: | ------------------: | --------: |
| Hard, correct out of graded trials       | 76 / 315 |           128 / 314 | 149 / 304 |
| Easy GSM8K, correct out of graded trials |  40 / 40 |                   — |   40 / 40 |

- Across 149 of 160 fully graded hard-task pairs, Chronovex scored 8.39 percentage points higher than Sequential Thinking `2.0.0` (approximate 95% interval +2.24 to +14.54). The comparison was inconclusive under its decision rule because the two conditions had 17 failed and five ungraded trials. The paired difference versus no MCP was +24.50 points (95% interval +17.66 to +31.33), also inconclusive under the same rule.
- In the easy run, Luna called `work_through` in one of 40 trials. On the 39 pairs without a call, the median overhead was 279 input tokens, below the 400-token limit. With no drop in accuracy, the run passed the [easy-task criteria](eval/luna/protocol-change-2026-12-10.md).

A separate host test at revision `8dbd001` used GPT-6 Luna at maximum reasoning effort. OpenCode found `work_through` through search on a hard planning prompt and made two calls. It made no calls or searches for one-step arithmetic. Codex called the tool on the hard prompt, and its trace contained no search event.

### Investigation and Nudge experiments

| Run                             |  No MCP | Investigation available | Investigation prompted |
| ------------------------------- | ------: | ----------------------: | ---------------------: |
| Synthetic debugging, GPT-6 Luna | 61 / 80 |                 55 / 80 |                60 / 80 |
| Evidence, GPT-6 Luna            | 41 / 80 |                 40 / 80 |                40 / 80 |
| Evidence, GPT-6.2 Astra         | 65 / 80 |                 65 / 80 |      24 / 34 (partial) |

Evidence scores require a correct answer and citations covering all gold passages. Neither model chose Investigation without prompting in these runs. Prompted Investigation showed no clear gain for Luna. The Astra prompted run stopped at the plan limit, with 46 of 80 trials missing a result. The debugging run used synthetic cases and is exploratory. [Evidence evaluation method](eval/evidence/README.md) · [Debugging claim requirements](docs/adr/0002-in-memory-investigations.md)

The two-agreement Nudge and blind-spot Check wording were tested on 16 tasks. Neither variant cleared its preset threshold for adoption. The recorded results also leave the wider Investigation wording and new fields on hold.

Run `pnpm eval:fixtures` to check the evaluation workflow locally without a live model. [Fixture evaluation guide](eval/README.md)
