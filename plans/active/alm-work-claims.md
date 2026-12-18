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

## Results in #1197

- **C2-b** was red at first. The opener closed its first handle while its own schema reads were
  still in flight, so WebKit reported `blocked` for that handle and refused every reclaim, and
  Chromium did so under load (9 of 120). Both readers now wait for their transactions to complete:
  `readIndexedDbSchemaIssues` in `packages/shared/persistence/open-indexed-db.ts` and
  `readStoredSchemaRow` in `packages/shared/alm/open-indexed-db-admission-database.ts`. CI runs the
  two-page spec on Chromium (48 of 48 under load). Run by hand, WebKit passes every case and
  Firefox every case but the Chromium pin: Firefox reports no `blocked` for a connection that is
  closing with a write in flight, and waits for the write instead. Recorded as D1110.
- **The lease-end index.** A `due` page of RESERVED rows reads by reservation start on every store.
  The lease is the same length for every row of an owner, so start order is lease-end order.
  IndexedDB gains the index `by-type-status-start-key`, so the ALM schema id is now
  `rallar-alm-2026-12-lease-order` and #1146's reclaim empties an older database. PostgreSQL orders
  by the existing `resource_inbox_reserved_timeout_ix`, so no migration is needed. The readiness scan
  reads all three statuses in due order. The timeout sweeps were already free of the lateness and
  are unchanged.

## Claim renewal: the design (built by a later pull request, if approved)

**Evidence.** `packages/tests/shared/alm/work/al-work-claim-renewal.test.ts` is kept on branch
`claude/alm-claim-renewal-evidence` (commit `6d1f39f6d3`). It runs two real `ALWorkLoop`s over one
in-memory or IndexedDB queue, and the first handler outlives the 10 s lease. On `main` four of its
five cases fail on both stores:

- the second loop sweeps the row and runs it again (`['first:w-long', 'second:w-long']`);
- the first loop's `completed` release is refused (`ResourceInboxLostReservationError`), and
  `releaseALWorkClaims` drops it without a word;
- the row ends `RETRY` with attempts 2, so work that is already done runs a third time.

**Where a claim is held past 10 s today.** No hosted run has shown one handler over 10 s; the
evidence test above is the proof that one loses its claim. The paths that can get there:

- **A batch holds every claim until it ends.** It holds them until its one release flush
  (`al-work-loop.ts`, `flushReleases` in the `finally`). After D786's hand-on bound
  (`AL_INBOUND_HAND_ON_BATCH_AGE_MS`) the longest batches measured 5.8 to 6.1 s on three PostgreSQL
  WS servers, none near the lease (`docs/decisions/alm/d682-d851.md`, D786). The bound stops only
  new hand-ons: D786 states that a page of its own 16 claims, at about 0.6 s a claim, still passes
  the lease.
- **Waits with no deadline** inside a claim:
  - the server's inbound dispatch (`ws-queue-box-server-inbound-delivery.ts` :147 and :158-176,
    the router's reads and fan-out);
  - PostgreSQL statements, where api-v1 sets no `statement_timeout`;
  - the browser's app consumer (`ws-queue-box-client-service.ts` :702,
    `web-rtc-rx-streamer-service.ts` :171);
  - receipt-record's `writeEndedReceipt`.
- **Outbound claims retained after their batch** run until the lease ends by design
  (`read-al-outbound-dequeue-wait.ts` :94-104, `rtc-outbound-submission.ts` :148). Their release
  lands after that, so a sweep, even one by the same tab, can take the row.
- **In the browser**, only the tab that holds the Web Lock drains durable work. The server cluster
  is the main case.

**Design.**

- **Where it lives.** One mechanism in `packages/shared/alm/work/`, owned by `ALWorkLoop`. It tracks
  every live claim: selected, expedited, successor, finalization, and retained after the batch.
  Every lane gets it with no lane code: inbound, outbound and receipt-record, browser and server.
- **The repository operation.** A new `QueueBoxResourceEntryRepository.renewReservations(observed)`
  on all three stores.
  - For each row still RESERVED exactly as observed, it sets `dequeueAudit.startTs` to the store's
    own clock and returns the new snapshot. This uses the observed-entry comparison the release
    already uses (`hasSameResourceEntryValue`).
  - A row left out of the answer is a lost claim.
  - PostgreSQL does it in one `update ... set start_ts = now() at time zone 'UTC' ... returning *`,
    the clock expression its reservations write and its sweep compares against.
  - `replaceIfObserved` does not fit. It writes the caller's whole row with a start time from the
    caller's clock, while the PostgreSQL sweep compares against `now()`.
- **What moves.** Only the stored start time. With the lease-end index of this pull request, a
  renewed row moves in the index exactly as a fresh reservation would. The claim keeps the entry it
  was claimed with, so the first start lives in memory only, and it gains the renewed snapshot,
  which its release names so the release still passes its guard. The readers of `startTs`:
  - see the renewed start: the readiness scan (`resolveALWorkEntryReadyAt` through
    `computeALWorkLeaseUntilMs`), each store's timeout sweep, the memory and IndexedDB release
    guards (`hasSameResourceEntryValue` compares `startTs`, `resource-entry-observations.ts` :99),
    PostgreSQL's release guard (`replace-observed-resource-inbox-entry.ts`) and its after-release
    check (`toReleasedEntry`, `p-sql-resource-inbox-reservation-repository.ts` :580-595), all of
    which pass because the release names the renewed snapshot, its finalization selector
    (`p-sql-resource-inbox-finalization-repository.ts` :55-57), its lease-lapse presence check
    (`read-resource-inbox-work-presences.ts`) and the release timing it reports
    (`reservationStartedAt`, `p-sql-queue-release-timing.ts`);
  - the finished row keeps the renewed start: a release copies `startTs` from the store's current
    row (`compute-resource-inbox-release.ts` :60; PostgreSQL writes
    `replacement.startTimestamp`), so a completed or retried row records its last renewal, not its
    first start;
  - read the claim's first entry, never the renewed snapshot: the outbound lease deadlines captured
    at the claim (`al-outbound-work-entry.ts` :111 and :170) and the timing diagnostics
    (`al-outbound-dequeue-timing.ts`, `al-outbound-captured-policy-timing.ts`,
    `al-outbound-dequeued-admission.ts` and `claimStartedAtMs` in
    `al-outbound-receipt-observation.ts`).
- **Cadence.**
  - One statement renews every live claim at half the lease (5 s) after the oldest of them.
  - A batch also renews between claims once any claim is past half its lease. A timer callback
    runs only when the event loop is free, and a batch that awaits one long handler after another
    may not yield to it in time; the check between claims costs no statement when nothing is due.
  - A throttled or frozen browser page can miss a renewal. Recovery then stays where it is today.
- **A lost renewal.**
  - The claim's release is skipped on purpose, not refused.
  - The claim's `AbortSignal` aborts the work that takes one (the outbound dequeue wait, the RTC
    send).
  - `work-batch` diagnostics count it. That builds on the retry and not-ready reason that slice B
    (#1199) adds to the claim diagnostic in `al-work-loop.ts`.
  - An application callback cannot be stopped; only its outcome is discarded.
- **Deadlines that come from the lease stay at the first lease end.** These are the outbound hold
  and the RTC send expiry; without this, a held send would never end. Renewal covers only the gap
  until the release lands.
- **Fencing.** The stores already refuse a stale release, and the handlers' domain writes have
  their own guards. Application dispatch, carrier sends and `writeEndedReceipt` are not fenced:
  renewal makes a second run rare, not impossible. A crash still redelivers. No fencing token is
  proposed.
- **Batches.** `committed()` and `claimCommitted()` are unchanged. A renewed row is ready later than
  the readiness memory says, so the next probe may come early. That costs nothing.
- **The mutation doctrine.** A renewal is a new kind of write on the `resource_inbox` rows of the
  approved stores `alm-inbound-admission` and `alm-outbound-admission`, and of `alm-receipt-record`,
  which is under review. A batch can start from `committed()` on an incoming WS path. So question 1
  below is put before any code, and `npm run check:direct-writes` will report the new call until
  the registry records it.
- **Cost.** One method on each queue, plus the loop's renewal set and its timer. The bundle growth
  is not measured; a guess is 1 to 2 KiB.
- **Tests.**
  - The evidence test goes green.
  - Per store: a renewal renews the caller's own row. It refuses a row that was re-reserved,
    released or expired. It stamps the store's own clock.
  - The loop: it renews at half the lease and stops at the release. A lost renewal skips the
    release and aborts the signal. Retained claims are renewed. The outbound hold still ends at the
    first lease end.
  - Before ready: `test:api-v1:black-box:postgres:medium-scale` and the ALM lane's full scope over
    `ws`.

**Alternatives.**

- **A longer lease**, 60 s like AppInbox. Crash recovery becomes about six times slower, and the
  outbound holds tied to the lease grow with it.
- **A lease per work type.** The same tradeoff, per lane.
- **An attempt deadline** (D270, `runWithClaimableDeadline`). It cannot stop an application
  callback, and it does not bound a batch's accumulated time.
- **Release each claim as it ends** (D786's untried fix). It needs no new kind of write and removes
  the measured batch case, but it costs up to 16 release statements a batch, and it does nothing
  for one slow handler.
- **A fencing token on domain writes.** It stops stale writes, but not a second delivery to the
  application.

**Recommendation.** Renewal as designed above, with the start time stamped by the store. Releasing
each claim as it ends is the fallback if the doctrine answer is no.

## Questions for the maintainer (one ruling each, recommended option first)

1. **This writes outside AppInbox.** It departs from the rule "AppInbox is mandatory for every
   incoming database mutation". Rows written: the `resource_inbox` rows of the stores
   `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`; only `start_ts` is
   set, to the store's own clock, and only on a row still RESERVED as this loop observed it. Path:
   `ALWorkLoop` (`packages/shared/alm/work/al-work-loop.ts`) → `ALWorkQueuePort.renewAll` → each
   store's `renewReservations`. The loop runs from a queue row or a timer, but a batch can start
   from `committed()` on an incoming WS path. What AppInbox would cost instead: not measured. The
   question: "May the ALM work loop renew its own claims by this write?"
   - Approve it in the registry entries that already record these stores' claims and releases;
     `alm-receipt-record` stays under review (Recommended).
   - Route it through AppInbox.
   - No new write: release each claim as it ends instead.
2. **The mechanism.** Renewal at half the lease (Recommended); release each claim as it ends; a
   longer lease; an attempt deadline.
3. **The clock of the renewed start.** The store's own clock, as reservations stamp it
   (Recommended); the caller's clock.
4. **A lost renewal.** Skip the release, abort the claim's signal and count it (Recommended); skip
   and count only.
5. **Deadlines taken from the lease.** They stay at the first lease end (Recommended); they follow
   the renewed lease.
6. **Fencing.** No fencing token; a second run stays possible after a crash or a missed renewal,
   and is stated as a limit (Recommended); a fencing token on the handlers' domain writes.
7. **Scope.** Browser and server, one shared mechanism (Recommended); the server only, since a
   browser has one Web Lock owner.
