# What hosts put in the model's context when a tool returns both `content` and `structuredContent`

Follow-up to `docs/research/mcp-spec-and-hosts.md`, which left per-host `content` vs `structuredContent` handling unverified (its "Open questions" section).
Researched 2026-11-03. Each claim is tagged **[verified]** (read in the spec, host source code, or a shipped binary) or **[unverified]** (only secondhand, a staff forum post, or conflicting reports). "Inference" marks my own reasoning.

## TL;DR

| Host | What the model sees when both are present | Validates against `outputSchema`? | Status |
|---|---|---|---|
| **Claude Code** (v2.1.316) | **Structured only.** `JSON.stringify(structuredContent)` as text. Text blocks in `content` are dropped. Non-text blocks (images) are kept, and the JSON is appended after them. A server-side flag can switch this to content-first, but it is off by default. | **Yes, and the call fails.** It errors if `structuredContent` is missing (and `isError` is not set) or does not match the schema. | verified (binary) |
| **Claude Desktop / claude.ai connectors** | **Unknown.** The reports conflict. | Unknown | unverified |
| **ChatGPT** (Apps / developer mode) | **Both.** OpenAI documents that `structuredContent` and `content` are both "surfaced to the model". `_meta` is hidden from the model. | Docs say `structuredContent` "must match" `outputSchema`. Whether ChatGPT rejects on mismatch is not documented. | verified (docs) |
| **Codex** (CLI / app-server) | **Structured only.** If `structured_content` is present and non-null, the model gets the serialized JSON and `content` is dropped (except encrypted-content items). | No validation found in the call path. | verified (source) |
| **Cursor** | **Text only.** Staff say "today Cursor effectively uses the text `content` channel for the model". Results that carry only `structuredContent` reach the model **empty**, which staff call a known bug. | **Yes, and the call fails.** It returns `-32602 Structured content does not match the tool's output schema`, even on `isError: true` results (known bug). | unverified (staff forum posts, not source) |
| **VS Code Copilot Chat** | **Structured only.** Text blocks are not sent to the model when `structuredContent` is present. `JSON.stringify(structuredContent)` is sent instead. Images and resources are still sent. | No client-side validation found. | verified (source) |

**Bottom line for us (inference).** The five hosts follow three different rules, and no single shape is ideal for all of them. The one that is safe everywhere is: **make `content[0].text` carry the same information as `structuredContent`**, and keep `structuredContent` compact, because on Claude Code, Codex and VS Code it is the only thing the model reads. Only ChatGPT shows the model both, so only ChatGPT pays for the result twice.

---

## 1. What the spec says

All three revisions use the same wording for `structuredContent` and `outputSchema`. **[verified]**

- "For backwards compatibility, a tool that returns structured content **SHOULD** also return the serialized JSON in a TextContent block." So the text copy is a SHOULD, not a MUST. ([2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#structured-content), [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content), [2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#structured-content))
- When an output schema is provided: "Servers **MUST** provide structured results that conform to this schema. Clients **SHOULD** validate structured results against this schema." (same three pages, "Output Schema" section)
- **The spec never says which field goes to the model.** The only related line is under security: "Clients SHOULD … Validate tool results before passing to LLM."
- 2025-06-18 and 2025-11-25 define `structuredContent` as a JSON object. 2026-07-28 allows any JSON value. 2026-07-28 also adds an array example whose text block is a human summary ("Found 2 users: Alice … and Bob …") rather than serialized JSON, so the spec's own example treats the text as something other than a strict copy. ([2026-07-28 tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#output-schema))
- **An effort to clarify this was deferred.** SEP-1624 ([issue #1624](https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1624)) became SEP-2200 ([PR #2200](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2200), "Clarify tool result content visibility"). Core maintainers first accepted it, then re-ran the vote. On 2026-05-13, dsp-ant wrote that they "prefer to defer/decline this … in order to focus on fixing the underlying issue in the next spec version", namely "allowing polymorphic return types (structured or unstructured), instead of returning both". The PR was closed on 2026-05-25. **[verified]**
- The SEP-1624 text (Oct 2025) recorded how hosts behaved at the time: "Cursor recently changed to prefering `content` … VS Code prefers `structuredContent` … Most other clients (CC/Windsurf) ignore `structuredContent` entirely" and "Some clients forward both fields verbatim, causing redundant context." These are historical claims, and Claude Code has changed since. **[verified as quoted; the behaviour it describes is out of date]**

## 2. Per host

### Claude Code: structured only by default **[verified]**

Source: strings from the installed native binary, `~/.local/share/claude/versions/2.1.316`. This is minified, internal code, so it can change in any release.

- The result-to-model converter works like this. If `structuredContent !== undefined`, it first tries `Cqn(content)`, a content-first path. That path returns nothing unless `Me()` is true, and `Me()` is `Sh() && Sn("tengu_eventual_noodle", false) === true`, a server-side feature flag that **defaults to false**. When the flag is on, the text content wins unless every text block is blank (the analytics event is `mcp_content_over_structured`).
- With the flag off (the default), the model gets `JSON.stringify(structuredContent)`. The code keeps only the **non-text** blocks of `content` (`b.type!=="text"`), so images and resources stay, and appends the JSON text after them. **Text blocks in `content` are discarded.**
- The GitHub issues match this. [#59480](https://github.com/anthropics/claude-code/issues/59480) "structuredContent overrides content field, losing actual tool response" was closed as a duplicate. [#54737](https://github.com/anthropics/claude-code/issues/54737) "image content blocks dropped when `structuredContent` is also present" was closed as completed on 2026-05-02, which fits images now being kept. [#15412](https://github.com/anthropics/claude-code/issues/15412) reports the same pattern.
- **Validation.** The bundled MCP client throws `Tool X has an output schema but did not return structured content` (when `isError` is not set) and `Structured content does not match the tool's output schema: …`. This is the same logic as `@modelcontextprotocol/sdk` 1.32.2 `Client.callTool` (`node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js` L485–508 in this repo). There is also a telemetry string, `mcp_output_schema_unchecked`, for sessions that compile no schemas, so validation can be skipped in some modes. Related report: [#76257](https://github.com/anthropics/claude-code/issues/76257) (validation failing on every call, v2.1.206), closed as not planned.
- `outputSchema` is reportedly not shown to the model in the tool list. The feature request [#54197](https://github.com/anthropics/claude-code/issues/54197), "Surface MCP tool outputSchema to the model context", was closed as not planned. **[issue status verified; behaviour unverified]**

### Claude Desktop / claude.ai connectors: unknown **[unverified]**

The source is closed and Anthropic's docs say nothing about this. The secondhand reports conflict. The #54737 reporter says "Claude.ai desktop and MCP Inspector handle both correctly", meaning images and text both arrive. A Cursor staff post says Claude Code and Claude Desktop "prefer structured output when both are present" ([Cursor forum 167346](https://forum.cursor.com/t/mcp-tool-results-containing-only-structuredcontent-are-silently-dropped/167346)). A [DEV post](https://dev.to/martinhavel/your-mcp-server-passes-every-test-and-claude-still-rejects-the-tool-2oaa) anecdotally reports Claude Desktop rejecting tools that declare `outputSchema`. Treat all of it as unknown until we test it.

### ChatGPT (Apps SDK / developer mode): both **[verified, docs]**

From the [Apps SDK reference](https://developers.openai.com/apps-sdk/reference):

- `structuredContent`: "Surfaced to the model and the component. Must match the declared `outputSchema`, when provided."
- `content`: "Surfaced to the model and the component."
- `_meta`: "Delivered only to the component. Hidden from the model."
- `window.openai.toolOutput`: "Your `structuredContent`. Keep fields concise; the model reads them verbatim."
- "Declare `outputSchema` for any tool that returns `structuredContent`."

The docs do not say whether a schema mismatch is rejected. **[unverified]** A community thread reports that ChatGPT's schema validator rejects some patterns other tools accept, such as array-or-null types, and that one bad tool schema broke every tool on the connector ([OpenAI community](https://community.openai.com/t/developer-mode-chatgpt-app-showing-hmm-something-seems-to-have-gone-wrong-error/1366193)). That thread is about tool *definitions*, not results.

### Codex: structured only **[verified, source]**

From [`codex-rs/protocol/src/models.rs`](https://github.com/openai/codex/blob/f58acd6ede312266a7a0eaa63fd8dadacb4de239/codex-rs/protocol/src/models.rs), `CallToolResult::as_function_call_output_payload` at main `f58acd6e` (2026-11-03):

- If any content item is encrypted, `content` is returned as-is.
- Otherwise, if `structured_content` is `Some` and not null, the model receives `FunctionCallOutputBody::Text(serde_json::to_string(structured_content))`, which **replaces `content` entirely**, including images.
- Otherwise the model receives the `content` items.

No `outputSchema` validation appears in `codex-rs/core/src/mcp_tool_call.rs`. The schema is used to describe tools in code mode (`codex-rs/tools/src/mcp_tool.rs`, `output_schema.rs`). Absence of validation is from a code search only.

### Cursor: text only; validates and fails **[unverified, staff forum posts]**

- [Forum 167346](https://forum.cursor.com/t/mcp-tool-results-containing-only-structuredcontent-are-silently-dropped/167346): Cursor staff (Mohit, 2026-08-04) wrote that "today Cursor effectively uses the text `content` channel for the model". For results with only `structuredContent`, Cursor "can show the JSON in the tool card but still deliver an empty result to the model". This is a known bug they are tracking. Per the reporter, the tool definition the model sees has `inputSchema` but no `outputSchema`.
- [Forum 160503](https://forum.cursor.com/t/cursor-keeps-on-validating-mcp-structuredcontent-for-iserror-true/160503): Cursor 3.3.30 logged `MCP error -32602: Structured content does not match the tool's output schema` on an `isError: true` result. Staff (2026-05-13) replied: "This is a known bug." The only workaround is to omit `structuredContent` from error results.
- The `afterMCPExecution` hook does not expose `structuredContent` ([forum 156072](https://forum.cursor.com/t/cursor-ingnores-structuredcontent-from-mcp-result/156072)).

### VS Code Copilot Chat: structured only **[verified, source]**

From [`src/vs/workbench/contrib/mcp/common/mcpLanguageModelToolContribution.ts`](https://github.com/microsoft/vscode/blob/63ba2ff5250c9bff0324fd49845eedec375a0361/src/vs/workbench/contrib/mcp/common/mcpLanguageModelToolContribution.ts) (last changed 2026-06-24):

```ts
// structured content 'represents the result of the tool call', so take
// that in place of any textual description when present.
if (isForModel && !callResult.structuredContent) { result.content.push({ kind: 'text', … value: item.text }) }
…
if (callResult.structuredContent) {
  result.content.push({ kind: 'text', value: JSON.stringify(callResult.structuredContent), audience: [Assistant] });
}
```

Text blocks still appear in the chat UI, but they are not sent to the model. Images, audio and resource links are still sent. I found no client-side `outputSchema` validation in the workbench MCP code (GitHub code search; absence not proven).

## 3. Does `structuredContent` cost extra tokens?

- **Duplication happens only where the host forwards both fields.** Of the hosts checked, that is **ChatGPT** (documented). A server that follows the spec's SHOULD and puts the serialized JSON in text sends roughly 2x the result tokens there. **[verified for docs; token count is inference]**
- **Claude Code, Codex and VS Code pick one channel**, the structured one, so there is no duplication. But any prose in `content` is wasted bytes on the wire and **invisible to the model**. **[verified]**
- **Cursor picks the text channel.** There is no duplication, but `structuredContent` is invisible to the model. **[unverified]**
- **`outputSchema` itself costs tokens only if the host puts it in the tool list.** Cursor (per reporter) and VS Code do not. For VS Code, [PR microsoft/vscode#285882](https://github.com/microsoft/vscode/pull/285882), which would pass full MCP tool definitions through, is still open. Claude Code is reported not to either (#54197, closed as not planned). **[unverified]**
- From SEP-1624 discussion: domdomegg (Anthropic) said `content == JSON.stringify(structuredContent)` "is pretty reasonable most of the time. It's often not actually that many more tokens". PederHP noted that "A lot of models do better with unstructured data." These are opinions, not measurements.

## 4. Hosts that reject or error when `outputSchema` is declared

- **Claude Code** errors if `structuredContent` is missing (when `isError` is not set) or does not match the schema. The error goes back as a failed tool call. **[verified]**
- **Cursor** errors with `-32602` on a mismatch, and wrongly does so on `isError: true` results too. **[unverified, staff-acknowledged]**
- **Any host built on `@modelcontextprotocol/sdk` `Client.callTool`** inherits the same behaviour as Claude Code. In 1.32.2, validation is skipped when `isError` is set. **[verified in local SDK]**
- **ChatGPT, Codex, VS Code**: no rejection documented or found. **[unverified]**

## 5. Implications for Ultrathinking (inference)

1. If we declare `outputSchema`, **every non-error result must include schema-valid `structuredContent`**, or Claude Code and Cursor fail the call. Errors should use `isError: true` and, given the Cursor bug, **omit `structuredContent`**.
2. On Claude Code, Codex and VS Code the model reads only `JSON.stringify(structuredContent)`. Any guidance meant for the model (such as "next: …" hints) must be **inside `structuredContent`**, not only in the text.
3. On Cursor the model reads only the text, so the text must carry the same information, and the spec's serialized-JSON copy satisfies that.
4. The cost is that ChatGPT sees both copies. Keeping results small limits the damage.
5. Alternative: **skip `outputSchema`/`structuredContent` and return text only.** Every host then shows the model exactly the same thing, and nothing is validated or duplicated. That gives up typed results for programmatic or code-mode callers.

## Open questions

- Claude Desktop / claude.ai behaviour. This needs a live test with a server whose text and structured payloads differ.
- Whether ChatGPT rejects results whose `structuredContent` does not match `outputSchema`.
- Whether Claude Code's `tengu_eventual_noodle` (content-first) flag will roll out by default.
