# In-memory Investigations for long debugging

Status: ready-for-agent

## Problem Statement

When debugging an issue or comparing several approaches, a user needs the model to keep alternatives separate, revisit earlier assumptions, and explain which Observations support its Conclusion. Ultra Planning's `work_through` offers a linear Thought workflow. The server cannot identify or validate a Branch or Revision from its free-form content. Its short Digest depends on the model echoing the latest token, and the repetition Nudge compares recent text fingerprints. Rephrased Probes can escape that comparison. The current `check` gives the same re-solve guidance regardless of the proposed answer.

Sequential Thinking offers explicit branch and revision fields and a documented npm launch. Ultra Planning needs an equally accessible workflow that can validate references, show what each Branch found, and keep a long investigation moving. The effect on debugging outcomes remains to be measured.

## Solution

Add a separate Investigation tool to the local stdio CLI. A model can open an Investigation, extend or fork a Branch, record a Revision, attach the outcome of a Probe or Check, and record a Conclusion. It can inspect retained work and recover from a stale update while the same server process is running.

The first npm preview uses bounded process memory. It runs without a database, a custom MCP host extension, or a companion service. The existing `work_through` tool continues to serve short tasks. Verify the preview through a clean-install MCP workflow and use a separate head-to-head evaluation to assess debugging outcomes.

## User Stories

1. As a developer debugging a repository, I want to open an Investigation explicitly, so that I can track work across many Thoughts.
2. As a developer asking a short question, I want to use `work_through` directly, so that I can get help without first opening an Investigation.
3. As a developer comparing migration approaches, I want to fork several Branches from one Thought, so that each alternative can proceed independently.
4. As a developer who discovers an earlier assumption was wrong, I want to fork from an older Thought, so that I can revisit the decision with the context that existed then.
5. As a connected model, I want to extend an explicitly identified Branch, so that I can switch between alternatives without mixing their histories.
6. As a connected model, I want a fork to inherit history through the selected Thought, so that later work on its source Branch stays separate.
7. As a developer reviewing a changed assumption, I want a Revision to identify the Thought it reconsiders, so that I can see both versions.
8. As a developer working through sibling Branches, I want a Revision to apply to its own Branch, so that the other Branches retain their recorded reasoning.
9. As a connected model, I want an invalid Thought or Branch reference to yield an error, so that I can correct it without changing the Investigation.
10. As a connected model with an outdated view, I want a conflict to return the current Thought, so that I can reconsider my update against the latest work.
11. As a developer advancing two alternatives, I want updates to different Branches to succeed independently, so that work on one option does not block the other.
12. As a developer returning to work in the same host process, I want to see recent Investigations by title and last update, so that I can find the one I was working on.
13. As a developer with two Investigations that share a title, I want to select one by ID, so that I open the right history.
14. As a connected model resuming a Branch, I want to inspect its retained Thoughts and Observations, so that I can use earlier results without re-running Probes.
15. As a connected model using an ID from a prior process, I want an explicit unknown-ID error, so that I know the old Investigation is unavailable.
16. As a developer with several local MCP processes, I want each one to have its own Investigation history, so that separate launches do not share work.
17. As a developer root-causing a failure, I want to record the Probe and its Observation, so that I can track what I tested and what changed.
18. As a developer checking a claim, I want to record the test, result, and reported source, so that I can reproduce the Check and judge what it supports.
19. As a developer reading a Check result, I want to see that it was reported by the caller, so that I can distinguish the report from a Verification verdict.
20. As a developer investigating a long incident, I want a Nudge when a Probe repeats under the same conditions with the same result, so that I can choose a different Probe.
21. As a developer rerunning a test after a configuration change, I want the new conditions to count, so that a meaningful follow-up can proceed without a false repeat Nudge.
22. As a developer testing the same command on different Branches, I want each Branch to have its own Probe comparison history, so that I can compare the results.
23. As a developer repeating a Probe intentionally, I want the Nudge to remain advisory, so that I can record the result anyway.
24. As a developer selecting a migration approach, I want a Conclusion that cites Observations across Branches, so that I can explain the trade-offs and name open questions.
25. As a developer who receives new evidence, I want to record a later Conclusion, so that I can change my mind while preserving the earlier record.
26. As a developer running a long Investigation, I want to read its history in bounded portions, so that retrieving earlier work does not flood the current context.
27. As an MCP host user, I want a documented `npx` launch and a way to confirm the tool is available, so that I can get started from a clean machine.
28. As a maintainer, I want the packaged CLI to complete a real MCP workflow, so that I can catch release failures that source-level tests miss.
29. As an evaluator, I want to compare all three Conditions on the same held-out bugs, so that I can measure whether the Investigation tool improves debugging.
30. As a user comparing tools, I want root-cause accuracy and reproducible evidence reported alongside tool calls and tokens, so that I can judge the added cost.

## Implementation Decisions

### Tool and lifetime

- Expose a separate Investigation tool in the local stdio CLI. Keep the existing `work_through` contract, Digest behavior, and availability on both transports.
- Open an Investigation explicitly and give it an ID and an initial Branch. List recent Investigations by title and last update within the current process. Select an Investigation by ID and expose retained Branch history and Observations in bounded portions.
- Keep Investigation state in bounded memory owned by the stdio process. Bound retained data, individual records, and read sizes. Document the limits and give actionable feedback when a limit prevents a write. Read requests can still inspect records the process retains.
- Keep IDs and Branch state scoped to the owning process. After exit, a new process starts with empty history. Return an explicit error for an unknown Investigation ID.

### Branches, Revisions, and Conclusions

- Make each Branch operation identify the Investigation and the relevant Branch. A fork identifies a Thought visible on its source Branch and inherits history through that Thought. The source Branch keeps its current Thought.
- A Revision adds a Thought on its own Branch and identifies the earlier visible Thought it reconsiders. Preserve the original Thought and sibling Branch histories. Reject references that do not belong to the Investigation or are outside the relevant Branch history.
- Require an update that advances a Branch to identify the current Thought it expects. Check the expected Thought and apply the update as one operation. For a stale update, return the current Thought and leave the Branch intact. Updates on different Branches use independent preconditions.
- Record a Conclusion with a finding or selected approach, references to supporting Observations, and any unresolved questions. A Conclusion can cite Observations from several Branches of the same Investigation. Preserve prior Conclusions when new evidence leads to a later one.

### Checks and Nudges

- The host runs a Check. The Investigation tool records the specific claim, the Probe, its outcome, and the reported source. Present these as reported evidence. A Verification verdict requires evidence with an established source that supports the specific claim.
- Compare structured Probe identity, relevant conditions, and meaningful outcome across all retained Probes recorded on the active Branch. A repeat can match even when the description changes or the earlier Probe falls outside the short-tool Digest window. An alternative Branch has its own comparison history.
- Skip the repeated-Probe Nudge when comparison data is incomplete. A change in relevant conditions or outcome can make a rerun useful. Keep Nudges advisory and explain which earlier Probe matched.

### Preview and evaluation

- Prepare an npm release candidate with a documented `npx` stdio launch. The acceptance workflow starts from an installed package in a clean environment and uses an ordinary MCP client.
- Gate the preview on the deterministic workflow below. Gate any claim of improved debugging on paired results against the published Sequential Thinking Baseline and no MCP.
- Use held-out repository bugs with known causes and reproducible Observations, including cases where the first plausible explanation is wrong. Hold the task, model, host, other tools, and budget constant across Conditions. Record the compared versions. Grade correct root cause with a supporting reproducible Observation. Report tool calls and token use separately.

## Testing Decisions

- Use the existing MCP client-to-server boundary as the primary test seam. Build and pack the CLI, install the candidate in a clean environment, negotiate stdio, discover both tools, and drive the workflow with MCP calls. The existing stdio CLI smoke test and client-driven `work_through` tests are the prior art. Use the existing in-memory client and server transport for additional contract cases that do not depend on packaging or process lifetime.
- Assert replies and subsequent reads. Exercise opening, listing, selecting by ID, inspecting Branch history, forking from an older Thought, preserving an original Thought after a Revision, rejecting invalid references, and recording successive Conclusions that cite Observations across Branches.
- Submit competing writes with the same expected Thought. Check that one advances the Branch and the stale reply identifies the current Thought. Submit writes to different Branches and check that both advance. Start a second stdio process and restart the first to verify that neither sees the first process's previous IDs.
- After an interval longer than the Digest window, repeat a Probe with different prose and matching structured comparison data. Check that the reply identifies the prior Probe and accepts the new record. Cover changed conditions, changed outcomes, missing comparison data, and a repeat on a sibling Branch. Confirm a reported Check remains readable with its claim, outcome, and source.
- Exercise the documented bounds and inspect any records still retained. Keep protocol output clean. Confirm that `work_through` continues to accept its original inputs and return its original replies, and that the HTTP CLI continues to expose it.
- Keep model evaluation separate from acceptance tests. Deterministic fixtures establish tool behavior. Comparative results require real runs under the three Conditions and the agreed held-out grading criteria.

## Out of Scope

- Restart recovery, persistent storage, shared state across processes, and remote Investigation access over HTTP.
- Server-side execution of host Checks, trusted attestations from other tools, and Verification verdicts derived from caller reports alone.
- General semantic detection of paraphrased Thoughts and changes to `work_through` fingerprinting or Digest continuity.
- Sequential Thinking wire compatibility, package registry publication itself, and paid evaluation runs within this implementation issue.

## Further Notes

The design records are [Stateless work_through](../../docs/adr/0001-stateless-server-with-echoed-digest.md), [In-memory Investigations](../../docs/adr/0002-in-memory-investigations.md), and [Record host Check results](../../docs/adr/0003-record-host-check-results.md). The existing short-task spec provides background for `work_through`. Apply this spec and those ADRs to the Investigation preview.

Tool and field names for the new contract, concrete capacity limits, and the in-memory representation are implementation decisions. The npm preview workflow and future comparative evaluation have separate acceptance criteria.
