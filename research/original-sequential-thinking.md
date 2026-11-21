# The original sequential-thinking MCP server: how it works, where it fails, and what else exists

Research for ticket `.scratch/better-thinking-mcp/issues/02-original-server-research.md`.
Snapshot taken 2026-11-03. Vocabulary follows `GLOSSARY.md`.

Sources, abbreviated below:

- **[main]**: `modelcontextprotocol/servers`, branch `main` at commit `33c3608` (2026-10-24). This is published npm `@modelcontextprotocol/server-sequential-thinking@2.0.0`. Files: [`src/sequentialthinking/index.ts`](https://github.com/modelcontextprotocol/servers/blob/main/src/sequentialthinking/index.ts), [`lib.ts`](https://github.com/modelcontextprotocol/servers/blob/main/src/sequentialthinking/lib.ts), [`README.md`](https://github.com/modelcontextprotocol/servers/blob/main/src/sequentialthinking/README.md), [`CHANGELOG.md`](https://github.com/modelcontextprotocol/servers/blob/main/src/sequentialthinking/CHANGELOG.md).
- **[v2.3]**: the same files on branch [`v2/main`](https://github.com/modelcontextprotocol/servers/tree/v2/main/src/sequentialthinking). This is the unreleased v2.3.0, tracked in [#5274](https://github.com/modelcontextprotocol/servers/issues/5274).
- **[orig]**: the December 2024 version, at commit [`91f1a0a`](https://github.com/modelcontextprotocol/servers/blob/91f1a0ac6efdb2929c63353ea3d4a9012a13f4b1/src/sequentialthinking/index.ts).
- `#NNNN` means an issue in `modelcontextprotocol/servers`, for example `https://github.com/modelcontextprotocol/servers/issues/NNNN`.

---

## 1. How the server works

### 1.1 Tool identity

- The server registers one tool, named **`sequentialthinking`** (no underscore), with title "Sequential Thinking" [main `index.ts` L53–56].
- The README calls it `sequential_thinking`. That is a known documentation bug, filed as #5204 and fixed in v2.3.
- Server info: `name: "sequential-thinking-server"` [main L46–49].
- Transport: stdio only, through the SDK v2 `serveStdio`. It answers both 2025-era (`initialize`) clients and 2026-07-28 (`server/discover`) clients [main L1–10, L191–204; CHANGELOG 2.0.0]. It needs Node 24 or later [CHANGELOG 2.0.0].

### 1.2 Exact input schema (Zod, main)

| Field | Type | Required | `.describe()` text |
|---|---|---|---|
| `thought` | string | yes | "Your current thinking step" |
| `nextThoughtNeeded` | `coercedBoolean` (boolean, or "true"/"false" string, case-insensitive) | yes | "Whether another thought step is needed" |
| `thoughtNumber` | `z.coerce.number().int().min(1)` | yes | "Current thought number (numeric value, e.g., 1, 2, 3)" |
| `totalThoughts` | `z.coerce.number().int().min(1)` | yes | "Estimated total thoughts needed (numeric value, e.g., 5, 10)" |
| `isRevision` | coercedBoolean | no | "Whether this revises previous thinking" |
| `revisesThought` | coerce int ≥1 | no | "Which thought is being reconsidered" |
| `branchFromThought` | coerce int ≥1 | no | "Branching point thought number" |
| `branchId` | string | no | "Branch identifier" |
| `needsMoreThoughts` | coercedBoolean | no | "If more thoughts are needed" |

Source: [main `index.ts` L24–37, L111–147].

- The coercion exists because models often send `"1"` or `"true"` as strings (see §2.1).
- `coercedBoolean` is built as a union plus a transform, not with `z.preprocess`. The comment says this keeps `nextThoughtNeeded` in the JSON Schema `required` list [L24–25]. That choice fixes regression #4651.
- The output schema is declared as `{thoughtNumber, totalThoughts, nextThoughtNeeded, branches: string[], thoughtHistoryLength}` [L157–163].
- Annotations: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false` [L148–156; #4721].

### 1.3 Tool description text

**Published version (2.0.0, 2,781 characters)**, verbatim from [main `index.ts` L57–110]:

```
A detailed tool for dynamic and reflective problem-solving through thoughts.
This tool helps analyze problems through a flexible thinking process that can adapt and evolve.
Each thought can build on, question, or revise previous insights as understanding deepens.

When to use this tool:
- Breaking down complex problems into steps
- Planning and design with room for revision
- Analysis that might need course correction
- Problems where the full scope might not be clear initially
- Problems that require a multi-step solution
- Tasks that need to maintain context over multiple steps
- Situations where irrelevant information needs to be filtered out

Key features:
- You can adjust total_thoughts up or down as you progress
- You can question or revise previous thoughts
- You can add more thoughts even after reaching what seemed like the end
- You can express uncertainty and explore alternative approaches
- Not every thought needs to build linearly - you can branch or backtrack
- Generates a solution hypothesis
- Verifies the hypothesis based on the Chain of Thought steps
- Repeats the process until satisfied
- Provides a correct answer

Parameters explained:
- thought: Your current thinking step, which can include:
  * Regular analytical steps
  * Revisions of previous thoughts
  * Questions about previous decisions
  * Realizations about needing more analysis
  * Changes in approach
  * Hypothesis generation
  * Hypothesis verification
- nextThoughtNeeded: True if you need more thinking, even if at what seemed like the end
- thoughtNumber: Current number in sequence (can go beyond initial total if needed)
- totalThoughts: Current estimate of thoughts needed (can be adjusted up/down)
- isRevision: A boolean indicating if this thought revises previous thinking
- revisesThought: If is_revision is true, which thought number is being reconsidered
- branchFromThought: If branching, which thought number is the branching point
- branchId: Identifier for the current branch (if any)
- needsMoreThoughts: If reaching end but realizing more thoughts needed

You should:
1. Start with an initial estimate of needed thoughts, but be ready to adjust
2. Feel free to question or revise previous thoughts
3. Don't hesitate to add more thoughts if needed, even at the "end"
4. Express uncertainty when present
5. Mark thoughts that revise previous thinking or branch into new paths
6. Ignore information that is irrelevant to the current step
7. Generate a solution hypothesis when appropriate
8. Verify the hypothesis based on the Chain of Thought steps
9. Repeat the process until satisfied with the solution
10. Provide a single, ideally correct answer as the final output
11. Only set nextThoughtNeeded to false when truly done and a satisfactory answer is reached
```

Two small inconsistencies in the published text: it uses `total_thoughts` and `is_revision` (snake_case) while the schema fields are camelCase.

**Upcoming version (v2.3, 1,009 characters).** The "Key features" and "Parameters explained" sections are removed, and "You should" shrinks to five rules. The goal is to stay under OpenAI's 1,024-character limit on tool descriptions (#799) and to cut duplicated tokens (#4507) [v2.3 `index.ts` L57–77]. The five rules:

```
1. Estimate totalThoughts up front and adjust it up or down as you go; thoughtNumber may exceed it
2. Question or revise earlier thoughts (isRevision with revisesThought), or branch (branchFromThought with branchId)
3. Express uncertainty, and ignore information irrelevant to the current step
4. Generate a solution hypothesis, verify it against the earlier steps, and repeat until satisfied
5. Set nextThoughtNeeded to false only when truly done and a satisfactory answer is reached
```

### 1.4 State it keeps

All state lives in the `SequentialThinkingServer` class [main `lib.ts` L15–25]:

- `thoughtHistory: ThoughtData[]` is an append-only list of every accepted call.
- `branches: Record<string, ThoughtData[]>` uses a null prototype, so `__proto__` works as a branch id (#4813). A thought goes into a branch only when the call sets **both** `branchFromThought` and `branchId` [L105–110].
- `serveStdio` builds a new server for each connection, so history lasts exactly as long as the client connection [main `index.ts` L39–44; CHANGELOG 2.0.0].
- In 2.0.0 nothing ever clears the history. The maintainers confirmed this in #2321, and #2912 reports memory growth to 10 GB or more. v2.3 adds `MAX_THOUGHT_HISTORY` (default 1000), which evicts the oldest thoughts first [v2.3 `lib.ts` L15–41, L157–169].

**What the server does with the state: almost nothing.**

- The stored history is never read back to the model. It only produces two numbers in the reply: `thoughtHistoryLength` and the list of branch ids.
- The only logic that changes values: if `thoughtNumber > totalThoughts`, the server raises `totalThoughts` to `thoughtNumber` [L91–93].
- No field is checked against history. `revisesThought` can name a thought that never existed, `branchFromThought` can point anywhere, and thought numbers can repeat or skip.
- `isRevision`, `revisesThought` and `branchFromThought` only change the label on the stderr log. `needsMoreThoughts` is accepted and then ignored entirely [L27–82, L84–129].
- Side effect: unless `DISABLE_THOUGHT_LOGGING=true`, each thought is printed to **stderr** in a box drawn with chalk [L20–25, L95–101]. The host sees this, not the model.

### 1.5 What it returns

On success, `content[0].text` is pretty-printed JSON, also sent as `structuredContent` [main `index.ts` L165–179; `lib.ts` L112–129]:

```json
{
  "thoughtNumber": 3,
  "totalThoughts": 5,
  "nextThoughtNeeded": true,
  "branches": ["alt-a"],
  "thoughtHistoryLength": 3
}
```

- **The thought text is not echoed back.** The reply contains no guidance, no next step and no critique. It only reflects the bookkeeping fields the model just sent.
- On an internal error, the reply is `{"error": "...", "status": "failed"}` with `isError: true` [L130–146].
- A schema violation is rejected by the SDK with JSON-RPC `-32602`, and the message names the field first [CHANGELOG 2.0.0].
- The December 2024 version [orig] returned the same five fields. It validated arguments by hand and threw `"Invalid thoughtNumber: must be a number"`, which is the root of the most common complaint (§2.1).

**Conclusion:** the server's whole effect on reasoning comes from three things:

1. The tool description, which acts as an injected prompt.
2. The model writing its reasoning into the `thought` argument, where it then sits in the Transcript.
3. The tool-call loop, driven by `nextThoughtNeeded`.

The server-side state is functionally inert from the model's point of view.

---

## 2. Documented failure modes and user complaints

### 2.1 Type-coercion failures (the most frequent bug class)

- Models send `"1"` for integers and `"true"` for booleans. The old manual validator rejected these with errors like `Invalid thoughtNumber: must be a number`.
- Clients affected:
  - Gemini CLI: #2319
  - LibreChat: #2473
  - Claude Code on Sonnet 4.5: #2792 and #2905, plus [anthropics/claude-code#56539](https://github.com/anthropics/claude-code/issues/56539)
- Booleans failed the same way under Zod (#2319, comment by FiskPay).
- In #2905 the reporter says Claude "doesn't seem to retry, it just moves on without using sequential-thinking". **A failed call silently drops the structured thinking.**
- Fix history:
  - Parameter descriptions now carry examples, chosen as "positive-only examples" (#2598).
  - Coercion added with `z.coerce` (#3428 / PR #3533).
  - That change caused a regression: `nextThoughtNeeded` dropped out of `required` in the advertised schema, while the server still required it at runtime (#4651). It was fixed with the union+transform `coercedBoolean`.

### 2.2 The description is too long and costs too many tokens

- At 2,780 characters the description exceeds OpenAI's and Azure OpenAI's 1,024-character limit on `tools[].function.description`. The request fails with `string_above_max_length` (#799). One user forked the server to work around it.
- The tool definition costs about 921 tokens per session (cl100k), and about half of that repeats the per-parameter descriptions (#4507).
- Both are fixed in v2.3 (§1.3).

### 2.3 Unbounded memory and state confusion

- History is never cleared (#2321). Memory reached 10 GB or more after hours of use (#2912; triage says "grows without bound"). Fixed in v2.3 with a cap.
- Users expected `totalThoughts` to be configurable or capped and found no way to do it (#2226; the log there shows `thoughtHistoryLength: 186` on a long connection). The issue was closed as a usage question. **The model alone chooses how many thoughts to write.**

### 2.4 Behavioural failures (the model and client side of the loop)

- **Compulsive reuse:** "after using sequentialthinking once, I'm forced to use sequentialthinking in that session going forward". Telling Claude Code to stop did not work (#713).
- **Stalls between thoughts:** in Claude Code and Augment, the agent hangs after a thought whose `nextThoughtNeeded` is true, and the user has to type "continue" (#2762). Maintainers closed it as client or model behaviour.
- **Features go unused:** a log analysis of Gemini CLI found "mostly linear" use. The model never used `isRevision`/`revisesThought` or the branch fields, even when they would have helped (#2332). This is anecdotal and the analysis was written by an LLM, but it matches §1.4: the server gives nothing back for using those fields.
- **Response length and usage limits:** long chains "frequently hit the length limit" and use up the user's quota (#444). Closed as out of scope.
- **Value with Reasoning models:** asked whether the server is still useful with Sonnet 3.7's reasoning (#676), a maintainer answered that it still has a place because thinking steps "can be performed alternating with other tool calls" and are "more transparent to the user". This is opinion, not measurement.
- **Moderation flag:** after GPT-5.5 used Sequential Thinking, users got "Invalid prompt: your prompt was flagged as potentially violating our usage policy" (#4031). Closed as client-side, and one commenter saw it without the server too. Low confidence.
- **Docs:** the README lists purposes but not how to use the server (#3132). Partly addressed in the current README with "What it looks like in use" and "How to tell it is working".

### 2.5 Maintainer stance

The repo is a set of *reference implementations*. Feature requests are declined as out of scope:

- #444: offloading thinking to an API
- #3983: DAG-based reasoning
- #2332: revision and branch prompting

Only bugs and portability fixes are accepted. **Upstream will not evolve the server's reasoning design**, so it stays a fixed Baseline.

---

## 3. Published evaluations

### 3.1 Of the sequential-thinking server itself: none found

I found no controlled published evaluation, with and without the server, on any benchmark. Searched: arXiv, GitHub issues and discussions in `modelcontextprotocol`, and the web.

- **Salesforce MCPEval** ships harnesses that pair the server with Airbnb and with yfinance, in [`benchmarks/airbnb_think`](https://github.com/SalesforceAIResearch/MCPEval/tree/main/benchmarks/airbnb_think) and `yfinance_think`. Model configs include gpt-4o, gpt-4.1-mini and o3. But no results are committed, and the [MCPEval paper](https://arxiv.org/abs/2507.12806) does not report a with/without comparison.
- **"MCP Tool Descriptions Are Smelly!"** ([arXiv 2602.14878](https://arxiv.org/html/2602.14878v1)) uses the Sequential Thinking description as its *example of a high-quality tool description* (§5.1, Fig. 4), but does not benchmark the server.
  - Its general findings: augmented descriptions raise task success by a median of +5.85 pp, and the Average Evaluator score rises by 15.12%. But performance **dropped in 16.67% of cases**, and the median number of execution steps rose by 67.46%.
  - Removing examples did not hurt performance, and shorter targeted descriptions performed about as well.
- Third-party directory and blog pages that claim gains (PulseMCP, top-mcps, and others) give no data.

### 3.2 Of the "think" tool: Anthropic, 2025-03-20

Source: [anthropic.com/engineering/claude-think-tool](https://www.anthropic.com/engineering/claude-think-tool). This is the only first-party eval of a "thinking tool" pattern. Model: Claude 3.7 Sonnet.

- **Tool:** `think(thought: string)`. Description: "Use the tool to think about something. It will not obtain new information or change the database, but just append the thought to the log. Use it when complex reasoning or some cache memory is needed."
- **τ-bench airline, pass^1:**

  | Condition | pass^1 |
  |---|---|
  | think + optimized prompt | 0.584 |
  | think alone | 0.404 |
  | extended thinking | 0.412 |
  | baseline | 0.332 |

  The prose gives 0.570 vs 0.370 ("54% relative improvement"), which does not match the table; the page is internally inconsistent.
- **τ-bench airline, pass^5:** 0.340 with think + prompt vs 0.100 for baseline.
- **τ-bench retail, pass^1:**

  | Condition | pass^1 |
  |---|---|
  | think, no prompt | 0.812 |
  | baseline | 0.783 |
  | extended thinking | 0.770 |

- **SWE-bench:** the think tool contributed about +1.6% (n=30 runs with it vs n=144 without, p<.001).
- **Where it helps:**
  - analysing tool output
  - policy-heavy domains
  - sequential decisions where mistakes are costly
- **Where it does not:**
  - non-sequential or single tool calls
  - simple instruction following
- **Design lessons from the page:**
  - Domain-specific examples in the *system prompt* worked better than long tool descriptions.
  - In the harder domain, the gain came mostly from the prompt, not the tool alone.
- **Update note, 2025-12-15:** "we recommend using [extended thinking] instead of a dedicated think tool in most cases." For a Reasoning model, the tool is now positioned as redundant.

### 3.3 Other servers' self-reported evals

- `deep-thinker` (#3983) and `letsgomaslow/think` publish only self-run demos, with handfuls of scenarios.
- I found no third-party or controlled numbers for clear-thought, deep-thinker, the MAS server or spences10's server.

---

## 4. Other thinking MCPs and how their designs differ

| Server | Tools | State | What the model gets back | Server-side LLM? |
|---|---|---|---|---|
| **sequentialthinking** (reference) | 1 | Per-connection history (inert) | Echo of 5 counters | No |
| **think** pattern: Anthropic blog; [Rai220/think-mcp](https://github.com/Rai220/think-mcp) | 1: `think(thought)`. Advanced mode adds `criticize`, `plan`, `search` (Tavily) | Log only | Essentially nothing | No (search uses an API) |
| **Clear Thought**: [waldzellai/waldzell-mcp `servers/server-clear-thought`](https://github.com/waldzellai/waldzell-mcp/tree/main/servers/server-clear-thought) | About 25 (sequentialthinking, mental models, debugging approaches, Socratic, scientific method, decision framework, metacognitive, …) | `SessionState` with a store per tool and a thought limit | The *full* thoughtData echoed, plus `status: success|limit_reached` and `sessionContext {sessionId, totalThoughts, remainingThoughts, recentThoughts[last 3]}` | No |
| **mcp-sequentialthinking-tools**: [spences10](https://github.com/spences10/mcp-sequentialthinking-tools) | 3: `sequentialthinking_tools`, `get_thinking_history`, `clear_thinking_history`, plus a guidance prompt | Per-`session_id` history, `MAX_HISTORY_SIZE` | Stored step. Checks model-written `recommended_tools` against `available_tools` and returns `isError` on a mismatch. Redacts text that looks like prompt injection | No |
| **mas-sequential-thinking**: [FradSer](https://github.com/FradSer/mcp-server-mas-sequential-thinking) | 1: `sequentialthinking` | Session | `should_continue`, `next_thought_number`, `stop_reason`, `next_call_arguments`, `parameter_usage`, plus a synthesized answer from about 7 agents | **Yes** (Agno multi-agent, optional Exa search) |
| **deep-thinker**: [nachosystems/deep-thinker](https://github.com/nachosystems/deep-thinker) (#3983) | Several | DAG of thoughts with 9 edge types | Metacognitive feedback (stagnation, contradictions), confidence scores, pruning | No (claimed) |
| **arben-adm/mcp-sequential-thinking** | Several | Persistent sessions on disk (now "work notes") | Stored notes | No |

Sources: each repository's README, plus clear-thought's `src/tools/sequential-thinking.ts`, `src/tools/index.ts` and `src/state/SessionState.ts`.

The main design axes:

1. **Feedback content.** Most servers return only a receipt. Clear-thought returns a small context window and a remaining budget. FradSer returns explicit next-call arguments and stop reasons. deep-thinker returns critique. *Only the reference server gives the model no useful signal at all.*
2. **Number of tools.** One tool (reference, think) vs about 25 (clear-thought). Large toolsets raise selection cost and token overhead. #4507 shows that even one long tool is a measurable cost.
3. **State.** Every popular alternative is *more* stateful than the reference server: sessions, stores, DAGs, disk. None of them is Stateless in the GLOSSARY sense.
4. **Server-side intelligence.** FradSer puts LLMs behind the tool. That is out of bounds for Ultrathinking and turns the comparison into "more compute" rather than "better scaffolding".

---

## Implications for Ultrathinking

1. **Being Stateless costs nothing against the Baseline.**
   - The reference server's history is never shown to the model (§1.4). Its only behavioural output is a counter echo.
   - Everything it achieves comes from the description plus thoughts written into the Transcript, which matches GLOSSARY's "Transcript is the only place Thoughts exist".
   - Anything Ultrathinking needs from earlier Thoughts must come in as call arguments (for example, the model restates the plan or the claim it is checking). The server can then *compute* on those arguments.
2. **The clearest gap to exploit is the empty reply.**
   - The Baseline returns `{thoughtNumber, totalThoughts, nextThoughtNeeded, branches, thoughtHistoryLength}` and nothing else.
   - A Stateless server can still return deterministic, argument-driven guidance:
     - the next required step type (for example: decompose → solve → verify → answer)
     - checks on whether the model's own fields are consistent (revisesThought must be less than thoughtNumber; a final call must include a verification)
     - a nudge to verify before `nextThoughtNeeded=false`
   - This addresses the "features never used" problem (#2332) and the stalls in #2762. FradSer's `next_call_arguments` and `stop_reason` are prior art for this kind of reply; it does not need an LLM.
3. **Keep the tool definition short.**
   - Stay under 1,024 characters per description (OpenAI/Azure hard limit, #799). Do not repeat parameter text in the description (#4507).
   - Note that v2.3 of the Baseline is itself trimmed to 1,009 characters. **Pin the Baseline version in the eval** (2.0.0 vs 2.3.0) and record which one was used, because the descriptions differ.
   - Anthropic's think-tool result also says long guidance works better in examples or system prompts than in tool descriptions. Consider shipping an MCP `prompt` as well as the tool (spences10 does this).
4. **Accept sloppy types.** Coerce numeric and boolean strings, and keep the advertised `required` list consistent with runtime validation (#2319/#2792/#2905/#4651). A failed call makes the model skip thinking silently (#2905). For Non-reasoning models that would be a direct loss.
5. **Few parameters, and every field must do something.** `needsMoreThoughts` and the branch fields have no effect in the Baseline, and models skip them (#2332). Every field Ultrathinking defines should change what the server returns, or be dropped.
6. **Guard against Regression on Reasoning models.**
   - Anthropic now recommends extended thinking over a think tool for Reasoning models (§3.2).
   - The smelly-descriptions paper found that 16.67% of cases got worse even with better descriptions, and steps rose by 67%.
   - Users report compulsive reuse (#713) and burned quota (#444).
   - So the description should tell the model when **not** to use the tool (trivial tasks, or the model already reasons natively), and the server should push toward a short chain that ends. A cap on thought count is worth considering, since #2226 shows users want one.
7. **Expected payoff and eval design.**
   - The only hard numbers for this pattern (τ-bench) show the biggest gains on multi-step, policy-heavy, tool-output-heavy tasks with *domain examples*. Gains were small (retail +3 pp) or negative (extended thinking in retail) elsewhere.
   - The eval should have separate task categories (multi-step math and logic, constraint or policy following, simple QA as a Regression sentinel) and report pass^k, not just pass@1.
   - No one has published a with/without comparison of the Baseline, so our three-Condition eval (no MCP / Baseline / Ultrathinking) would be new. Whatever we observe for the Baseline vs no MCP has nothing published to compare against.
8. **Do not copy the alternatives' scope.** Clear-thought's 25 tools and deep-thinker's DAG are stateful and large, and they have no evidence behind them. FradSer's design needs a server-side LLM. None of them is a Stateless design to adopt. The useful ideas to borrow are structured feedback (FradSer) and a remaining-budget signal (clear-thought), both computed only from arguments.
