# Is server memory worth it?

Type: grilling
Status: resolved
Blocked by: 05, 06, 07

## Question

Do cross-Thought checks (loop and over-thinking detection) improve scores enough to justify server memory (A) over the Stateless default (B)?

## Answer

No. Resolved by "Tool surface: which tools, what goes in, what comes back" (`issues/05-tool-surface.md`): every worthwhile cross-Thought check runs Stateless via a server-minted Digest echoed in the next call (`research/cross-thought-checks.md`). Server memory (A) is not adopted; the Stateless default (B) stands. Whether the checks raise scores is measured by the eval's checks-off Condition.
