# How does the original sequential-thinking server work, and where does it fail?

Type: research
Status: resolved
Blocked by: —

## Question

How does `@modelcontextprotocol/server-sequential-thinking` work (schema, state, returned text)? What are its documented failure modes and user complaints? Are there published evals of it or of other thinking MCPs (e.g. clear-thought and similar), and how do their designs differ?

## Answer

- One tool `sequentialthinking`, 9 fields (4 required); 2.0.0 description 2,781 chars (v2.3 trims to 1,009 for OpenAI's 1,024 limit).
- Keeps per-connection history the model never sees; reply echoes 5 counters, no guidance. All value comes from the description + Thoughts in the Transcript — Stateless loses nothing vs Baseline.
- Complaints: string-typed numbers/booleans fail validation and models give up; description too long/costly; unbounded memory (10 GB+); over-calling, stalls, no thought cap; revision/branch fields unused. Maintainers won't change design.
- No published with/without eval of it; alternatives (clear-thought, spences10, deep-thinker) keep more state, no outside evals.
- Implications: guidance derived from arguments only; description ≤1,024 chars; coerce string numbers/booleans; every field must affect the reply; say when NOT to use the tool; pin Baseline version in eval.

Full findings: `research/original-sequential-thinking.md`.
