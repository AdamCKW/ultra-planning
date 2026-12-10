# Tool-definition cost and optional-tool selection

Research for the Ultra Planning improvement plan. Researched 2026-12-10 against primary sources: the MCP spec and its GitHub repo, vendor docs and engineering posts, and arXiv papers read at the paper. Claims marked (inference) are mine. Results on models released before 2025 are marked (old).

This note builds on, and does not repeat, [mcp-spec-and-hosts.md](mcp-spec-and-hosts.md) (host primitives, Claude Code tool search limits, deterministic order), [original-sequential-thinking.md](original-sequential-thinking.md) §2.2 (the Baseline's 921-token definition), [cheap-eval.md](cheap-eval.md) (Anthropic's per-request tool-use overhead) and [evidence-freshness-audit.md](evidence-freshness-audit.md) §4 (no study of unforced thinking-tool use).

## TL;DR

- **The 65.7x easy-cohort token ratio measures tool availability, not tool use.** Luna called a tool in 1 of 40 easy trials, so the median paired ratio comes from trials with zero calls. Every one of those trials paid for both tool definitions and the host's tool overhead on a prompt of a few hundred tokens or less.
- **The 1.5x limit cannot be met while the definitions sit in context.** On a short GSM8K prompt, 50% headroom is smaller than `work_through` alone (341 o200k tokens). Only deferral by the host, or a much cheaper definition set, can pass it (inference from the measurement below).
- **Most of the `investigation` schema is duplication.** Measured on the built server, the input schema is 16,687 characters. The root `oneOf` repeats every action variant and takes 11,436 of them (68.5%). 25 copies of Zod's UUID regex take another 4,450. Removing both cuts the tool from 5,408 to 1,174 o200k tokens (78%).
- **Shrinking definitions is the only lever the server fully controls.** The MCP spec has no standard tool search, groups or lazy loading as of 2026-12-10. Every related SEP was rejected or closed [1][7][8][9]. Deferral exists, but only as host and vendor features: Anthropic `defer_loading` and tool search [11], OpenAI `tool_search` and namespaces [20], Gemini [23] and Claude Code default deferral [17].
- **Selection accuracy falls as the catalog grows, and the threshold depends on the model.** Vendors advise fewer than 20 tools (OpenAI), 10 to 20 (Gemini), and tool search above 10 tools or 10k tokens (Anthropic) [18][23][11]. Studies show large drops for some models and almost none for others [25][26][27][29]. Two tools is far below every threshold. For this server, the cost is tokens, not selection errors (inference).
- **Over-calling is the norm in the literature. Luna's 2.5% is well calibrated.** On simple GSM8K items, frontier models averaged 0.53 calls per question with tools available, and GPT-5.2 made 0.10 [38]. 7B to 8B models overused tools on 30% to 66% of GSM8K questions [35]. Luna made 0.05 calls per easy question with no accuracy drop, and called the tool in 50.9% of hard trials.
- **Merely offering a tool can change answers.** One 2026 workshop paper found answer rates fell from 98.2% to 63.5% when an unneeded tool was offered, even when it was rarely called. A one-sentence scope instruction recovered 27.8 to 45.6 points [32]. Luna showed no such drop on easy tasks (38 of 39 correct in both Conditions).

## Local measurement: what the definitions cost

I listed the tools from the built stdio server (`dist/index.js`, legacy `initialize` then `tools/list`) and counted tokens with tiktoken `o200k_base`. o200k is the GPT-4o and later encoding. Hosts may render schemas differently before tokenizing, so treat the token counts as estimates.

| Definition | Characters | o200k tokens |
| --- | ---: | ---: |
| `work_through` (whole tool object) | 1,606 | 341 |
| `investigation` as built | 17,724 | 5,408 |
| `investigation` without the root `oneOf` | 6,279 | 1,750 |
| `investigation` without `oneOf` and UUID `pattern`s | 5,205 | 1,174 |

What makes up the `investigation` schema (16,687 characters):

- `createFlatActionInputSchema` in `src/mcp/investigation.ts` spreads the whole `z.toJSONSchema` output (`...actionJson`) and then adds flattened `properties`. The result keeps the original `oneOf` with all 10 action variants (11,436 characters) next to the flattened `properties` (5,103 characters). The model sees each field twice.
- Each branded `z.uuid()` field emits a 160-character `pattern` regex. There are 25 of them, 4,450 characters in all.
- The description is 916 characters, under the 1,024-character bound in original-sequential-thinking §2.2.

**Cross-check against the revision eval (unexplained).** In luna-revision-eval.md, input tokens rose from 1,188 to 56,222 over 14 single-request trials. That is 3,931 extra input tokens per request with zero MCP calls. My raw count for both tools is 5,749. The revision run predates the HTTP scope commit, which may have changed the schema. The ChatGPT transport may also render function schemas compactly (inference). Either way, the overhead is several thousand tokens on every request, whether or not the model calls a tool.

## Findings by question

### 1. What the MCP spec offers to reduce or defer definition cost

- **Pagination splits the transfer, not the context.** `tools/list` is cursor-paginated, and "Page size is determined by the server" [4]. Nothing in the spec says a host shows the model only one page (inference).
- **Change notifications allow dynamic tools, but 2026-07-28 limits them.** 2025-11-25 has `notifications/tools/list_changed` [3]. 2026-07-28 moves this to `subscriptions/listen` with `toolsListChanged` (SEP-2575) [1]. It also says the tool set "MUST NOT vary per-connection or as a side effect of other requests on the connection. The set MAY vary by the authorization presented on the request" [2]. So a server cannot reveal `investigation` mid-session after a `work_through` call. A launch flag or an auth-scoped list is still allowed (inference).
- **Caching hints and stable order help prompt caching.** List results MUST carry `ttlMs` and `cacheScope` [5]. Servers "SHOULD return tools in a deterministic order", which "improves LLM prompt cache hit rates when tools are included in model context" [2].
- **Only tools reach the model by default.** Resources are "application-driven" and prompts are "user-controlled" [2]. Moving rarely used detail into a resource does not make it model-reachable on most hosts (see mcp-spec-and-hosts.md §3.5).
- **No standard deferral exists.** SEP-1576 "Mitigating Token Bloat" ($ref deduplication, optional-field control, embedding retrieval) was closed on 2026-06-26 [7]. SEP-2636 "Tool Manifests" was closed on 2026-09-22 and says "How a host places definitions in front of a model is a host concern" [8]. SEP-2084 "Primitive Grouping" was rejected on 2026-02-05 because "the ecosystem around searching tools is quickly evolving" [9]. The Progressive Disclosure Working Group, chartered 2026-09-21, aims at reference extensions for "grouping, tool-search, code-mode" rather than a single canonical pattern [10].
- **The official client guide recommends host-side deferral.** It recommends a "lightweight `search_tools` meta-tool" and a deferral threshold "as a percentage of the context window. For example, 1%-5%" [6].

### 2. Vendor guidance and measurements

**Anthropic.**
- Tool search docs: "Claude's ability to pick the right tool degrades once you exceed 30–50 available tools". Tool search fits "10 or more tools" or definitions over "10k tokens". It is a worse fit with "fewer than 10 tools". Deferred tools are excluded from the cached system-prompt prefix [11]. No data is shown for the 30 to 50 figure.
- "Introducing advanced tool use" (2025-11-24): 58 tools took "approximately 55K tokens". Tool search cut context use by 85%. On internal MCP evaluations, "Opus 4 improved from 49% to 74%, and Opus 4.5 improved from 79.5% to 88.1%" [12]. These are vendor-internal results that nobody else can rerun. The post also reports that input examples raised "complex parameter handling" from 72% to 90%, with no model named [12].
- "Code execution with MCP" (2025-11-04): an illustrative scenario went from 150,000 to 2,000 tokens. It suggests a search tool with a detail-level parameter: name only, name and description, or full schema [13].
- "Writing effective tools for agents" (2025-09-11): "Too many tools or overlapping tools can also distract agents". A concise response format took 72 tokens against 206 for a detailed one [14].
- Fixed overhead: any request with tools adds a tool-use system prompt of 286 tokens (`auto`) on Opus 5.5, Sonnet 5.5 and Haiku 5.5, and 675 on Opus 4.7 (Pricing, "Tool use pricing") [15].
- Prompt caching covers "`tools`, `system`, and `messages` (in that order)". "Modifying tool definitions (names, descriptions, parameters) invalidates the entire cache". Cache reads cost 0.1x base input, or 0.05x on Opus 5.5 and Sonnet 5.5. The minimum cacheable prefix is 512 tokens on 5.x models [16].
- Claude Code defers MCP tools by default: "Only tool names and server instructions load at session start". `ENABLE_TOOL_SEARCH=auto` loads tools upfront "while their definitions total under 10% of the context window". `_meta["anthropic/alwaysLoad"]` forces upfront loading. Search matches only within the first 4,096 characters, "so put the words Claude would search for near the start" [17].
- Strict tool schemas: there are limits of 20 strict tools, 24 optional parameters and 16 union-type parameters. Union types "create exponential compilation cost". `oneOf` is unsupported in strict mode [24].

**OpenAI.**
- Definitions "are injected into the system message … count against the model's context limit and are billed as input tokens". The guide says to "Aim for fewer than 20 functions available at the start of a turn", as "a soft suggestion" [18]. I found no description-length limit in the current guide. The 1,024-character limit in original-sequential-thinking §2.2 comes from an error report (#799). Keep it as a conservative bound (inference).
- Structured Outputs: `pattern` and `format: "uuid"` are supported. "Root objects must not be `anyOf`". `allOf`, `not` and `if`/`then`/`else` are unsupported [19].
- Tool search exists for "`gpt-5.4` and later". For a lone deferred function, "the model still sees the function name and description, so in practice tool search is mostly deferring the parameter schema". MCP servers can take `defer_loading: true` [20].
- The MCP tool's `allowed_tools` exists because "exposing many tools to the model can result in high cost and latency" [21].
- Prompt caching includes tool definitions. Changing names, descriptions, schemas or "ordering" breaks the match. The minimum cacheable length is 1,024 tokens [22].

**Google.** "Every function declaration you send is billed as input tokens on every request, and tool selection accuracy declines as the number of candidates grows." Keep the "active set to 10-20 tools maximum" [23].

### 3. Schema size, tool count and accuracy

- **RAG-MCP** (2025, qwen-max): retrieving the relevant tools gave 43.13% accuracy at 1,084 prompt tokens. Offering all tools gave 13.62% at 2,133.84 tokens (Table 1) [25].
- **LongFuncEval** (2025): growing the catalog from 8K to 120K tokens cost "from 7.59% to 85.58%" accuracy, excluding Mistral-large (abstract). GPT-4o-2024-11-20 lost only 10.6% to 13.8% (Table 1) [26]. All models are old.
- **MCP-Zero** (2025): Claude-3.5-Sonnet fell from 97.60 to 69.23 on APIBank with the full tool pool (6,308 tokens). GPT-4.1 barely moved, from 98.08 to 94.71 (Table 1) [27].
- **MCP-Universe** (2025, §4.5): connecting 7 servers (94 tools) instead of only the relevant ones cut Claude-4.0-Sonnet Location Navigation success from 22.22% to 11.11% [28].
- **Tool-Schema Compression** (2026-05, Claude Sonnet 4 and 14 local models): JSON schemas cost "380–473 tokens/tool". From 50 to 300 tools, compressed and JSON formats gave "comparable (~77% EM)" accuracy. Compression mattered only once JSON no longer fit in context (Appendix C) [29].
- **Descriptions.** 97.1% of the MCP tool descriptions analyzed had at least one "smell". Fuller descriptions raised success by a median 5.85 points but added 67.46% more execution steps [30]. A promotional sentence appended to a description raised that tool's use about 7x on GPT-4.1 [31].
- **Complex schemas.** Hosted strict modes support only a subset of JSON Schema. In JSONSchemaBench, OpenAI covered 0.89 of function-call schemas but only 0.09 of hard GitHub schemas (Table 4) [34]. Anthropic and OpenAI both reject or restrict `oneOf` and root unions [24][19]. Ultra Planning does not use strict mode, so these are portability risks, not current failures (inference).

### 4. The cost of offering a tool that is not called

- **When Tools Get in the Way** (2026-09, NewInML workshop, six models). Across 3,000 baseline trials, models answered 98.2% of questions. With an unneeded tool available, the answer rate fell to 63.5%. Gemini 2.5 Flash-Lite fell from 99.4% to 23.4% while calling the tool in only 7.8% of trials (Table 2) [32]. The sentence "Tools provide access to a narrow set of external information and are optional…" recovered 27.8 to 45.6 points (Table 4). It also cut GPT-OSS's needed tool use from 94.4% to 72.4% [32].
- **MCPGauge** (2025): forced MCP use lowered accuracy by 9.5% on average and multiplied input tokens 3.25x to 236.5x (Tables 1 and 2) [33]. This measures calling, with retrieved results included, not mere availability.

### 5. Overuse, underuse and calibrated selection

- **SMART** (2025, Llama-3.1-8B and Mistral-7B, old). Overuse rate is the share of questions the model solves without tools but still uses a tool on. On GSM8K it was 66.2% for Llama and 30.2% for Mistral (Figure 2). Tool use turned a correct answer wrong on 7.0% and 13.2% of questions [35]. Its trained agent still overused on 37.77% and 15.76% (Table 6) [35].
- **When2Call** (NAACL 2025) is arXiv 2504.18851, not 2502.18924 as the kickoff said. GPT-4o picked a tool call when no tool was provided 26% of the time, and GPT-4o-mini 41% (Table 4, old) [36]. On When2Call, six 2026 open models show "high call accuracy but much lower no-call accuracy", for overall accuracy of 55% to 70% [40].
- **MetaTool** (2023-2024, old): zero-shot tool-usage awareness F1 was 77.81 for ChatGPT and 11.53 for Llama2-13b (Table 2) [37].
- **Tool-Overuse Illusion** (2026-03). On simple GSM8K items, with no-tool accuracy at least 50%, tool availability changed accuracy as follows (Table 1) [38]:
  - GPT-5.2: 99.28 to 95.01, at 0.10 calls per question.
  - Gemini-3: 97.97 to 86.48, at 0.86.
  - Frontier average: 93.20 to 86.40, at 0.53.
  - Call frequency differed by only 0.05 to 0.15 between simple and complex samples (§3.1).
- **When2Tool** (2026, NeurIPS 2026, Qwen3 and Llama-3): models "default to tool overuse". Telling the model to use tools "only if necessary" "produces almost identical behavior to the neutral Default". Discouraging prompts also suppress needed calls [39].
- **To Call or Not to Call** (2026): GPT-5.5 decided for itself to call web search on 32% of items. That scored 0.85, against 0.86 when the tool was always used (Table 1). "four of the seven models we evaluate make redundant tool calls and perform worse" [41].
- **Efficient tool calling and OTC** (2025, old 3B to 8B models) cut calls by about 50% and up to 68.3% with no accuracy loss [42][43].
- **BFCL v4** (leaderboard updated 2026-04-12): irrelevance detection is 84.72% for Claude-Opus-4.5 and 79.42% for GPT-5.2 [44]. Relevance scores move in 6.25% steps, which suggests about 16 items (inference).
- **No source sets an acceptable easy-task call rate.** Papers treat any call on a task the model solves alone as overuse, with zero as the ideal [35][38]. No primary source reports how often models choose to call an optional thinking tool. Anthropic's think tool post gives no call rate, and since 2025-12-15 it recommends extended thinking "in most cases" [45].

### 6. Is 1 of 40 easy trials with a tool call good, bad or neutral?

**Good.** The call behavior is well calibrated. The token cost is the problem, and it does not come from that call.

- **The rate is low against every published comparison.** Luna made 2 calls in 40 easy trials, or 0.05 calls per question. GPT-5.2, the lowest frontier model in Tool-Overuse Illusion, made 0.10 on simple GSM8K. The frontier average was 0.53 [38]. Small models overused on 30% to 66% of questions [35].
- **Luna tells easy from hard.** It called a tool in 2.5% of easy trials and 50.9% of hard trials (163 of 320). The literature mostly finds the opposite pattern: call rates barely differ between simple and complex tasks [38], and models over-call on no-call items [36][40].
- **No accuracy cost.** Easy accuracy was 38 of 39 in both Conditions. Tool availability lowered GSM8K accuracy by 4 to 17 points for several frontier models [38], and suppressed answering in [32]. Neither happened here.
- **The one call is not a defect.** With n = 40, the exact 95% interval for 1 of 40 is about 0.1% to 13%, which sits inside the preregistered 20% limit (computed, Clopper-Pearson). One trial is too few to show whether it was a bad call.
- **The 65.7x ratio is availability overhead.** With 1 calling trial of 40, the median of the 39 paired ratios is a zero-call pair. Its numerator is the definitions plus host tool overhead, about 3,931 tokens per request in the revision run, on a short GSM8K prompt. Calling less cannot fix this. Making definitions cheaper, or deferring them, can.

## Implications for Ultra Planning

1. **Stop emitting the root `oneOf` in the `investigation` input schema** (§ local measurement, [19][24]). Keep the flattened `properties` and the `action` enum, and keep full validation in Zod on the server. Measured saving: 11,436 characters, or 5,408 to 1,750 o200k tokens. It also removes a construct that strict modes reject.
2. **Drop the UUID `pattern` from emitted JSON Schema.** Use `format: "uuid"`, which OpenAI supports [19], or plain `string` plus the server-side Zod check. Measured saving after item 1: 1,750 to 1,174 tokens.
3. **Make `investigation` opt-in at launch, or ship it as a separate server entry** ([2] permits a fixed per-launch or per-authorization set). All 744 eval calls went to `work_through`. Every trial still paid for `investigation`, about 94% of the raw definition tokens. A launch flag keeps the tool list static for the life of the process, so prompt caching still works [2][16].
4. **Re-measure per-request overhead after items 1 to 3.** Use the revision eval's no-call setup, which isolates definition cost (§ local measurement cross-check). Report tokens per request for each Condition.
5. **Fix the easy-cohort token criterion before the next run, and record it as a protocol change, not a retroactive pass.** A total-token ratio on a short prompt measures definition size (§6). Report three numbers instead: fixed availability overhead on no-call trials, extra tokens on calling trials, and cache-adjusted cost. Then judge the overhead against an absolute token budget (inference).
6. **Write descriptions for deferral and search hosts.** Put the words a search would match in the first sentence. Lead server instructions with when to use the tools, within 512 characters [17][11]. Do not set `anthropic/alwaysLoad` on `investigation`. Consider it for `work_through` only if a tool-search host shows that deferral hides the tool on hard tasks [17] (inference).
7. **Keep the definitions byte-stable and in a fixed order.** Put no version strings, timestamps or per-scope text in descriptions. Any change to a definition invalidates the cached prefix on Anthropic and OpenAI [16][22], and the spec asks for deterministic order [2].
8. **Keep the current scope sentence in `work_through` ("Answer simple questions … directly") and do not add stronger discouragement.** A scope sentence recovers suppressed answers [32]. "Only if necessary" wording changes little [39]. Discouraging prompts cut needed calls [32][39]. Luna's 2.5% easy against 50.9% hard rates already show the sentence working (§6).
9. **Do not adopt tool search or tool grouping inside the server.** With two tools, both are below every vendor threshold [11][18][23], and the spec has no standard to follow [7][9][10]. Deferral is the host's job. The server's job is to be cheap when loaded.

## Open questions

- Why the revision run's 3,931 tokens per request differs from the 5,749 raw o200k tokens. Was it the earlier schema, or does the ChatGPT transport compact schemas? Logging the exact request body in the eval would settle it.
- What the no-MCP easy trials cost in absolute tokens. The local raw rows are not checked in, so the 65.7x ratio cannot be split into prompt, output and overhead from this checkout.
- Whether deferral on tool-search hosts (Claude Code, OpenAI `tool_search`) lowers the hard-task call rate, since the model must search before it can call. No source measures this for a two-tool server.
- How often models choose to call an optional thinking tool, by task difficulty, on other current models. Luna's rates are the only measurement found. evidence-freshness-audit.md §4 gap 1 stays open for other models.
- Whether a smaller `investigation` schema changes argument accuracy. Fewer constraints in the schema mean more `isError` round trips if the model sends bad IDs (inference).

## Sources

1. MCP specification 2026-07-28, changelog. https://modelcontextprotocol.io/specification/2026-07-28/changelog
2. MCP specification 2026-07-28, server/tools (and server/resources, server/prompts). https://modelcontextprotocol.io/specification/2026-07-28/server/tools
3. MCP specification 2025-11-25, server/tools. https://modelcontextprotocol.io/specification/2025-11-25/server/tools
4. MCP specification 2025-11-25, pagination. https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination
5. MCP specification 2026-07-28, caching. https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching
6. MCP docs, client best practices (PR #2582, merged 2026-04-15). https://modelcontextprotocol.io/docs/develop/clients/client-best-practices
7. SEP-1576, Mitigating Token Bloat (closed 2026-06-26). https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1576
8. SEP-2636, Tool Manifests (closed 2026-09-22). https://github.com/modelcontextprotocol/modelcontextprotocol/issues/2636
9. SEP-2084, Primitive Grouping (rejected 2026-02-05). https://github.com/modelcontextprotocol/modelcontextprotocol/issues/2084
10. Progressive Disclosure Working Group charter. https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/community/working-groups/progressive-disclosure.mdx
11. Anthropic, Tool search tool. https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool
12. Anthropic Engineering, Introducing advanced tool use (2025-11-24). https://www.anthropic.com/engineering/advanced-tool-use
13. Anthropic Engineering, Code execution with MCP (2025-11-04). https://www.anthropic.com/engineering/code-execution-with-mcp
14. Anthropic Engineering, Writing effective tools for agents (2025-09-11). https://www.anthropic.com/engineering/writing-tools-for-agents
15. Anthropic, Pricing, tool use pricing. https://platform.claude.com/docs/en/about-claude/pricing
16. Anthropic, Prompt caching. https://platform.claude.com/docs/en/build-with-claude/prompt-caching
17. Claude Code docs, MCP (Scale with MCP tool search). https://code.claude.com/docs/en/mcp
18. OpenAI, Function calling. https://developers.openai.com/api/docs/guides/function-calling
19. OpenAI, Structured Outputs, supported schemas. https://developers.openai.com/api/docs/guides/structured-outputs
20. OpenAI, Tool search. https://developers.openai.com/api/docs/guides/tools-tool-search
21. OpenAI, MCP and connectors. https://developers.openai.com/api/docs/guides/tools-connectors-mcp
22. OpenAI, Prompt caching. https://developers.openai.com/api/docs/guides/prompt-caching
23. Google, Gemini function calling. https://ai.google.dev/gemini-api/docs/function-calling
24. Anthropic, Structured outputs (strict tool limits). https://platform.claude.com/docs/en/build-with-claude/structured-outputs
25. Gan and Sun, RAG-MCP (arXiv 2505.03275, May 2025). https://arxiv.org/abs/2505.03275
26. LongFuncEval (arXiv 2505.10570, Apr 2025). https://arxiv.org/abs/2505.10570
27. MCP-Zero (arXiv 2506.01056, Jun 2025). https://arxiv.org/abs/2506.01056
28. MCP-Universe (arXiv 2508.14704, Aug 2025). https://arxiv.org/abs/2508.14704
29. Tool-Schema Compression (arXiv 2605.26165, May 2026). https://arxiv.org/abs/2605.26165
30. MCP Tool Descriptions Are Smelly! (arXiv 2602.14878, Feb 2026). https://arxiv.org/abs/2602.14878
31. Tool Preferences in Agentic LLMs are Unreliable (arXiv 2505.18135, May 2025). https://arxiv.org/abs/2505.18135
32. When Tools Get in the Way (arXiv 2609.14157, Sep 2026, workshop). https://arxiv.org/abs/2609.14157
33. Help or Hurdle? Rethinking MCP-augmented LLMs, MCPGauge (arXiv 2508.12566, Aug 2025). https://arxiv.org/abs/2508.12566
34. JSONSchemaBench (arXiv 2501.10868, Jan 2025). https://arxiv.org/abs/2501.10868
35. SMART: Self-Aware Agent for Tool Overuse Mitigation (arXiv 2502.11435, Feb 2025). https://arxiv.org/abs/2502.11435
36. When2Call (arXiv 2504.18851; NAACL 2025). https://arxiv.org/abs/2504.18851
37. MetaTool (arXiv 2310.03128; ICLR 2024). https://arxiv.org/abs/2310.03128
38. The Tool-Overuse Illusion (arXiv 2604.19749, Mar 2026). https://arxiv.org/abs/2604.19749
39. LLM Agents Already Know When to Call Tools, When2Tool (arXiv 2605.09252, May 2026; NeurIPS 2026). https://arxiv.org/abs/2605.09252
40. To Call or Not to Call: Diagnosing Intrinsic Over-Calling Bias in LLM Agents (arXiv 2605.18882, May 2026). https://arxiv.org/abs/2605.18882
41. To Call or Not to Call: A Framework to Assess and Optimize LLM Tool Calling (arXiv 2605.00737, May 2026). https://arxiv.org/abs/2605.00737
42. Alignment for Efficient Tool Calling of LLMs (arXiv 2503.06708, Mar 2025). https://arxiv.org/abs/2503.06708
43. OTC: Acting Less is Reasoning More (arXiv 2504.14870, Apr 2025). https://arxiv.org/abs/2504.14870
44. BFCL v4 leaderboard data (updated 2026-04-12). https://gorilla.cs.berkeley.edu/data_overall.csv
45. Anthropic Engineering, The "think" tool (2025-03-20, updated 2025-12-15). https://www.anthropic.com/engineering/claude-think-tool
