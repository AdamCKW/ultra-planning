# Digest and effort guidance

## Digest v3

The server keeps no Thought history. Each reply carries an unsigned, base64url-encoded v3 Digest that the model can return on its next call. The fixed binary layout is:

| Bytes | Field                                                                                   |
| ----- | --------------------------------------------------------------------------------------- |
| 1     | Format version (`3`)                                                                    |
| 8     | Thought count, unsigned 64-bit big-endian                                               |
| 1     | Number of recent Thought entries (one to three)                                         |
| 1     | Bit mask marking which recent entries include an answer                                 |
| 30    | Three fixed slots, each with a 5-byte content fingerprint and 5-byte answer fingerprint |
| 6     | Random nonce                                                                            |

Each fingerprint is the first five bytes of SHA-256 over the normalized content or answer encoded as UTF-8. Normalization applies Unicode NFC, trims leading and trailing JavaScript whitespace, and collapses each internal run of JavaScript whitespace to one ASCII space. Case and punctuation are preserved. Missing answers have a clear bit in the mask and zero-filled fingerprint bytes. Unused recent slots are zero-filled. The complete token is 47 bytes, or 63 base64url characters, including space for three recent entries. This stays below the approximate 120-character target without embedding Thought text or answers. The fingerprint is comparison data, not proof of identity; its 40-bit prefix can collide. Version 2 used different fingerprint input semantics, so a v2 Digest is rejected and starts a fresh chain after this change.

The decoder accepts only canonical base64url, the exact v3 length and version, a positive unsigned 64-bit count, a matching recent-entry count, and valid mask and padding bits. A missing, malformed, unsupported, or exhausted Digest starts a fresh chain at count one, without historical Nudges on that call. Every accepted Thought advances the count in a valid chain. All cross-Thought comparison data travels in the token; no per-call state is retained by the server.

Copy the newest Digest exactly to continue a chain. If it is dropped or malformed, the next call starts a fresh chain. Digests are unsigned and replayable: an old Digest can roll back the count and repeat a soft-cap Nudge. The server cannot detect a dropped or replayed Digest or determine that it belongs to a different branch. The one-time Nudge behavior therefore applies to a continuously advancing chain.

## Stable, duplicate, and oscillation Nudges

Historical comparisons run only when the supplied Digest decodes as a valid continuing chain. An absent, malformed, unsupported, or exhausted Digest starts a fresh chain and produces no historical stable-answer, duplicate, or oscillation Nudge on that call. Its new Digest can support comparisons on the next call. No history is recovered from server memory.

- **Stable answer:** The current call supplies an answer, and its normalized answer fingerprint matches the two most recent supplied answer fingerprints among the last three prior Thoughts in the Digest. Prior Thoughts with no answer are skipped. At least two prior supplied answers must be available. A missing current answer disables this and the oscillation predicate.
- **Duplicate Thought:** The current normalized content fingerprint matches any content fingerprint among up to the last three prior Thoughts in the Digest. A missing answer does not affect this predicate.
- **Oscillation:** The current call supplies an answer, and the two most recent supplied answer fingerprints among the last three prior Thoughts form `A, B`; the current fingerprint matches `A`, and `A` differs from `B`. Prior Thoughts with no answer are skipped. At least two prior supplied answers must be available.

These are bounded heuristics over normalized fingerprints, not semantic checks. NFC and whitespace normalization can equate text whose spacing is meaningful, while case, punctuation, wording, and other semantically equivalent forms remain different. Each fingerprint stores only a 40-bit SHA-256 prefix, so a collision can cause a false Nudge or hide a match. The Digest contains no exact answer or Thought text with which to resolve a collision. Nudges are advisory, may appear together when multiple predicates match, and never reject or force completion of a Thought.

## Soft-cap threshold

The default suggested Thought count is 10. Set `ULTRATHINKING_SOFT_CAP_THRESHOLD` to a positive safe integer to choose another threshold for either CLI transport. For example, `ULTRATHINKING_SOFT_CAP_THRESHOLD=6 pnpm start` uses six in stdio mode; `ULTRATHINKING_SOFT_CAP_THRESHOLD=6 node dist/index.js --transport http` uses six in HTTP mode. Invalid values stop startup with an error. Code that creates a server directly can pass `{ softCapThreshold: 6 }` to `createServer`.

The server emits the accepted soft-cap Nudge when a continuous chain reaches the configured count, except when that Thought is `final`. Later Thoughts remain accepted and do not repeat the Nudge. If `final` arrives exactly at the threshold, the Nudge is suppressed and the threshold is not retried on later Thoughts.
