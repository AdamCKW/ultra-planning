# 03: Fork from an earlier Thought

**What to build:** A model can start an alternative Branch from an older Thought and continue the source and alternative independently.

**Blocked by:** [01: Open and advance an Investigation over stdio](01-open-and-advance-investigation.md).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] Fork from a Thought visible on the named source Branch. The alternative inherits history through that Thought, and the source Branch keeps its current Thought.
- [ ] Open multiple alternatives from the same Thought. Update two Branches independently and verify each history through MCP.
- [ ] Reject a fork from an unknown Thought, a Thought in another Investigation, or a Thought outside the source Branch history. Verify that a rejected fork leaves the existing Branches intact.
