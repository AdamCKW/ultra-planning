# 04: Record a Branch-local Revision

**What to build:** A model can record a changed assumption on one Branch and show the Thought it reconsiders.

**Blocked by:** [03: Fork from an earlier Thought](03-fork-from-earlier-thought.md).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] Record a Revision that names an earlier visible Thought, including a Thought inherited at the fork. Reading the Branch shows the original Thought and the linked Revision.
- [ ] Verify that a Revision on one Branch leaves the source and sibling Branch histories intact.
- [ ] Reject references outside the relevant Branch history, references to another Investigation, and stale Revision writes. Verify that none changes the Branch.
