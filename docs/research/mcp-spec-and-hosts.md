# MCP 2026-07-28, the TypeScript SDK, and what hosts support

Research for ticket `.scratch/better-thinking-mcp/issues/03-mcp-spec-and-hosts-research.md`.
Researched 2026-11-03 against primary sources: the spec, SDK repos and releases, and official host docs. Every claim links to its source. Where I could not read a source directly, the text says so.

## TL;DR

- **2026-07-28 makes MCP stateless at the protocol level.** It removes the `initialize` handshake, removes `Mcp-Session-Id`, and removes the HTTP GET stream. Each request carries its version and capabilities in `_meta`, and a new mandatory `server/discover` RPC replaces the handshake. Sampling, Roots and Logging are deprecated. This fits Ultrathinking's **Stateless**, no-sampling design.
- **`@modelcontextprotocol/sdk` 1.32.x does not support 2026-07-28 and never will.** v1.x is the maintenance line and stops at 2025-11-25. The new revision is in SDK **v2**, which ships as split packages: `@modelcontextprotocol/server` (stable since 2026-07-27, now 2.4.0). v2 serves both protocol eras by default.
- **Tools are the only primitive that every host reliably puts in front of the model.** Prompts are user-controlled by spec (slash commands in Claude Code). Resources are user-attached in Claude Code (`@`) and are not documented as model-facing in ChatGPT.
- **The "GPT Sites" belief is refuted as stated.** ChatGPT Sites hosts an MCP server for you on OpenAI's infrastructure, which makes it a remote server, not stdio. ChatGPT *can* reach stdio servers in three other ways: (a) the ChatGPT **desktop app** acting as a Codex host, which shares `~/.codex/config.toml`; (b) **Secure MCP Tunnel**, whose `tunnel-client` can launch a stdio command; (c) **desktop-only plugins**, open only to allowlisted partners. ChatGPT on the web needs a public HTTPS Streamable HTTP or SSE endpoint.
- **No stack is clearly better than TypeScript.** The TypeScript SDK is Tier 1 and was the first to ship 2026-07-28, and Claude Code's own client runs on it.

---

## 1. What MCP 2026-07-28 defines that matters here

### 1.1 Architecture and statelessness

From the [architecture overview](https://modelcontextprotocol.io/docs/2026-07-28/learn/architecture):

- The participants are a host, which creates one client per server, and the server. "Local MCP servers that use the STDIO transport typically serve a single MCP client, whereas remote MCP servers that use the Streamable HTTP transport will typically serve many MCP clients."
- There are two layers. The data layer is JSON-RPC 2.0 and covers discovery, primitives and notifications. The transport layer is stdio or Streamable HTTP.
- "MCP is a stateless protocol (Every request contains all the information needed to process it, so servers infer nothing from previous requests). Every request carries the protocol version and the capabilities … in its `_meta` field." Servers advertise versions and capabilities through the **mandatory** `server/discover`, which clients *may* call first. Its result is cacheable (`ttlMs`, `cacheScope`).
- Server primitives are **tools** ("executable functions"), **resources** ("data sources") and **prompts** ("reusable templates").
- Client primitives: **Elicitation** is active and is now delivered through Multi Round-Trip Requests (MRTR). **Sampling** and **Logging** are deprecated: "New implementations should integrate directly with LLM provider APIs" and should "log to `stderr` (stdio transport) or use OpenTelemetry."
- Change notifications are opt-in through a long-lived `subscriptions/listen` stream and are best-effort.
- Tasks moved out of core into an optional extension (`io.modelcontextprotocol/tasks`).

### 1.2 Changes vs 2025-11-25

From the [2026-07-28 changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog):

| Change | SEP | Relevance to Ultrathinking |
| - | - | - |
| Protocol-level sessions and `Mcp-Session-Id` removed. List endpoints "no longer vary per-connection". Cross-call state goes in "explicit, server-minted handles passed as ordinary tool arguments" | 2567 | Ultrathinking already holds no state. The **Transcript** carries everything. |
| `initialize`/`notifications/initialized` removed. Each request carries `io.modelcontextprotocol/protocolVersion` and `clientCapabilities` in `_meta`. Mismatches return `UnsupportedProtocolVersionError` | 2575 | The SDK handles this. A server must stay **dual-era** to serve older hosts (see §3). |
| `server/discover` added. Servers MUST implement it | 2575 | The SDK provides it. Server `instructions` now live in `DiscoverResult` ([schema.ts](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts), `DiscoverResult.instructions`). |
| HTTP GET endpoint and `resources/subscribe` replaced by `subscriptions/listen` | 2575 | Not needed: the tool list is static. |
| `ping`, `logging/setLevel` and `notifications/roots/list_changed` removed | 2575 | — |
| MRTR (`resultType: "input_required"`) replaces server-initiated requests | 2322 | Not needed: no elicitation or sampling. |
| Every result carries `resultType` | 2322 | The SDK handles this. |
| SSE resumability (`Last-Event-ID`) removed. A broken stream means the client re-issues the request | 2575 | Pure-logic tools are cheap to retry. Mark them idempotent. |
| `Mcp-Method` and `Mcp-Name` headers REQUIRED on HTTP POST. Optional `x-mcp-header` param mirroring | 2243 | The SDK handles this. Don't use `x-mcp-header` for Thought text. |
| `ttlMs` and `cacheScope` required on list results | 2549 | A static tool list can use a long TTL with `public` scope. |
| Tools SHOULD be returned in deterministic order | — | Improves host prompt-cache hits. |
| `inputSchema`/`outputSchema` accept any JSON Schema 2020-12 keyword. `structuredContent` can be any JSON value | 2106 | More expressive schemas are allowed. Host model-side support for exotic keywords is not guaranteed. |
| **Deprecated:** Roots, Sampling, Logging | 2577 | Confirms the no-sampling design. |
| **Deprecated:** HTTP+SSE transport (2024-11-05) | 2596 | Use only Streamable HTTP. |

### 1.3 Tools, annotations, structured output

From [server/tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools):

- Tools are **model-controlled**: "the language model can discover and invoke tools automatically". There "SHOULD always be a human in the loop with the ability to deny tool invocations."
- `tools/list` "MUST NOT vary per-connection or as a side effect of other requests". The list MAY vary by authorization.
- Tool fields are `name`, `title`, `description`, `icons`, `inputSchema` (required, `type: "object"`), `outputSchema` (optional), `annotations` and `_meta`. Display-name precedence is `title`, then `annotations.title`, then `name` ([schema.ts](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts)).
- Name rules: 1–128 characters, case-sensitive, using `A-Z a-z 0-9 _ - .`.
- **Structured content:** `structuredContent` must conform to `outputSchema` if one is given ("Servers MUST provide structured results that conform … Clients SHOULD validate"). "For backwards compatibility, a tool that returns structured content SHOULD also return the serialized JSON in a TextContent block."
- **Errors:** Bad input and business-logic failures are tool execution errors (`isError: true`), which "language models can use to self-correct". Protocol errors are for unknown tools and malformed requests. "Clients SHOULD provide tool execution errors to language models."
- **Stateful tools (non-normative):** State lives behind explicit handles passed as arguments. "The model is responsible for carrying `basket_id` forward."

`ToolAnnotations` from [schema.ts](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2026-07-28/schema.ts). The set is unchanged in this revision:

| Hint | Meaning | Default |
| - | - | - |
| `readOnlyHint` | Does not modify its environment | `false` |
| `destructiveHint` | May perform destructive updates (only meaningful if not read-only) | `true` |
| `idempotentHint` | Repeating the call with the same args has no extra effect | `false` |
| `openWorldHint` | Interacts with an open world of external entities | `true` |

"Clients MUST consider tool annotations to be untrusted unless they come from trusted servers" ([tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)).

### 1.4 Prompts and resources

- **Prompts are user-controlled:** "exposed … with the intention of the user being able to explicitly select them … Typically … triggered through user-initiated commands … For example, as slash commands." `prompts/get` returns `messages` with role `user` or `assistant` ([server/prompts](https://modelcontextprotocol.io/specification/2026-07-28/server/prompts)).
- Resources are data sources that the application reads ([architecture](https://modelcontextprotocol.io/docs/2026-07-28/learn/architecture)). Tools may return `resource_link` or embedded `resource` content ([tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)).

### 1.5 Stateless Streamable HTTP

From [transports/streamable-http](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http):

- There is a single POST endpoint, and each JSON-RPC message is its own POST. For a request, the server returns either `application/json` or a per-request `text/event-stream`. The client MUST support both.
- The GET stream is removed, and "None of these mechanisms [sessions, GET stream, server→client requests on SSE, `Last-Event-ID`] are part of this revision."
- A modern-only server receiving old-style traffic SHOULD answer GET or DELETE with `405`, ignore `Mcp-Session-Id`, and ignore `Last-Event-ID`.
- Servers **MUST validate `Origin`** and return 403 if it is invalid. A local server SHOULD bind to 127.0.0.1.
- `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` (the last for `tools/call`, `prompts/get` and `resources/read`) are required. A mismatch with the body returns `400` with `HeaderMismatch` (`-32020`).
- Closing the SSE response stream counts as cancellation.

From [versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning), on backward compatibility:

- Eras: **Modern** is 2026-07-28 and later. **Legacy** is 2025-11-25 and earlier, which used `initialize`. A **dual-era** server picks its behavior per request: a modern `_meta` request is served statelessly, while `initialize` selects legacy semantics scoped to the stdio process or HTTP session.
- Compatibility matrix: Legacy client → Modern-only server **fails**, because "Legacy clients have no fall-forward mechanism". Legacy client → Dual-era server works.

---

## 2. What `@modelcontextprotocol/sdk` 1.32 supports

The installed package is `@modelcontextprotocol/sdk@1.32.2` (`node_modules/@modelcontextprotocol/sdk/package.json`).

- **Protocol versions:** `LATEST_PROTOCOL_VERSION = '2025-11-25'`, `SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05','2024-10-07']` (`dist/esm/types.js`). **2026-07-28 is absent.**
- **Official position:** "This is v1.x … the maintenance line. It implements the MCP spec up to 2025-11-25. Support for the 2026-07-28 spec is not planned for v1.x: it is in v2 … [v1.x] continues to receive bug fixes and security updates for at least six months after the v2 release (2026-07-27)" ([v1.x README](https://github.com/modelcontextprotocol/typescript-sdk/blob/v1.x/README.md)).
- **Releases:** 1.32.0 added the `maxToolInputElements` option ([1.32.0](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/1.32.0)). 1.32.2 is fixes only ([1.32.2](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/1.32.2)).
- **What v1.32 does have:**
  - `McpServer.registerTool` with `inputSchema`, `outputSchema`, `annotations` (all four hints), `_meta` and `title`. It validates `structuredContent` against `outputSchema` (`dist/esm/server/mcp.js`).
  - `registerPrompt` and `registerResource`.
  - The server `instructions` option.
  - **Legacy-era stateless Streamable HTTP**, via `new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`: "No Session ID is included in any responses; No session validation is performed". A web-standard variant also exists (`dist/esm/server/streamableHttp.d.ts`, `webStandardStreamableHttp.d.ts`).
  - Stdio (`StdioServerTransport`).

### SDK v2, which has 2026-07-28 support

- **Packages:** `@modelcontextprotocol/server`, `client`, `core`, plus optional adapters (`node`, `express`, `hono`, `fastify`) and `server-legacy`. Stable `@modelcontextprotocol/server@2.0.0` shipped 2026-07-27, and the latest is 2.4.0 from 2026-10-23 ([releases](https://github.com/modelcontextprotocol/typescript-sdk/releases)).
- **2026-07-28 features:** The [v2 beta notes](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.0.0-beta.1) list the stateless core, MRTR, `Mcp-Method`/`Mcp-Name` headers, `ttlMs`/`cacheScope`, and "Both eras at once". v2 passes the conformance suite except tasks.
- **Serving:** `serveStdio(factory)` for stdio and `createMcpHandler(factory)` for HTTP. The HTTP handler uses web-standard `Request`/`Response` and builds a fresh server per request. "By default the handler also serves 2025-era traffic per request." `legacy: 'reject'` makes the server modern-only ([protocol versions](https://ts.sdk.modelcontextprotocol.io/v2/protocol-versions)).
- **Upgrade notes** ([upgrade guide](https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2)):
  - Requires Node 20+ and `zod ^4.2.0`. The project's `zod ^4.6.7` and Node `>=24` both qualify.
  - `inputSchema` and `outputSchema` take Standard Schema objects, e.g. `z.object({...})`, rather than raw shapes.
  - "Upgrading alone doesn't serve 2026-07-28. You must change the entry point."
  - "`createMcpHandler` doesn't check `Host` or `Origin` headers." You must add that check yourself, because the spec makes it a MUST.
  - Codemod: `npx @modelcontextprotocol/codemod@latest v1-to-v2 .`
- **Unresolved:** the upgrade guide says legacy clients "need the old transport, which you route with `isLegacyRequest`". The protocol-versions page says the handler serves 2025-era traffic by default. Most likely both are true: stateless legacy traffic is handled, and *session-based* legacy traffic needs the legacy transport. That reading is my inference and needs confirming on the v2 "Sessions, state, scaling" page, which I did not read.

---

## 3. What hosts support today

### 3.1 ChatGPT (web: custom MCP server / plugins, formerly "developer mode" / apps)

From [Add custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server) and [Connect and test your plugin](https://developers.openai.com/plugins/deploy/connect-chatgpt):

- **Where:** "Use ChatGPT on the web." Add the server under ChatGPT Plugins → "Add custom MCP server". Workspace permissions apply.
- **Transports:** "Supported MCP protocols: SSE and streaming HTTP." The endpoint must be "a public HTTPS endpoint or Secure MCP Tunnel".
- **Protocol era:** ChatGPT supports "Streamable HTTP using `initialize`, or … MCP 2.0 HTTP (protocol version `2026-07-28`)". The docs say this about MCP Events specifically, so treat it as evidence that ChatGPT speaks both eras ([Plugins full docs, MCP Events](https://developers.openai.com/plugins/llms-full.txt)).
- **Tools:** "ChatGPT supports both read and write tools … Any tools your app exposes (including write actions) are available, subject to confirmation settings."
- **Confirmation:** "We respect the `readOnlyHint` tool annotation … **Tools without this hint are treated as write actions**." Write actions require confirmation by default.
- **Instructions:** ChatGPT uses the MCP `instructions` field: "Keep the first 512 characters self-contained." Refresh pulls "new tools, descriptions, and server instructions".
- **Prompts and resources:** OpenAI's [MCP server concept page](https://developers.openai.com/plugins/concepts/mcp-server) lists tools, resources, prompts and instructions as things a server *can* expose, but says "**Plugins primarily use tools**." I found no OpenAI doc describing how ChatGPT surfaces MCP prompts or (non-UI) resources to the user or the model. Resources are used for MCP Apps UI (`ui://` templates). **Assume ChatGPT's model sees tools only.**
- **Results:** `structuredContent` is "concise data the model can inspect", `content` is text for the model, and `_meta` is "client-specific data hidden from the model" ([Build an MCP server](https://developers.openai.com/plugins/build/mcp-server)).

#### Can ChatGPT run stdio servers? Is "GPT Sites" the way?

- **ChatGPT Sites** is a hosting product. "Use … Sites to host its MCP server", and publishing the Site creates a plugin ([Codex/ChatGPT MCP page](https://developers.openai.com/codex/mcp)). Custom GPT actions are migrated by rebuilding them "as a new Sites plugin" ([same page](https://developers.openai.com/codex/mcp)). The server runs on OpenAI-hosted Sites infrastructure and is reached remotely. **Nothing in these sources says Sites launches a stdio process on the user's machine.** I could not fetch the help-center article [Hosting a plugin with ChatGPT Sites](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites) directly (HTTP 403); the search snippets of it agree. **Verdict: the belief is refuted as stated.** Sites is a way to *host* a remote MCP server, not a stdio runner. The confusion probably comes from the GPT→Sites migration path.
- **Ways ChatGPT does reach stdio servers:**
  1. **ChatGPT desktop app as a Codex host:** "The ChatGPT desktop app, Codex CLI, and IDE extension support MCP servers and share MCP configuration." Supported features include "STDIO servers: Servers that run as a local process", configured in `~/.codex/config.toml` ([Codex MCP](https://developers.openai.com/codex/mcp)). Codex reads server `instructions` too. This works only in local threads, not on ChatGPT web.
  2. **Secure MCP Tunnel:** `tunnel-client init --sample sample_mcp_stdio_local --mcp-command "python /path/to/server.py"` lets ChatGPT, Codex or the Responses API call a stdio server through an outbound-only tunnel. Limits: 120 s request deadline, 10 MiB envelope, 600 requests per minute. It "does not support public plugin submission" ([Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)).
  3. **Desktop-only plugins:** `mcp.json` with `"type": "stdio"`. They are installable only from the ChatGPT desktop app and usable "only in threads that run locally". "**Local MCP submissions are limited to approved partners**" ([Submit desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only)).

### 3.2 Claude Desktop and claude.ai

From [Build an MCP server for Claude](https://claude.com/docs/connectors/building/index.md), [Add an unlisted connector](https://claude.com/docs/connectors/custom/add-unlisted.md) and [MCPB](https://claude.com/docs/connectors/building/mcpb.md):

- **Remote connectors:** Streamable HTTP is preferred and legacy HTTP+SSE is accepted. Anthropic's infrastructure connects to the server, so it must be internet-reachable or behind an MCP tunnel. The same connector infrastructure backs claude.ai, Desktop, mobile, Cowork and Claude Code.
- **Local servers:** Desktop extensions (`.mcpb`) run "on the user's machine over stdio". "Node.js is strongly recommended", and a Node runtime is bundled. The classic `claude_desktop_config.json` stdio config still exists ([connect local servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers)).
- **Supported features:** "Tools, prompts, and resources"; text and image tool results; text and binary resources.
- **Not supported:** "Resource subscriptions, Sampling, Advanced or draft capabilities."
- **Protocol era:** The docs cite the 2025-03-26, 2025-06-18 and 2025-11-25 authorization specs and do not mention 2026-07-28. **Assume legacy era for claude.ai/Desktop custom connectors** unless verified otherwise. Claude Code's v2 runtime does negotiate 2026-07-28 with "claude.ai connector servers" (see §3.3), so that part of the connector path is modern-capable.
- **Annotations:** "All MCP tools must declare both of these annotations: `readOnlyHint` … `destructiveHint`" ([MCP orientation](https://claude.com/docs/connectors/building/mcp.md)). "Read-only tools can run without per-call confirmation, and destructive tools always prompt" ([review criteria](https://claude.com/docs/connectors/building/review-criteria.md)).
- **Limits:** Tool results up to about 150,000 characters; tool call timeout 240 s.
- **How prompts and resources appear in the Desktop UI:** not described in the pages I read. By spec they are user-selected, not model-invoked.

### 3.3 Claude Code

From [Claude Code MCP docs](https://code.claude.com/docs/en/mcp.md):

- **Transports:** stdio (local process), HTTP (`streamable-http` alias), SSE (deprecated) and WebSocket.
- **Protocol:** There are two client runtimes. "The v2 runtime is the same code on MCP TypeScript SDK 2.0, which adds MCP protocol revision 2026-07-28." v2 is used on Claude Code v2.1.232+ when feature flags are fetched, and by default on v2.1.274+ otherwise. On v2 it "asks HTTP, stdio, and claude.ai connector servers whether they support the newer revision and uses it with those that do". `MCP_SDK_GENERATION` and `MCP_PROTOCOL_NEGOTIATION` override this. **Claude Code is dual-era.**
- **Tools** are model-invoked. With **tool search**, the default, "Only tool names and server instructions load at session start." Server instructions and upfront descriptions are cut at 4,096 characters, and descriptions loaded through tool search at 16,384 characters. `_meta["anthropic/alwaysLoad"]` forces a tool to load upfront.
- **Annotations:** `readOnlyHint` means Claude Code "runs the tool's calls in parallel with other read-only calls". `readOnlyHint` or `idempotentHint` lets Claude Code retry a call that was in flight when the connection dropped.
- **Prompts** become user slash commands (`/mcp__server__prompt`). "Prompt results are injected directly into the conversation." They are user-initiated.
- **Resources:** The user `@`-mentions them and they are attached. Also, "Claude Code automatically provides tools to list and read MCP resources when servers support them", so the model can reach them indirectly through generic list/read tools.
- **Limits:** Warning above 10k tokens. Default cap 25k tokens (`MAX_MCP_OUTPUT_TOKENS`). Text results over 50,000 characters are saved to a file. `isError` text is truncated above about 11k characters.

### 3.4 Cursor

From [Cursor MCP docs](https://cursor.com/docs/mcp.md):

- **Transports:** stdio, SSE and Streamable HTTP.
- **Feature table:** Tools, Prompts, Resources, Roots, Elicitation and the Apps extension are all listed as "Supported". Prompts are described as "Templated messages and workflows for users".
- "Cursor automatically uses MCP tools listed under `Available Tools` when relevant." Approval is required by default. "Auto-review" mode runs allowlisted tools and sends the rest through a classifier.
- **Protocol era:** not stated anywhere I found. **Unknown whether Cursor speaks 2026-07-28.** Annotation handling is also not documented.

### 3.5 Which primitives reach the model

| Host | Tools → model | Prompts | Resources | stdio | Streamable HTTP | 2026-07-28 |
| - | - | - | - | - | - | - |
| ChatGPT web | Yes | Not documented | Not documented (Apps UI only) | No (tunnel only) | Yes (public HTTPS) | Yes (per Events doc) |
| ChatGPT desktop / Codex | Yes | Not listed | Not listed | Yes | Yes | Not stated |
| Claude.ai / Desktop | Yes | Supported (user-selected) | Supported | Yes (MCPB / config) | Yes (remote) | Not stated |
| Claude Code | Yes (tool search) | User slash commands | User `@` + generic read tools | Yes | Yes | Yes (v2 runtime) |
| Cursor | Yes | Supported (user) | Supported | Yes | Yes | Not stated |

**Only tools are model-invoked across every host.** Prompts are user-triggered by spec and in practice. Resources depend on the user or on host-specific generic tools.

---

## 4. Is there a clearly better stack than TypeScript?

No.

- The TypeScript SDK is **Tier 1** alongside Python, C#, Go, Rust and Ruby ([SDKs](https://modelcontextprotocol.io/docs/sdk)).
- TypeScript v2 was the first to support 2026-07-28. Its beta came 2026-06-30 and stable 2026-07-27 ([releases](https://github.com/modelcontextprotocol/typescript-sdk/releases)).
- Python v2.x and Go v1.7+ also ship 2026-07-28 support ([python-sdk releases](https://github.com/modelcontextprotocol/python-sdk/releases), [go-sdk releases](https://github.com/modelcontextprotocol/go-sdk/releases)). They are equal alternatives, not better ones.
- TypeScript has extra advantages here:
  - Claude Code's MCP client *is* TS SDK v2.
  - Claude Desktop's MCPB "strongly recommend[s]" Node and bundles it.
  - v2's web-standard handler runs unchanged on Node, Bun, Deno and Workers ([v2 beta notes](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.0.0-beta.1)).
  - Zod 4 is already in the project.
- Go or Rust would mainly buy single-binary distribution. For a pure-logic server that matters less than ecosystem fit.

---

## Implications for Ultrathinking

1. **Move from `@modelcontextprotocol/sdk` 1.32 to `@modelcontextprotocol/server` v2** if the server should speak 2026-07-28. v1 will never support it. Use `serveStdio(createServer)` and `createMcpHandler(createServer)`, and keep the default dual-era setting so legacy hosts still work. Do not use `legacy: 'reject'`: per the compatibility matrix, legacy clients fail against modern-only servers. The project's Node and Zod versions already meet v2's requirements. If staying on 1.32 for now, stateless HTTP needs `sessionIdGenerator: undefined`. That serves every host today in the legacy era, and dual-era clients fall back to it.
2. **Make the Thought mechanism a tool.** Tools are the only primitive every host puts in front of the model. Prompts and resources are at most optional extras for users. A prompt such as "think about X with Ultrathinking" could be a Claude Code slash command, but it is invisible in ChatGPT.
3. **Set all four annotations explicitly:** `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`. ChatGPT treats tools without `readOnlyHint` as write actions and asks for confirmation, which would wreck a multi-call thinking loop. Claude's directory requires `readOnlyHint` and `destructiveHint`. Claude Code runs read-only calls in parallel and retries idempotent ones.
4. **Being Stateless is now spec-aligned.** It is not a workaround. The spec's guidance for cross-call state is to pass it in arguments, and "the model is responsible for carrying [it] forward". This matches **Transcript**-only Thoughts.
5. **Return `structuredContent` with an `outputSchema` and also a text block.** The spec says SHOULD. Hosts differ in what the model actually reads. ChatGPT documents both as model-visible and `_meta` as hidden. Keep results small: about 25k tokens or 50k characters in Claude Code, 150k characters in claude.ai, 10 MiB through tunnels.
6. **Put usage guidance in server `instructions` and lead with the key sentence.** ChatGPT and Codex read the first 512 characters, and Claude Code cuts at 4,096 and uses instructions to drive tool search. In 2026-07-28, instructions are returned by `server/discover`.
7. **Use `isError: true` for invalid Thought arguments** so the model can self-correct, rather than JSON-RPC errors.
8. **HTTP hardening is on us.** The spec requires `Origin` validation and v2's `createMcpHandler` doesn't do it. Bind to 127.0.0.1 locally. Keep the tool list static, in deterministic order, with a long `ttlMs` and `cacheScope: "public"`.
9. **Distribution per host:**
   - stdio: Claude Code, Cursor, Claude Desktop (config or MCPB) and ChatGPT desktop/Codex.
   - Public HTTPS Streamable HTTP: ChatGPT web and claude.ai remote connectors.
   - ChatGPT Sites is not needed. Hosting on Sites is possible, but it would mean rebuilding the server inside Sites rather than shipping this codebase.
10. **No sampling is the right choice:** it is deprecated in 2026-07-28 and unsupported in Claude's connectors.

### Open questions / not verified

- Whether Cursor and claude.ai/Desktop custom connectors negotiate 2026-07-28. Their docs don't say.
- How each host passes `structuredContent` versus `content` to the model, and whether it is passed at all. Only OpenAI documents this.
- How v2 handles session-based legacy clients: the `isLegacyRequest` versus default-handler discrepancy in §2.
- The full text of the OpenAI help-center Sites articles, which returned 403. The conclusions above rest on developers.openai.com pages and search snippets.
