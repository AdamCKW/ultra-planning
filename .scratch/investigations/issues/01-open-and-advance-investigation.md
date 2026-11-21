# 01: Open and advance an Investigation over stdio

**What to build:** A local MCP host can open an Investigation, append a Thought to its initial Branch, and read the result. When two writes target the same current Thought, the caller that loses the race can recover from the conflict.

**Blocked by:** None (can start immediately).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] Discover a separate Investigation tool through the stdio CLI. Opening an Investigation returns its ID and initial Branch. Append and read a Thought through MCP.
- [ ] Require the expected current Thought when advancing a Branch. Submit two updates against the same current Thought. Exactly one advances the Branch, and the stale reply identifies the current Thought.
- [ ] Bound process memory and individual records. Exercise the documented limits and verify that a limit error leaves the retained history readable.
- [ ] Confirm a second process and a restarted process start with empty Investigation history. An old or unknown Investigation ID yields an explicit error.
- [ ] Verify the workflow through the existing MCP client boundary. Confirm that `work_through` still serves its original inputs and replies over stdio and HTTP.
