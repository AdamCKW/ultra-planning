# Ultrathinking v1 specification

Status: ready-for-agent

## Problem Statement

Non-reasoning models can answer difficult multi-step questions prematurely. The original sequential-thinking server offers a verbose interface and retains history without giving the model useful access to it. Users need an optional, lightweight tool that helps on difficult tasks while avoiding wasted calls on easy tasks and measurable Regression on Reasoning models.

## Solution

Expose one optional MCP tool, `work_through`, for recording useful Thoughts in the Transcript. Offer plans, continued work, grounded verification, and completion without enforcing a sequence. Return brief guidance and advisory Nudges. Remain Stateless through an echoed Digest, with no server-side LLM or credentials.

Deliver a local npm-compatible CLI with stdio by default and explicitly selected Streamable HTTP. Self-hosters operate HTTP. Evaluate the result against no MCP and the original server before claiming improvement.

## User Stories

1. As a user, I want better answers to difficult calculations, so that I can rely on the result.
2. As a user, I want help with logic problems, so that dependent constraints are considered.
3. As a user, I want help with constrained planning, so that the answer satisfies the task.
4. As a user, I want help with coding questions, so that proposed solutions survive concrete checks.
5. As a user, I want simple questions answered directly, so that the tool adds little overhead.
6. As a user, I want ordinary chat requests to trigger tool use, so that I need no special MCP prompt.
7. As a connected model, I want to outline an approach when useful, so that I can organize dependent work.
8. As a connected model, I want to continue with useful work without a forced plan, so that I can adapt to the task.
9. As a connected model, I want independent verification guidance, so that I change an answer only for a concrete error.
10. As a connected model, I want to mark completion, so that I can then answer the user.
11. As a connected model, I want optional answer tracking, so that stable answers can prompt completion.
12. As a connected model, I want repetition advice, so that I can avoid wasted calls.
13. As a connected model, I want advisory effort guidance, so that hard tasks can continue when necessary.
14. As a connected model, I want a malformed Digest to recover quietly, so that lost context does not block useful work.
15. As a Reasoning model user, I want the tool to remain optional, so that native reasoning can proceed without compulsory calls.
16. As a local user, I want a stdio CLI, so that my MCP host can launch the server.
17. As a self-hoster, I want Streamable HTTP, so that remote clients can connect.
18. As a self-hoster, I want explicit Origin and Host policies, so that browser access is constrained.
19. As a self-hoster, I want an external authentication contract, so that protected endpoints can use my gateway.
20. As an operator, I want no retained Thoughts, so that independent calls need no shared store.
21. As an evaluator, I want comparable Conditions, so that measured gains can be attributed to the tool.
22. As an evaluator, I want a pre-dispatch estimate guard and an immediate stop when observed spend exceeds the limit, so that the harness avoids later requests after a provider overrun.
23. As a maintainer, I want protocol-level behavior tests, so that internal refactoring does not invalidate the tests.

## Implementation Decisions

### Server and distribution

- Replace the current echo scaffold with the single `work_through` tool. Use TypeScript, Zod and the official MCP server SDK v2 (`@modelcontextprotocol/server`), retaining default compatibility with older clients while targeting MCP revision 2026-07-28.
- Separate deterministic Thought processing from tool registration, transport startup and operator configuration. Share the same tool behavior across transports. These are responsibilities, not a mandate for a particular module layout.
- Preserve the existing server factory seam for client-driven tests. Adapt SDK imports during migration.
- Default the CLI to stdio; select HTTP explicitly. Keep protocol stdout clean and diagnostics on stderr. Support orderly termination.
- Keep use and development local now. npm publication is a later release action, not authorized by this spec. Containers and a project-operated service are deferred.
- Honor the existing Stateless ADR: retain no Thoughts or per-call history between calls. Static configuration is permitted; no DB, files, server-side LLM, API keys or signing secret are required.

### Tool contract

- Required inputs: `kind`, one of `plan`, `step`, `check`, `final`; and nonempty string `content` containing the Thought. Optional string inputs: `answer` and `digest`.
- Exclude branch/revision fields, explicit Thought numbers, estimated totals and depth controls. The model controls effort. Do not require `plan` first or emit a skipped-plan Nudge. Do not cap Thought length.
- Use text-only tool results without `outputSchema` or `structuredContent`. Return the kind guidance, any applicable marked Nudges, then `digest: <token>` on the final line.
- Use annotations `readOnlyHint: true`, `idempotentHint: true`, `destructiveHint: false`, `openWorldHint: false`.
- Reject empty content and unknown kinds. Missing/invalid Digest is recoverable and is not a tool error. Standard schema validation still applies to required fields and types.
- No separate MCP prompt. Keep the tool discoverable for all models, with optional task-based guidance and no model-specific hiding.

### Digest and Nudges

- Mint an unsigned, versioned base64url Digest carrying the Thought count and bounded recent answer/content comparison data. Target roughly 120 characters or fewer; retain comparison information for the last three Thoughts without embedding unbounded answers.
- An absent or undecodable Digest starts a fresh chain and suppresses historical checks for that call. Do not infer unavailable history or claim to detect replay, dropped context or a wrong branch.
- Compare only supplied answer information and server-computed content fingerprints. Detect stable answers, duplicate Thoughts and oscillating Thoughts conservatively; Nudges advise and never reject or force termination.
- Each accepted Thought increments the chain count. Default soft-cap threshold is provisionally 10, configurable by the operator. Emit the soft-cap Nudge once when the advancing chain first reaches the threshold; suppress it on `final`. Subsequent calls remain accepted. Missing, invalid or replayed Digests limit the once-per-chain guarantee.
- Tune the cap on hard math/code before scored evaluation, within the agreed budget, then freeze it.

### Exact wording

The following copy is the accepted wording prototype; preserve its description, guidance and Nudge strings:

## Tool

**Name:** `work_through`

**Description (456 characters):**

> Use this optional tool for difficult tasks with several dependent steps, such as a multi-step calculation, a logic problem, or planning with constraints. Work through only the parts that help. For direct lookups, simple questions, or tasks with one obvious step, answer directly. Choose `plan` to outline an approach, `step` to continue, `check` to verify independently, and `final` when you have enough to answer. After `final`, give the user your answer.

## Guidance by kind

- `plan`: Outline an approach if one helps; start with the part most likely to decide the answer.
- `step`: Work on the next useful part; carry forward relevant results.
- `check`: Verify by re-solving independently; only change your answer if you find a concrete, specific error.
- `final`: Mark the work complete. Then give the user your answer.

## Nudges

Use `[Nudge]` as the fixed marker prefix. Keep Nudges advisory; never reject or block a call.

- Stable answer: `[Nudge] Your answer has stayed the same across recent steps. Send \`final\` if you have enough to answer; otherwise continue with a specific unresolved part.`
- Duplicate: `[Nudge] This step repeats an earlier one. Choose a new, useful part of the task, or send \`final\` if you have enough to answer.`
- Oscillation: `[Nudge] Recent steps repeat the same alternatives. State what would distinguish them, or send \`final\` if you have enough to answer.`
- Soft cap: `[Nudge] You have reached the suggested Thought count. Send \`final\` if you have enough to answer; otherwise continue with the most useful remaining part.`

The soft-cap wording does not encode a number. Apply the threshold and one-time emission policy in [Adaptive depth: who controls effort and when should the server Nudge?](issues/12-adaptive-depth.md).

## Reply shape

```text
<guidance line for the submitted kind>
[Nudge] <optional advice>
digest: <opaque token>
```

The Digest stays on the last line.

### Streamable HTTP deployment

- Allow absent Origin for non-browser clients. Reject a present empty, malformed, opaque (`null`) or unlisted Origin with HTTP 403.
- Validate serialized Origin syntax before hostname matching. Configure explicit browser-caller hostnames; avoid broad wildcards. The selected hostname-only policy does not constrain scheme or port. Do not rely on generic URL parsing alone to validate Origin syntax.
- For local development, permit trusted localhost-class origins and bind loopback (`127.0.0.1` or `::1`). Network binding must be intentional.
- Validate Host separately and reject invalid values with 403. Origin and Host checks are independent of authentication.
- Self-hosters supply TLS and authentication through an external gateway. Protected endpoints must reject missing or invalid credentials with 401/403. Document a deployment boundary that prevents bypassing that gateway. Built-in OAuth and adoption of suggested third-party security packages are deferred.

## Testing Decisions

- Primary seam: an MCP client connected to the server, following the existing linked in-memory transport tests. Assert observable tool listing, schema, annotations, replies and errors rather than private functions or exact internal Digest bytes.
- Exercise all four kinds; optional fields; missing/invalid Digest recovery; continuity across calls; isolated chains; stable answers, duplicates and oscillation; soft-cap threshold, single emission, continued calls and suppression on `final`. Interleave independent clients to check that no history crosses chains.
- Add transport boundary checks for stdio startup/protocol cleanliness and Streamable HTTP. Cover absent versus explicitly empty Origin, valid allowlisted Origin, malformed/opaque/unlisted values, invalid Host, and the documented gateway authentication boundary.
- Check SDK compatibility through client negotiation rather than asserting dependency internals. Do not claim compatibility for every host without a real integration check.
- Run existing type, lint, formatting, build and Vitest checks appropriate to implementation. No application tests need to be added merely for publishing this document.

### Behavioral evaluation

- Use three Conditions: no MCP, original sequential-thinking Baseline, Ultrathinking. Use identical neutral prompts and `tool_choice: auto`; no forced trigger phrase.
- Provisional Non-reasoning slots: Haiku 5.5 with thinking disabled, GPT-6 Luna with effort none, local qwen3:8b with think false. Reasoning slots: the same API weights at their lowest thinking-on effort. User may substitute models; verify actual availability, API settings and prices before execution.
- Select 160 auto-graded tasks, 40 each in math, logic, planning and code, from about 300 candidates using a no-MCP pilot with K=2 and mixed outcomes. Sources: AIME 2025/26 and HMMT February 2026; BBEH mini; NATURAL PLAN calendar/meeting with labels rechecked; hard LiveCodeBench v6 with local execution. Substitute the GSM8K-Platinum flagged slice for competition math on the local slot. Competition math is a Regression-only probe for Reasoning slots at ceiling.
- Define improvement by a one-sided paired test against no MCP, pooled per Non-reasoning slot. Report Baseline and low-effort comparisons descriptively.
- Before scored runs, freeze the paired non-inferiority procedure and pilot-derived margin, at most 10 percentage points, per Reasoning model pooled over tasks. Report paired 95% category intervals descriptively. An inconclusive result does not establish no Regression.
- Run 40 easy items on the two Non-reasoning API slots, K=1, comparing no MCP and Ultrathinking. Prefer the OptimalThinkingBench overthinking split if licensing permits; otherwise use easy GSM8K. Require mostly skipped tool use, median token ratio at most 1.5, and no accuracy drop.
- Use a custom TypeScript harness with AI SDK MCP support, a fresh stdio server per task, a 25-step limit, pre-dispatch spend estimates and an immediate stop when observed spend exceeds the $9.50 limit. A provider can still bill above the estimate for an already-dispatched request. Use K=2 for Non-reasoning API/local runs and K=1 for Reasoning runs.
- Log correctness, tool-call rate, accuracy conditional on calling, wrong-to-right/right-to-wrong answer changes after `check`, marked Nudges, Thought counts and tokens per step. Local code grading must evaluate candidate programs without granting access to credentials or unrestricted host resources.
- If a Non-reasoning slot calls the tool on fewer than roughly 20% of pilot items, run a separately reported hint variant, budget permitting.
- Historical budget estimate: pilot $0.40, Non-reasoning API runs $3.50, Reasoning runs $3.85, easy tasks $0.10; total $7.85, leaving $2.15 for tuning/contingency or a roughly $1.70 hint variant. Reprice before spending; estimates are not current price guarantees.

## Out of Scope

- Building or running the server/eval as part of this specification-writing task.
- Persistence, server-side model calls, MCP sampling, compatibility with the original tool schema, forced plans or mandatory tool use.
- Features specifically intended to improve Reasoning models, agentic coding benchmarks on real repositories, a separate MCP prompt, built-in OAuth, containers, project-operated hosting, and immediate npm publication.
- A broad unused-tool refusal study on other Reasoning models; that check was explicitly dropped.

## Further Notes

- This specification synthesizes the resolved decisions in the Better thinking MCP map. Later ticket comments supersede earlier proposals: no skipped-plan Nudge, no estimated-total input, optional tool use, and one soft-cap Nudge per advancing chain.
- Claimed gains remain hypotheses until measured. Refusal from merely listing the tool, including on models outside the evaluated slots, is unverified. Do not promise blanket Reasoning-model compatibility.
- Source decisions do not settle exact stable-answer/oscillation predicates, hash normalization and collision handling, Digest byte layout/version validation, or the reconciliation of the approximate Digest size target with recent-answer storage. They also do not fix CLI configuration names, HTTP route/port defaults, the numeric meaning of “mostly skipped,” or full statistical handling of repeated tasks. These need explicit implementation-plan choices before their associated acceptance checks can be frozen; they are not silently settled by this synthesis.
- Testing seam review: proposed primary seam is the existing MCP client/server boundary, with transport-specific checks only for behavior that cannot be observed there. Awaiting the user's review as required by the to-spec workflow.
