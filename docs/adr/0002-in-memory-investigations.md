# In-memory Investigations

The first npm preview keeps Investigations in bounded memory for the lifetime of a local stdio process. That gives the server enough history to validate Branch and Revision references and detect stale updates. The process releases its Investigation history on exit. Restart recovery is a later milestone.

A Revision adds a Thought to its Branch and preserves the earlier Thought. The model opens an Investigation explicitly. Short tasks can continue to use `work_through` with the echoed Digest described in [ADR 0001](./0001-stateless-server-with-echoed-digest.md).

A fork names a Thought visible on the source Branch and inherits its history through that Thought. A Conclusion can cite Observations from several Branches. Later Conclusions preserve the earlier record.

## Tool and ownership

The preview exposes Investigations through a separate MCP tool. A caller can list the process's recent Investigations by title and last update, then select one by ID. A call targeting an unknown ID returns an error. Separate stdio processes each own their Investigation history.

## Concurrent updates

An update that advances a Branch must match its current Thought. Two callers can update different Branches independently. If two updates race on one Branch, the stale update leaves the Branch untouched and returns the current Thought.

## npm preview

The preview must run without a database. It requires a clean package install and an end-to-end MCP workflow that exercises Branches, Revisions, stale-write rejection, and access to retained Observations. A restart starts with an empty Investigation history.

Claims of improved debugging require a paired evaluation against Sequential Thinking and no MCP. Use held-out repository bugs with known causes. Grade the root cause and the reproducible Observation that supports it. Report tool calls and token use separately.
