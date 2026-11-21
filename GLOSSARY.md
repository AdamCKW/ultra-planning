# Ultra Planning

An MCP server that gives language models a structured way to think step by step inside the chat, so models without built-in reasoning answer better than they do alone.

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
The chat history between host and model. It is the only place Thoughts exist.
_Avoid_: Session store, history, log

**Stateless**:
The server keeps no Thoughts or other data between calls: no database, no files, no memory. Everything a call needs arrives in its arguments.
_Avoid_: In-memory, session-based

**Digest**:
A short token the server returns with each Thought and the model sends back with its next Thought, so a Stateless server can see a little of what came before.
_Avoid_: Session id, state, cursor

**Nudge**:
Advice the server adds to its reply when it notices something about the Thoughts (repeated Thoughts, an answer that has stopped changing, too many Thoughts). A Nudge never blocks a call.
_Avoid_: Warning, error, critique

## Evaluation

**Condition**:
One way of running a model in the eval: with no MCP, with the original sequential-thinking server (the **Baseline**), or with Ultra Planning.
_Avoid_: Variant, mode, arm

**Regression**:
A drop in a model's score over all eval tasks, larger than the agreed margin, when using Ultra Planning compared with no MCP.
_Avoid_: Degradation, worse performance
