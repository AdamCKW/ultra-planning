# 06: Nudge on repeated Probes

**What to build:** A caller sees an advisory Nudge when it repeats a Probe under the same conditions and gets the same outcome on a Branch.

**Blocked by:** [03: Fork from an earlier Thought](03-fork-from-earlier-thought.md), [05: Record Probes and reported Checks](05-record-probes-and-checks.md).

Status: ready-for-agent

Source: [In-memory Investigations spec](../spec.md).

- [ ] Submit a Probe with matching identity, relevant conditions, and meaningful outcome after more than three intervening Thoughts. Change the surrounding prose. Verify that the Nudge identifies the earlier Probe.
- [ ] Verify through a subsequent read that receiving the Nudge leaves the new Probe and Observation recorded.
- [ ] Verify that changed conditions, changed outcomes, and incomplete comparison data produce no repeated-Probe Nudge.
- [ ] Run the same Probe on a sibling Branch and verify that comparisons use only Probes recorded on that Branch.
