# Map: Better thinking MCP

Labels: wayfinder:map

## Destination

A build-ready spec for Ultrathinking (tool surface, tool wording, server structure, transports) plus an eval plan that proves "better for Non-reasoning models, no Regression for Reasoning models" for under $10.

## Notes

- Domain: MCP server design + LLM reasoning research. Vocabulary in `GLOSSARY.md` (Thought, Transcript, Stateless, Condition, Baseline, Regression).
- Skills: grilling tickets call `grilling` + `domain-modeling`; research tickets call `research`.
- Research findings are committed to `main` under `research/<name>.md` (user preference), not to throwaway `research/*` branches.
- Standing constraints (from charting):
  - Destination is a spec + eval plan, not a built server.
  - **Stateless by default (B):** no DB, no files, no memory between calls; Thoughts live only in the Transcript. Server memory (A) rejected — see "Is server memory worth it?".
  - Server is pure logic: no server-side LLM, no API keys.
  - Free to redesign; no compatibility with the original `sequentialthinking` schema.
  - Goal tiers: Non-reasoning/Instant models must measurably improve; Reasoning models must show no Regression.
  - Cost: thinking may cost ~2–5× tokens when it helps; easy tasks should stay near 1×.
  - Transports: stdio and Streamable HTTP. Target MCP revision 2026-07-28, checked against real host support.
  - Eval: general reasoning tasks (math, logic, planning, coding questions); total budget < $10; user picks models later.
  - Stack: TypeScript + official MCP SDK + zod + vitest (current scaffold).
  - Users today trigger the tool by saying "use sequential thinking" in chat.
- Evidence freshness (2026-11-03): `research/evidence-freshness-audit.md` re-checks the research against 2025–26 models. Older evidence (2022–24 models) is marked **Update** in the notes. Revisions are logged as Comments on issues 01, 04 and 07, with new inputs on 06 and 10.

## Decisions so far

<!-- one line per closed ticket: [title](link): gist -->

- [What actually improves reasoning in Non-reasoning models?](issues/01-reasoning-scaffold-research.md): structured "write X first" scaffolds (plan, step-back, decompose) help; ungrounded self-critique hurts; Claude may refuse "reasoning"-named tool fields.
- [How does the original sequential-thinking server work, and where does it fail?](issues/02-original-server-research.md): its memory does nothing the model sees; value is all description + Transcript; known breakages (string types, long description, over-calling).
- [What does MCP 2026-07-28 offer, and what do hosts support?](issues/03-mcp-spec-and-hosts-research.md): protocol is now stateless; SDK 1.32 can't target it (v2 can); tools are the only universal primitive; GPT Sites ≠ stdio.
- [How can we run a meaningful 3-Condition eval for under $10?](issues/04-cheap-eval-research.md): ~160 auto-graded tasks, Haiku 5.5 / GPT-6 Luna / local qwen3, custom TS harness, ~8–10 pt detectable drop, ≈ $7.80.
- [Do cross-Thought checks help, and can a Stateless server do them?](issues/07-cross-thought-checks-research.md): yes via an echoed server-minted digest; checks mostly save cost; false alarms are the risk.
- [Tool surface: which tools, what goes in, what comes back](issues/05-tool-surface.md): one tool, `kind` (plan/step/check/final) + `content` required, `answer` + `digest` optional; text-only reply with marked Nudges and a Digest line; soft cap (skipped-plan Nudge dropped after the evidence audit).
- [Is server memory worth it?](issues/08-server-memory.md): no — Stateless + echoed Digest covers every worthwhile check.
- [Eval plan: tasks, model slots, Conditions, Regression threshold, budget](issues/06-eval-plan.md): Haiku 5.5 + Luna (off and low-on) + local qwen3:8b; 160 pilot-filtered tasks over 4 categories; neutral prompt, `auto`; Regression = pooled non-inferiority, margin ≤ 10 pp; easy-task token check; ≈ $7.85; refusal check dropped.
- [Which MCP SDK: stay on v1.32 or move to v2?](issues/09-sdk-version.md): target `@modelcontextprotocol/server` v2 with default dual-era compatibility; specify an application-owned `Origin` check for Streamable HTTP.
- [Tool wording: name, description, guidance and Nudge text](issues/10-tool-wording.md): chose `work_through`, optional multi-step guidance, per-kind lines, and advisory `[Nudge]` messages.
- [Streamable HTTP Origin validation policy](issues/11-origin-validation-policy.md): allow missing Origin; reject present empty, malformed, opaque, or unlisted values; use explicit browser-caller hostnames with SDK-style matching, loopback development, separate Host validation, and independent authentication.
- [Adaptive depth: who controls effort and when should the server Nudge?](issues/12-adaptive-depth.md): model-controlled depth with no new input; configurable provisional threshold of 10 Thoughts, tuned before scored eval; one advisory soft-cap Nudge per continuous Digest chain, suppressed on `final`.
- [Reasoning-model opt-out and tool availability](issues/13-reasoning-model-opt-out.md): keep the tool available with optional, task-based wording; make no benefit claim for Reasoning models and record installed-but-unused refusal risk as unverified.

- [Should v1 include an MCP prompt as a user trigger?](issues/14-mcp-prompt-trigger.md): ordinary chat requests are sufficient for v1; defer a separate MCP prompt.

- [Packaging and deployment: what must v1 ship and who operates HTTP?](issues/15-packaging-deployment.md): local CLI now, npm publication at release; self-hosters operate HTTP and external authentication; built-in OAuth deferred.

## Not yet specified

- **Final spec assembly**: the document that stitches the decisions into the hand-off spec.

## Out of scope

- Server-side LLM calls / MCP sampling — server is pure logic.
- Eval on agentic coding (Cursor / Claude Code on real repos) — possible later effort.
- Any persistence (DB, SQLite, JSON files).
- Drop-in compatibility with the original sequential-thinking server.
- Features aimed at Reasoning models (hypothesis exploration, evidence-backed verification, decision graphs) — a possible later effort; the target audience stays Non-reasoning models (decided in [Eval plan](issues/06-eval-plan.md)).
