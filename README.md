# Ultra Planning

Ultra Planning is an MCP server for working through multi-step tasks.

## Development

Run `pnpm install`, then `pnpm check` to check formatting, lint rules, types, and tests. Use `pnpm format` to apply formatting and `pnpm build` to compile the Node.js CLI.

If `git config --local --get core.hooksPath` returns `.husky/_`, switch this clone to the Vite+ pre-commit hook.

```sh
git config --local --unset core.hooksPath
pnpm exec vp hooks enable
```
