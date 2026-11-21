# Ultra Planning

Ultra Planning is an MCP server for working through multi-step tasks.

## Development

Run `pnpm install`, then `pnpm check` to check formatting, lint rules, types, and tests. Use `pnpm format` to apply formatting and `pnpm build` to compile the Node.js CLI.

If `git config --local --get core.hooksPath` returns `.husky/_`, switch this clone to the Vite+ pre-commit hook.

```sh
git config --local --unset core.hooksPath
pnpm exec vp hooks enable
```

## npm preview

Use Node.js 24.11 or later in the 24.x series, or Node.js 26 or later. Build and pack `ultra-planning@0.2.0-rc.0` before registry publication:

```sh
pnpm build
pnpm pack
```

Configure your MCP host to launch the local tarball over stdio. Replace the path with the absolute path to your tarball.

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
      ]
    }
  }
}
```

Reconnect the host and check its tool list for `work_through` and `investigation`. After registry publication, use `npx --yes ultra-planning@0.2.0-rc.0`.

See [Investigations](docs/investigations.md) for the tool contract, limits, and clean-install check.
