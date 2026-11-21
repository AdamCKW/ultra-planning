# Do cross-Thought checks help, and can a Stateless server do them?

Type: research
Status: resolved
Blocked by: —

## Question

What does research say about cross-step monitoring of reasoning (loop/repetition detection, over-thinking detection, early stopping) and how much it improves scores? Can a Stateless server perform the same checks if the model sends a compact summary of earlier Thoughts in each call, removing the need for server memory?

## Answer

- Server memory (A) is not needed for any worthwhile check; Stateless (B) can do them all via a server-minted **digest** returned each call and echoed back in the next call's arguments (matches 2026-07-28 "server-minted handles as tool arguments").
- Best loop/overthinking/early-exit methods need logits or hidden states — unavailable to an MCP server. Deterministic options: n-gram/hash duplicate detection, streak counters (OpenHands `StuckDetector`), answer-agreement stopping (ESC: −34–84% samples, no accuracy loss).
- For Non-reasoning models these checks mainly save cost, not raise scores; instruct models rarely loop. Ungrounded "check your previous step" nudges hurt (GSM8K GPT-4 95.5→89.0).
- Original server runs no cross-Thought checks at all.
- Risks of model-echoed state: dropped/stale/wrong-branch digests; models copy random strings poorly. False "you're repeating" alarms are the real Regression risk → checks must self-disable on a bad digest and fire only on server-verified evidence.
- Recommend: optional `answer` field + "answer unchanged for w Thoughts, consider finishing"; duplicate/oscillation guard; a checks-off eval Condition logging false alarms and decode failures. No source measured this in an MCP tool — our eval would be first.

Full findings: `research/cross-thought-checks.md`.

## Comments

- 2026-11-03: the evidence-freshness audit (`research/evidence-freshness-audit.md` §3.4–3.5) updates this answer:
  - Ungrounded-check harm is smaller on current models (−0.2 to −6.2 pp; o3-mini and Opus 4.6 gain).
  - Never ask the model for confidence, because the prompt itself cost accuracy.
  - Loop data still covers open models only.
  - Answer-stability stays the top Nudge.
