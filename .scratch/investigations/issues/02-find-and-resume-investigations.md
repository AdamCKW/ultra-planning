# 02: Find and resume retained Investigations

**What to build:** A caller can find an Investigation that is still in memory, select it by ID, and read its retained history in bounded portions.

**Blocked by:** [01: Open and advance an Investigation over stdio](01-open-and-advance-investigation.md).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] List recent Investigations in the running process with their IDs, titles, and last-update times.
- [ ] Open two Investigations with the same title. Select each by ID and verify that the reply shows its own history.
- [ ] Read a Branch history that spans multiple bounded portions. Continue through the history and retrieve an older Thought.
- [ ] Exercise listing and inspection through the MCP client boundary.
