# 09: Verify the clean-install npm preview

**What to build:** An MCP host user can follow the documented npm launch and complete an Investigation from the installed release candidate.

**Blocked by:** [02: Find and resume retained Investigations](02-find-and-resume-investigations.md), [04: Record a Branch-local Revision](04-record-branch-local-revision.md), [06: Nudge on repeated Probes](06-nudge-on-repeated-probes.md), [07: Record Conclusions across Branches](07-record-conclusions-across-branches.md).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] Build, pack, and install the release candidate in a clean environment. Document the `npx` stdio launch. Use an ordinary MCP client and confirm discovery of both tools.
- [ ] Drive the installed CLI through opening and finding an Investigation, forking from an older Thought, recording a Branch-local Revision, and handling a stale write.
- [ ] Record and read a reported Check, trigger a repeated-Probe Nudge, and retrieve a Conclusion that cites Observations across Branches.
- [ ] Verify that the CLI keeps protocol output clean and starts a new Investigation history after restart. Deliver the installable candidate for the separate registry release step.
