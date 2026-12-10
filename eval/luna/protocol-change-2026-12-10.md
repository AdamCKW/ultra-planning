# Luna easy-token criterion change

**Date:** 2026-12-10

**Status:** Preregistered before the next Luna easy run

**Scope:** Future Luna easy-cohort reports

## Previous rule

The easy cohort passed its token criterion when the median paired total-token ratio (`ultrathinking` divided by `no-mcp`) was at most 1.5.

## New rule

The easy cohort passes its token criterion when the median paired **extra input tokens** on `ultrathinking` trials with no tool call is at most **400 tokens per trial**. For each paired task and repeat, sum the input tokens across each Condition's requests. Subtract the `no-mcp` sum from the `ultrathinking` sum. Take the median across no-call pairs. With an even number of pairs, use the mean of the two middle values.

The 400-token ceiling matches the default definition ceiling. The report continues to require a tool-call rate of at most 20% and no accuracy drop. Missing, failed, duplicate, ungraded, or incomplete-usage pairs keep the easy result inconclusive.

## Reason

The ratio changes with prompt size. It mixes fixed tool-definition overhead with task token use. Paired input-token differences on no-call trials isolate the cost of making the tool available. The absolute limit is directly comparable to the default definition ceiling.

Reports generated before this change remain historical results under the previous 1.5x rule. This change does not rewrite or regrade them.
