# ALM claim renewal: the design

Readiness plan item 41 (R28). A handler or a batch that holds a work claim past the 10 s lease has
its row run again, and its own outcome is dropped. Ruled on 2026-12-18: renewing claims is its own
pull request. #1197 carried the evidence and this design. The maintainer ruled on all seven of its
questions on 2026-12-18 (see "Rulings"). #1203 builds it; its decision record is
[D1112](../../docs/decisions/alm/d962-onwards.md#d1112), and "As built in #1203" below says where the
build differs from the design.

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
  - A row left out of the answer is a lost claim: taken over by another owner, or released,
    removed or expired.
  - PostgreSQL does it in one `update ... set start_ts = now() at time zone 'UTC' ... returning *`,
    the clock expression its reservations write and its sweep compares against.
  - `replaceIfObserved` does not fit. It writes the caller's whole row with a start time from the
    caller's clock, while the PostgreSQL sweep compares against `now()`.
- **What moves.** Only the stored start time. With the lease-end index of #1197 (D1110), a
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
  - It is counted as `lostClaimCount` (see "As built in #1203").
  - An application callback cannot be stopped; only its outcome is discarded.
- **Deadlines that come from the lease stay at the first lease end.** These are the outbound hold
  and the RTC send expiry; without this, a held send would never end. Renewal covers only the gap
  until the release lands.
- **Fencing.** The stores already refuse a stale release, and the handlers' domain writes have
  their own guards. Application dispatch, carrier sends and `writeEndedReceipt` are not fenced:
  renewal makes a second run rare, not impossible. A crash still redelivers. No fencing token is
  proposed.
- **#1195's claim-row rule, as it now stands.** #1195 (`origin/claude/alm-ordered-delivery`) keeps a
  browser session's copy while a claim hands it to the app: the copy's slot, envelope, owner row,
  track progress and record last until the claim's FIRST lease end, and no later
  (`startALSessionDeliveryLease`, `computeALSessionDeliveryLeaseMutations`; ruled on #1195,
  2026-12-18, "Wait up to the claim (Recommended)"). It does not write the claimed queue row. A copy
  whose kept slot ends with no completion is told `delivery-unfinished` and the copy after it is
  delivered.
  - The consequence for renewal: a renewed browser claim can outlive the retention #1195 gave its
    copy, so a handler slower than its first lease still has its copy told `delivery-unfinished`.
    The limits page states it (D1112).
  - The #1195 session's proposal, not a maintainer ruling: a renewal that would carry the claim past
    the copy's current retention also moves that copy's retention, in the renewal's own step. That
    is two writes in two stores: the work row in the queue store (the renewal), and the slot,
    envelope, owner and progress rows in the admission store.
  - The seam where that step would go: the renewal round in `ALWorkClaimLeases`
    (`packages/shared/alm/work/al-work-claim-leases.ts`, `renew`), after the queue's answer from
    `renewAll` and before the renewed leases are taken into the live set. No hook exists there yet,
    on purpose: the step is not ruled, and a hook with no caller would be unused code.
  - A check is owed once both exist. Whichever of #1195 and #1197 merges second tests #1197's
    lease-end ordering of RESERVED rows and that rule together on the merged tree.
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

## As built in #1203

Where the build differs from the design above, or says more:

- **The port carries `leaseMs`.** `ALWorkQueuePort.leaseMs` is what the renewed lease end
  (`renewALWorkLeases`) and the renewal's due time are computed from.
- **The cadence runs on the loop's clock.** A claim is due half the lease after its last renewal
  was asked for, or after its reservation's answer reached the loop, read on the loop's clock, so a
  slow renewal answer does not shorten the margin (review round 2); the lease end stays the store's stamp
  (ruling 3). A due time taken from the stamp spun at 0 ms when the store's clock ran more than
  half a lease behind the loop's, and renewed after the store's lease end when it ran ahead.
- **The live-claim owner** is `ALWorkClaimLeases` (`packages/shared/alm/work/al-work-claim-leases.ts`),
  one per `ALWorkLoop`. Its signal is read through `ALWorkLoop.getClaimSignal`.
- **The count** is `lostClaimCount`, in the `work-batch` diagnostic and in the outbound
  `effect-drain`; it is taken once a batch has released, and only by a batch that states a
  `work-batch`, so one that states none keeps it for the next. It is not visible on the inbound
  `effect-drain`: that event is built in #1195's file
  `packages/shared/alm/inbound/lane/al-inbound-store-lane.ts`, which this pull request does not
  touch. Nor is it visible on the receipt record, whose loop states no diagnostics
  (`al-receipt-record-worker.ts`, `diagnostics: undefined`). A lost claim's outcome is in none of
  the batch's outcome counts, so its batch completed fewer claims than it claimed and restores no
  readiness answer (`al-work-loop-readiness-restore.test.ts`). The completed keys no longer leave it
  out as well: review round 2 found that second check could not change any restore.
- **A lost claim's attempt says this owner does not retry it.** Its signal aborts with its own
  reason (`isALWorkClaimLost`). A prepared send it cancels states `attempt-settled` `cancelled`
  with `willRetry: false` and a detail naming the lost claim, not the disposal's or the sender's
  cancel. A claim is lost when its row was taken over, ended or expired, so whether anyone runs it
  again is not known; `willRetry: false` is the statement true in all three (review round 2;
  `willRetry` on a `cancelled` attempt changes no handle state). On a lane with the held-send
  watch the lost attempt's row is watched to its deadline as any held row is, review round 3.
  Where only this runtime claims the row (a memory lane, or a browser connect holding the
  session's Web Lock), the row's next claim takes it from the watch and settles the message; a
  row no claim takes, one past its deadline already among them, is stated `expired` by the watch,
  since an expired row is never claimed again. Where the Locks API is missing or its request
  fails, every tab owns the durable work, and the watch can state `expired` a message another tab
  took over and sent, as the outbound README states for a released row. Before, the lost attempt watched
  nothing, and a message whose deadline came before its first renewal (the renewal then finds the
  row expired), or whose claim rulings 9 and 10 ended before the deadline and whose row no
  claim took in time, was never stated `expired`
  (`packages/tests/shared/alm/outbound/lane/al-outbound-claim-renewal.test.ts`, both red before
  the fix). A newer claim of a row decides it in place of an older, lost one that settles late,
  so the watch tracks every attempt, and no longer reads the claim's signal. The newer claim also takes
  over the watched row the lost one took from the watch, and whether it was stated meanwhile, so it
  states the lapse once if it ends the row silently past the deadline (review round 3).
- **A batch that throws lets its claims lapse.** Its release drops every claim still held that it
  neither released nor retained; the row waits for its lease to end, as before renewal. Disposal
  joins the batch and the retained releases, so no renewal timer outlives it.
- **A claim found lost before its turn is not run.** The check before each claim renews if due, and
  a claim that renewal lost is skipped and releases nothing.
- **Releases wait for a renewal in flight.** `ALWorkClaimLeases.takeReleases` waits for a running
  renewal, then names each released row, and its lease end, as last renewed.
- **The hold ceiling (ruling 8).** A claim is renewed only while the renewal's lease ends within
  `AL_WORK_CLAIM_HOLD_CEILING_MS` (60 s, AppInbox's own reservation lease,
  `packages/shared-server/rallar-system/app-inbox/app-inbox-options.ts:6`) of its reservation's
  answer, read on the loop's clock (`ALWorkClaimLeases`, `renewUntilMs`). The ceiling is a total
  hold time, not a lease count: the ruling names AppInbox's 60 s lease as its value, and it reads
  so where it is used. At the renewal that would carry it past the ceiling the claim lapses, as a
  lost one does: its release is skipped, its signal aborts, it is counted in `lostClaimCount`, and
  its row waits for its last lease to end, which the lease sweep then recovers as on `main`. With
  the 10 s lease a claim is renewed ten times, its signal aborts 55 s after its reservation and its
  row's lease ends at 60 s.
- **The rows' end (ruling 9).** `renewReservations(observed, outliveTs)` carries the span a row
  must outlive (as first built, the lease), and each store leaves out a row whose expiry falls at
  or before the renewal's start plus that span:
  the pure compute shared by memory and IndexedDB (`computeResourceInboxRenewal`, which asks
  `isExpiredResourceEntry` at the new lease end where it asked it at the renewal's start) and
  PostgreSQL's statement (`expire_ts > now() + outliveMs`). The check lives in the store, not the
  loop: it replaces the expiry check the renewal already made, one lease later, on the clock that
  stamps the lease, so no clock skew between the loop and the store can let a lease reach the
  row's end. A lease ending at the expiry itself is refused, since the row is expired from that
  instant (`isExpiredAudit` compares `>=`) and could not be recovered in it. The claim is then
  lost as ruling 4 says, while its row lives: its last lease ends at most half a lease after, and
  before the row's end, so another owner can take the row over in between. As first built, with
  the lease as the span, that window was between 0 and half a lease (0 to 5 s); tested with
  #1195, gaps of 1 ms and 200 ms left the other tab too late, which ruling 10 answers. The two
  bounds compose by whichever comes first: the store's refusal (rulings 9 and 10) is a renewal
  asked for and answered without the row; the ceiling (ruling 8) is a renewal not asked for. The
  design's proposal of #1195's session, to move the copy's retention with the renewal, is not
  built: ruling 9 chose to stop the renewal instead.
- **Half a lease before the rows' end (ruling 10).** The port asks each row to outlive the new
  lease by half a lease: `renewALWorkLeases` passes `computeALWorkRenewalOutliveMs(leaseMs)`, the
  lease plus `leaseMs / AL_WORK_RENEWAL_RECOVERY_MARGIN_DIVISOR` (2) rounded up
  (`packages/shared/alm/work/al-work-queue-port.ts`), as `outliveTs`. The stores keep their one
  check; the store sets `startTs` and nothing else, so the span is only the refusal bound and the
  renewed lease still ends one lease after the stamp. The margin is the room another owner needs to
  recover a lapsed claim, an ALM choice, so it lives in the port, not the store contract. With
  the 10 s lease and a row ending at E, the store refuses a renewal at t once t + 15 s reaches E:
  the last renewal it accepts falls in [E − 20 s, E − 15 s), the last lease ends in
  [E − 10 s, E − 5 s), and another owner has more than 5 s and at most 10 s to recover the row. The
  claim lapses at the refused renewal, in [E − 15 s, E − 10 s): a handler loses up to 5 s more of
  hold, and an outbound send in flight, whose row ends at its deadline, is cancelled more than one
  lease and at most one and a half leases (10 to 15 s) before it, where it was 5 to 10 s. This
  holds for a claim taken more than one and a half leases before the row's end; a claim whose
  first lease already ends within half a lease of it is refused at its first renewal and keeps
  that lease. Tests: the store contract at the new bound on memory, IndexedDB and PostgreSQL
  (`queue-reservation-renewal-contract.ts`; on memory's frozen clock a row expiring at the bound is
  refused and 1 ms later renewed), the port's bound (`al-work-queue-port.test.ts`), the recovery
  window at eight phases of E = lifetime + 10 s (`al-work-claim-leases.test.ts`) and the
  outbound cancellation time (`al-outbound-claim-renewal.test.ts`), the last two red with the lease
  as the span. With #1195 a tab that stops running past the rows' end stays #1195's stated limit;
  no backstop is pending: #1195's owner will not build a stored "was claimed" mark.
- **The live lease end, for #1195.** `ALWorkLoop.getClaimLeaseUntilMs(key)` answers the held
  claim's lease end as the store last renewed it, beside `getClaimSignal`, and 0 once the claim is
  not held (lost, lapsed, replaced or released). It has no caller on #1203: the seam was agreed
  with #1195's owner, and its consumer, #1195's `resolve-al-session-delivery-end.ts:54`, reads it
  in place of the claim's first lease end; that change lands on #1195 after #1203 merges. A merge
  fact for whichever lands second: #1195 (`4edd253861`) made `recovered` a required field of
  `ALWorkClaim`, which on #1203 extends `ALWorkLease`; `renewALWorkLeases`
  (`al-work-queue-port.ts`) builds each renewed lease as `{ entry, leaseUntilMs }`, and a release
  keeps the claim's own fields (`{ ...release.claim, ...live.lease }`), so `recovered` survives a
  renewal while it stays on `ALWorkClaim`. `ALWorkLease.recovered` is not made optional: whichever
  of the two lands second copies `recovered` in `renewALWorkLeases`.
- **A failed renewal** (the store did not answer) is reported as a batch failure and tried again a
  tenth of the lease later; a report that throws is logged and cannot reject the releases.

## Rulings of 2026-12-18

The maintainer answered all seven questions below on 2026-12-18, asked one at a time. The answers,
word for word:

1. The doctrine question was asked in this form: "This writes outside AppInbox. It departs from the
   rule 'AppInbox is mandatory for every incoming database mutation'. Rows: start_ts on the
   resource_inbox rows of alm-inbound-admission, alm-outbound-admission and alm-receipt-record, set
   only if the row is still reserved as observed. Path: ALWorkLoop -> renewAll ->
   renewReservations; a batch can start from committed() on an incoming WS path. What AppInbox
   would cost instead: not measured. May the ALM work loop renew its own claims by this write?"
   - Options: "Approve the write (Recommended)" (approve it in the registry entries that already
     record these stores' claims and releases; alm-receipt-record stays under review), "Route
     through AppInbox", "No new write".
   - Answer: "Approve the write (Recommended)".
2. The mechanism. Options: "Renew at half the lease (Recommended)", "Per-claim release", "Longer
   lease", "Attempt deadline". Answer: "Renew at half the lease (Recommended)".
3. The clock for the renewed start. Options: "The store's own clock (Recommended)", "The caller's
   clock". Answer: "The store's own clock (Recommended)".
4. A lost renewal. Options: "Skip, abort, count (Recommended)", "Skip and count only". Answer:
   "Skip, abort, count (Recommended)".
5. Deadlines taken from the lease. Options: "First lease end (Recommended)", "Follow the renewed
   lease". Answer: "First lease end (Recommended)".
6. Fencing. Options: "No token; state the limit (Recommended)", "Fencing token". Answer: "No token;
   state the limit (Recommended)".
7. Scope. Options: "Browser and server (Recommended)", "Server only". Answer: "Browser and server
   (Recommended)".

Later questions were asked on 2026-12-18, after #1203 was built, and answered the same day, word
for word:

8. The upper bound. The question: "Claim renewal (#1203): should renewal of a work claim have an
   upper bound? Today on main a claim's lease is 10 s and nothing renews it, so a slow handler loses
   its claim and another loop runs the same row again (the bug #1203 fixes). As built, #1203 renews
   every held claim every 5 s with no limit: a handler that never returns keeps its row, and the
   unstarted rows of its batch (up to 16), reserved for as long as the process or page lives, and
   nobody else runs them."
   - Options: "Ceiling of N leases (Recommended)" (renew only up to a ceiling, e.g. 6 leases = 60 s,
     AppInbox's own lease; then the claim lapses, the sweep recovers it as today, and the lapsed
     claim's signal aborts; one constant and one test, no extra writes; a handler slower than the
     ceiling runs twice again), "No bound, state the limit", "Only the running claim renews",
     "Ceiling plus handler abort".
   - Answer: "Ceiling of N leases (Recommended)".
9. The rows' end, with #1195. The question: "Claim renewal (#1203) with #1195: what happens when a
   renewed browser claim outlives its message's stored rows? #1195 fixes the rows of an ordered copy
   in the browser to end at the message's lifetime plus one 10 s lease. With renewal, a handler can
   still hold the claim past that. Tested in a scratch merge of the two PRs with two tabs: the
   renewal keeps the other tab from taking the claim over until the rows are gone, and the app is
   then told 'held-message-expired' for a message its handler is in fact still running, which
   contradicts #1195's own rule that a handed message is reported as 'delivery-unfinished'."
   - Options: "Renewal stops at the rows' end (Recommended)" (renewal never carries a lease past the
     rows' own end; the claim lapses with the rows, the live tab recovers it and reports
     'delivery-unfinished'; no extra writes; code on #1203's side; a handler running past lifetime +
     10 s is told unfinished, a stated limit), "Rows follow the renewed lease", "Keep as is, state
     the limit".
   - Answer: "Renewal stops at the rows' end (Recommended)".

A later question was asked on 2026-12-19, after ruling 9 was built, and answered the same day, word
for word:

10. Half a lease before the rows' end. The question: "Claim renewal (#1203): should renewal stop a
    margin before the rows' end? You ruled that renewal never carries a lease past the rows' end, so
    the claim lapses with the rows and the other tab recovers it and reports 'delivery-unfinished'.
    As built, renewals come every 5 s and only a lease that would reach the rows' end is refused,
    so the last lease can end anywhere from 5 s to 1 ms before the rows vanish. Tested with #1195:
    when that gap is 1 ms or 200 ms the other tab is too late and reports 'held-message-expired'
    for a message the app still holds; with gaps of 2.5 s or more it reports
    'delivery-unfinished'."
    - Options: "Stop half a lease earlier (Recommended)" (the store refuses a renewal whose lease end
      plus 5 s would reach the rows' end; the other tab then always has 5 to 10 s to recover; no
      extra writes; a handler loses up to 5 s more of hold before the rows' end, and an outbound
      send in flight is cancelled up to 15 s before its deadline instead of 10 s), "Keep as built,
      state the limit", "Leave it to #1195 only".
    - Answer: "Stop half a lease earlier (Recommended)".

The design above is the one approved. The pull request that builds it records the write in
`docs/app-inbox-direct-write-registry.md` as ruling 1 says, and gives the second run that stays
possible a place on the limits page.

## The questions as they were put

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
