# Tool wording

**Decision wording.** These strings define the optional tool surface. The description leads with the use case, gives clear difficulty branches, and tells the model what each kind does. The server adds one or more marked Nudges when checks fire.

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

The soft-cap wording does not encode a number. Apply the threshold and one-time emission policy in [Adaptive depth: who controls effort and when should the server Nudge?](../issues/12-adaptive-depth.md).

## Reply shape

```text
<guidance line for the submitted kind>
[Nudge] <optional advice>
digest: <opaque token>
```

The Digest stays on the last line.
