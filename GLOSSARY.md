# Ultra Planning

An MCP server for working through multi-step problems and long-running investigations.

## Models

**Reasoning model**:
A model that produces its own hidden or visible thinking before it answers (e.g. extended-thinking or "thinking" modes).
_Avoid_: Thinking model, smart model

**Non-reasoning model**:
A model that answers with no built-in thinking phase: either it has none, or it is run with its thinking turned off. Includes **Instant models** (fast modes of a reasoning-capable family, such as GPT Instant). A model that cannot turn its thinking off is always a Reasoning model.
_Avoid_: Dumb model, base model

## Thinking

**Thought**:
One step of reasoning the model writes into the chat through the server's tools.
_Avoid_: Step, note, memory

**Transcript**:
The chat history between host and model.
_Avoid_: Session store, history, log

**Stateless**:
A tool is Stateless when the server retains no data between calls to that tool. Each call supplies the information it needs.
_Avoid_: In-memory, session-based

**Digest**:
A short token the server returns with each Thought and the model sends back with its next Thought, so a Stateless server can see a little of what came before.
_Avoid_: Session id, state, cursor

**Nudge**:
Advice the server adds to its reply when it notices something about the Thoughts (repeated Thoughts, an answer that has stopped changing, too many Thoughts). A Nudge never blocks a call.
_Avoid_: Warning, error, critique

## Investigations

**Investigation**:
A body of work to diagnose a problem or compare approaches.

**Branch**:
A line of reasoning in an Investigation that can proceed independently of other lines. An alternative Branch starts from an earlier Thought.

**Revision**:
A Thought that identifies and reconsiders an earlier Thought. A Revision applies to its own Branch and preserves the earlier Thought.

**Probe**:
A test or inspection that addresses a question in an Investigation.

**Observation**:
The result of a Probe under the conditions in which it ran.

**Check**:
A Probe that tests a specific claim and records the result and its source.

**Verification**:
Confirmation that evidence from an established source supports a specific claim.

**Conclusion**:
A recorded finding or chosen approach in an Investigation. It cites supporting Observations and records any open questions.

**Investigation scope**:
A collection of Investigations selected by a server-generated `scopeId` on one running HTTP server.
_Avoid_: HTTP session

## Evaluation

**Condition**:
One way of running a model in the eval: with no MCP, with the original sequential-thinking server (the **Baseline**), or with Ultra Planning.
_Avoid_: Variant, mode, arm

**Regression**:
A drop in a model's score over all eval tasks, larger than the agreed margin, when using Ultra Planning compared with no MCP.
_Avoid_: Degradation, worse performance
