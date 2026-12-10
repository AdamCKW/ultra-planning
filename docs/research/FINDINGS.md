# Findings behind the improvement plan

This page explains the judgments behind the improvement plan. The plan is the checklist. This page records the reasoning. Sources are [cost](research-tool-cost-and-selection.md), [depth](research-iterative-depth-and-test-time-compute.md), and [inv](research-investigation-beyond-debugging.md).

## Answer to "1 of 40 easy trials called a tool. Is that bad?"

It is good. The tool was called in 2.5% of easy trials (2 calls) and 50.9% of hard trials (163 of 320), with no accuracy drop on easy tasks (38 of 39 in both conditions). The model is telling easy tasks from hard ones. For comparison, frontier models averaged 0.53 tool calls per simple GSM8K question in the Tool-Overuse Illusion study, and the best made 0.10. Luna made 0.05. Small 7B and 8B models used tools needlessly on 30% to 66% of GSM8K questions (SMART). Sources are in [cost] §6.

The token problem comes from the other 39 trials. They made no call and still paid for both tool definitions. That is I1 to I3, not a calling problem. The depth note says the same in terms of looped models. An adaptive-depth model spends less on easy inputs, and skipping the tool on an easy task is that behavior [depth] implication 10. That note's last sentence puts the cost in the trials that call the tool. The measured data contradicts it, so this plan follows [cost].

---

## The Loop Transformer question

Verdict: the core mechanism does not transfer. One side mechanism already exists in the server.

| GLM-5.4 mechanism | Transfers to an MCP? | Reason |
|---|---|---|
| Hidden-state depth from weight-shared layers | No | Every looped result needed training. A tool scaffold can only add explicit tokens, which is the opposite trade [depth] 2.1 |
| Per-token gates (write only what is needed) | Partly, and it already exists | `check` changes the answer only for a concrete, specific error |
| KV reuse across passes | Partly, and it already exists | The Digest sends fingerprints instead of Thought text |
| Adaptive halting | Yes, and it already exists | Stopping when the state stops changing came within 1-2% of a trained exit gate (Ouro). The stable-answer Nudge does this on the `answer` field [depth] 2.2 |
| Gains on small models | No | The large small-model gains need parallel sampling plus a reward model. A server without an LLM cannot do that, and MCP sampling is deprecated in the 2026-07-28 spec [depth] 2.5 |

GLM-5.4 check: the 30B ablation moved AIME25 from 19.17 to 30.42 and GPQA-Diamond from 47.58 to 56.26. The "10-14% shorter" claim is loose. AIME25 was only 2% shorter. There are no flagship scores [depth] 1.4.

What to take from it: keep the soft cap, keep stopping based on stability, and test two cheap eval conditions (E5). Do not market `work_through` as looping or latent depth [depth] implication 1.

---

## Should `investigation` go beyond debugging?

Yes in direction, not yet in wording. The data model already fits more than debugging. Each hop of a fact check is a Check with `claim`, `source` and `outcome`, a rival reading is a Branch, and the Conclusion holds the verdict [inv] implication 4. But nothing shows the tool helps even for debugging, and description wording alone moved one tool's use 7.48x to 12.19x on GPT-4.1 [inv] TL;DR. Broadening the description before measuring would add calls and cost with no gain shown.

Order: measure debugging with real probes (PR6, E3), measure an evidence cohort (PR7, E4), then rewrite the description (PR8). Add schema fields (PR9) only if E4 shows a gain.
