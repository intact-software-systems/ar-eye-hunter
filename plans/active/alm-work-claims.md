# ALM work claims: the reclaim's browser check, the lease-end index and claim renewal

Readiness plan items 8 (C2) and 23 (P8), and one item the plan does not carry: renewing a work claim
while its handler runs. The pull request on branch `claude/alm-work-claims` is the delivery record;
this file holds the slice list and the renewal design that a later pull request builds.

## Read on `main` at `b3d37b0426`

- C2-a merged in #1146: a document's first open of an ALM IndexedDB database of another schema
  empties it in one in-place upgrade and states the count; a document that opened it before refuses
  it. Left by #1146: C2-b, the real-browser check of a tab that holds the old schema while a second
  tab reclaims it, and whether a browser reports `blocked` for a connection that is closing with a
  transaction in flight.
- Item 23's remaining part: no queue store orders RESERVED rows by lease end, so the readiness scan
  reads them in key order (`AL_WORK_READINESS_SCANS` in
  `packages/shared/alm/work/read-al-work-ready-at.ts`) and a lapsed lease behind a page of live ones
  is advertised up to one lease late. It is an IndexedDB schema change and waited for the reclaim.
- Claim renewal: the inbound, outbound and receipt-record work leases are 10 s
  (`AL_INBOUND_WORK_LEASE_MS`, `AL_OUTBOUND_WORK_LEASE_MS`, `AL_RECEIPT_RECORD_WORK_LEASE_MS`) and
  nothing renews one while its handler runs. Ruled on 2026-12-18: renewing claims is its own pull
  request.

## Slices

1. **C2-b.** A Playwright spec over a real browser: one page holds the old schema's connection while
   a second page reclaims it, and the closing-connection case. Evidence only; a platform change
   follows only from a red run.
2. **Claim renewal, design.** Prove the lost claim with a test or a run, then a design for the shared
   work loop (browser and server, inbound and outbound), written into the pull request. Not built
   here.
3. **The lease-end index.** Evidence first (a red test of the late advertisement), then the index on
   every queue store and the readiness scan's reserved page in lease-end order.

Each slice has a bird's-eye review, a pull-request review and TDD fix rounds until no findings are
left.
