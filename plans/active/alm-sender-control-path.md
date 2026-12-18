# ALM sender control path: diagnosis of the relayed gap cells (item 6) and the sender's fence (item 5)

Status: diagnosis in progress. No product code changes in this slice.

Queue items: `plans/active/alm-v1-production-readiness.md` section 7, items 18 (the open part of G2) and 24.

## Scope

- Item 6, diagnosis only: `relayed-gap-renewal` and `relayed-unreceipted-gap-renewal` over `rtc`, three-agent
  family, still red on slow runners after #1003 and #1025. Collect hosted evidence (job conclusions, not run
  conclusions), timelines of the failing cells, and where the time goes.
- Item 5, facts only: which outbound commits take the sender's version fence, which rows they touch, file:line. A
  drafted doctrine question only if the diagnosis says a change is warranted.

## Constraints

- No changes to `packages/shared/alm/outbound/**`, outbound admission or control code, or anything under
  `packages/shared/alm/inbound/**` and `packages/tests/shared/alm/inbound/**`.
- Evidence first: a theory from static reading is not a finding.

## Evidence log

Filled in as the diagnosis proceeds; the pull request body carries the summary.
