# A control admitted in the lane's own order (P4)

Queue item 18's second part. On 2026-11-30 the maintainer ruled that the fix of the slow-claim measurement (P4) is
built "In R1b's design (Recommended)". On 2026-12-02 the ruling "Own PR, started now (Recommended)" moved it to a pull
request of its own, stacked on #1003. This design was accepted, and its questions were answered, under the maintainer's
overnight instruction of 2026-12-02. Each answer is marked to be confirmed.

## 1. What was measured

The measurement is on branch `claude/alm-slow-claim-measurement`, not merged. Runs 46312777736 (fast) and 46312786069
(slow, both relayed cells red). The figures are in P4 of `alm-v1-production-readiness.md`.

- **Who is slow.** On the origin pages, a directly admitted control (gap NACK, repair, ACK) took 1.6 s at the median on
  the fast runner and 3.1 to 5.6 s on the slow one, with p90 up to 10.5 s.
- **Where the time goes.** On the slow sender: reads 41 %, writing the parked row 31 %, the commit 13 %, the repair
  authority 9 %, the proof 6 %.
- **Why the reads are slow.** The transactions waited up to 3 to 4 s before their first answer. They queued behind the
  durable batch's transactions on the one IndexedDB database the lanes share.
- **Why controls run twice.** Half to three quarters of these admissions then lost the message's version fence to
  another commit for the same message. They were parked and ran again inside the batch.
- **The contrast.** Recipient-b, with no batch beside it, admits the same controls in 2 to 10 ms.

#1003 built F1 (expedited replays run oldest first) and F2 (up to three in-call commit attempts). F2 cut the parked
controls from 42–53 a run to 7–27, and claims run twice from 2–6 to 0–1. Both relayed gap cells still failed on the slow
runners, at 62 to 83 ms/op. The direct admission still reads and commits beside a running batch. On an IndexedDB store,
each of its transactions waits for the batch's.

## 2. How the code stands

File references are at #1003's head.

- **The arrival.** A control reaches `ALOutboundStoreLane.acceptControlMessage`, or `acceptReceipt` for a receipt
  (`outbound/lane/al-outbound-store-lane.ts`). It is admitted directly: repair authority, read, proof, effect slots,
  and a commit under the `msg-version` fence, up to three attempts.
- **The park.** After three lost attempts, it writes an `admit-control` row. `expedite` names that row to the running
  batch.
- **The batch.** `ALWorkHandler` (`work/al-work-handler.ts`) runs one batch at a time. Before each claim, `shiftClaim`
  takes the expedited rows, oldest first.
- **What a batch is.** Its claims run one after another. Each claim's reads and commit are IndexedDB transactions.
- **The database.** The inbound and outbound lanes, and the WS-client and RTC-overlay outbound stores, use one database
  per scope (`toBrowserALRuntimeDbName`). Each has its own connection; all share the `entries` and `alm-work` stores.
- **The conflict.** A readwrite over overlapping stores waits for the readwrites created before it, whichever connection
  made them. So a direct admission beside a running batch waits for the batch's transactions, and the batch commits
  the same message's rows while the admission reads.
- **Nothing in memory answers "does the lane hold work for this message".** Only "a batch is running" is known
  (`ALWorkHandler.batch`).

## 3. The design: the batch admits it between claims

A control that arrives while the lane's batch is running does not race the batch. It is queued in memory and admitted
by the batch itself, between two claims, in arrival order.

- **`ALWorkHandler`** gains a generic turn: a task handed to it while a batch runs is queued, in memory, and run by
  that batch before its next claim. The batch takes its expedited claims first, then the queued turns, oldest first,
  then its next claim. With no batch running, the handler answers that there is no batch, and the caller runs the task
  itself. The batch does not end while turns are queued.
- **`ALOutboundStoreLane.acceptControlMessage` and `acceptReceipt`** hand their admission to that turn. With no batch,
  they admit directly as today. The admission is the same code in both cases: repair authority once per arrival, F2's
  three attempts, and the park when all three lose.
- **The caller's promise** settles when the turn ran, with the same result as today. The carrier waits as it already
  waits for a direct admission.
- **Order.** Turns run oldest first (F1's rule) and after the expedited claims already taken. A turn's admission never
  interleaves with a claim of the same batch. That removes the version-fence races with the batch, and the reads that
  waited for the batch's transactions.
- **The bound.** At most `AL_OUTBOUND_WORK_PAGE_SIZE` (16) turns wait per lane. An arrival past the bound is admitted
  directly, as today. When a batch is disposed, its queued turns are run directly. So no arrival waits forever, and none
  is dropped by the queue.
- **No turn inside a claim.** A batch that waited on a turn queued from inside its own claim would never reach that
  turn. So the build first confirms, from the callers, that no claim of a lane awaits that lane's
  `acceptControlMessage` or `acceptReceipt`. A call made from inside a running claim, if one is found, admits
  directly, and a test pins it.
- **What is not changed.** The inbound lane's batch still shares the database. A turn's transactions can still wait for
  the inbound lane's, and those waits are not measured on their own. The lane rerun says whether what is left matters.

### The transport admission path

| Requirement                                                | How this design meets it                                                                                                                      |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Read, compute, validate, write                          | Unchanged. The turn runs the same admission.                                                                                                  |
| 2. Reads before the transaction                            | Unchanged.                                                                                                                                    |
| 3. Conditional writes, fences first                        | Unchanged. The fence now loses less often.                                                                                                    |
| 4. A lost write is the typed conflict                      | Unchanged.                                                                                                                                    |
| 5. A work row alone is one insert-if-absent                | Unchanged. The park is still `retainIfAbsent`, and runs less often.                                                                           |
| 6. An undecodable row fails closed                         | Unchanged.                                                                                                                                    |
| 7. Only the dequeue lock                                   | No lock is added. The turn is an in-memory order, not a store lock.                                                                           |
| 8. One implementation for memory, IndexedDB and PostgreSQL | The turn lives in `ALWorkHandler` and the lane, which every composition uses. The WS server's outbound lane admits its controls the same way. |
| 9. At most three in-call retries                           | Unchanged: F2's three attempts, inside the turn.                                                                                              |
| 10. One authorization per arrival                          | Unchanged: the repair authority is read once, inside the turn.                                                                                |

**Writes.** No write is added, moved or widened. A turn writes what the direct admission writes, and the park's
`admit-control` row is written less often. `docs/app-inbox-direct-write-registry.md` is not changed.

**Durability.** A queued arrival is not admitted until its turn runs. If the page dies first, the control is lost, as
one that arrives at a closed page is. Its sender renews it, as a gap NACK, a repair request and an ACK already are.

## 4. Questions, decided under the overnight instruction of 2026-12-02

Each would have been put to the maintainer one at a time with AskUserQuestion. Each was decided under the maintainer's
overnight instruction of 2026-12-02 and is to be confirmed. Each lists every option, the option taken, and what it costs
if it is wrong.

1. **How the origin admits a control while its lane's batch runs.**
   - Options:
     - "The batch admits it between claims (Recommended)": in memory, no row, no direct attempt.
     - "Park it at once": write the `admit-control` row without a direct attempt. The write and its wait stay.
     - "Separate the lanes' databases": an IndexedDB schema split. It cuts the cross-lane waits, but not the version
       fence races.
   - Taken: "The batch admits it between claims (Recommended)".
   - Cost if wrong: the turn is undone in `ALWorkHandler` and the lane, and the direct path is as it is on #1003.
2. **Where it applies.**
   - Options:
     - "Every composition (Recommended)": memory, IndexedDB and PostgreSQL, through the one lane, as requirement 8
       asks.
     - "The browser only": a composition flag, and two behaviours to test.
   - Taken: "Every composition (Recommended)".
   - Cost if wrong: the WS server's control admissions also wait for its batch. The PostgreSQL integration suite and
     the medium-scale black-box gate check that before merge.
3. **The bound.**
   - Options:
     - "A page of turns, then direct (Recommended)": 16 per lane. An arrival past it is admitted directly.
     - "No bound": every arrival waits for the batch.
   - Taken: "A page of turns, then direct (Recommended)".
   - Cost if wrong: under a burst past 16, some controls race the batch as on #1003.
4. **The design itself.** Accepted under the same instruction, to be confirmed.
5. **The batch's end, found in the build.**
   - Options:
     - "A batch runs the turns waiting when it reaches them; later ones go to the next batch (Recommended)".
     - "The batch does not end while turns are queued", as section 3 first said: on the probe, a stream of arrivals
       held one batch open for 10.8 s and its timer claims never ran.
   - Taken: "A batch runs the turns waiting when it reaches them; later ones go to the next batch (Recommended)".
   - Cost if wrong: a turn handed during a batch's last turns waits for the next batch's start, one selection later.
6. **Where the turn queue lives.**
   - Options:
     - "Beside the handler, in `alm/work/` (Recommended)": no reviewed limit changes.
     - "In `packages/shared/resilience`, raising its density disposition from 22 to 23": a loosened reviewed limit,
       which waits for the maintainer.
   - Taken: "Beside the handler, in `alm/work/` (Recommended)".
   - Cost if wrong: one file moves to `resilience/` with the disposition raised, once the maintainer approves.
7. **A batch's end with turns waiting.** Decided under the maintainer's overnight instruction of 2026-12-02, to be
   confirmed.
   - Options:
     - "Run them directly unless a commit is owed (Recommended)": a batch a commit owes runs them after its selection;
       with none owed they run at once.
     - "Start a follow-up batch for them": a selection, a finalize sweep and a probe for each tail arrival, and on the
       WS server, where `settleServerRow` lands `acceptServerReceipt` right after a commit starts a batch, a chain of
       such batches.
   - Taken: "Run them directly unless a commit is owed (Recommended)".
   - Cost if wrong: a turn left at a batch's end races the next batch like a direct arrival.
8. **A turn's wait behind the claim in flight.** Decided under the maintainer's overnight instruction of 2026-12-02, to
   be confirmed.
   - Options:
     - "Bounded at 3 s per claim, then direct (Recommended)": `AL_WORK_TURN_MAX_WAIT_MS` bounds any one runner step --
       a claim with its successor claim, an expedited claim, the finalize sweep and selection, or the release flush -- never time spent running turns, and not a turn's wait in all:
       an expedited chain (reruns or several expedited rows) can hold a waiting turn for a multiple of 3 s. The slowest
       single claim measured on a slow runner, a 2.4 s repair-hint claim, finishes inside it.
     - "Unbounded": a turn waits for the claim in flight however long it takes.
   - Taken: "Bounded at 3 s per claim, then direct (Recommended)".
   - Cost if wrong: behind an outlier claim, the waiting controls race the batch and each other as on #1003; with no
     bound at all, a claim that hangs holds every waiting control with it.

## 5. Validation

- **Test first.**
  - The turn in `ALWorkHandler`: it runs between claims, oldest first, after the expedited claims; the bound; the
    direct answer with no batch; and disposal.
  - The lane: a control that arrives during a batch is admitted in a turn and does not park.
  - The fence probe (`al-outbound-control-fence-contention.test.ts`): parks fall to none at the probe's delays where
    the batch was the only writer.
- **The suites.** `packages/tests/shared/alm`; the WS server and receipt-capture suites; the PostgreSQL integration
  suite on a fresh database; and `test:api-v1:black-box:postgres:medium-scale`, since the server's lane changes too.
- **Gates.** `typecheck`, the tests typecheck ratchet, `check:direct-writes`, the changed style gates, and the bundle
  budgets measured merged with `main`. `browser/rallar.ts` is at 340.1 of 341 KiB on #1003.
- **The lane.** Three full-scope `alm-conformance-observation.yml` runs on the branch, each with `alm-replan-exposure`.
  Read the job conclusions. Compare with #1003's runs and the 14-run `main` baseline on these figures:
  - `admit-control` p50 and p90;
  - claims run twice;
  - the longest batch;
  - parked controls;
  - the relayed gap cells' result on slow runners.
- **Budgets.** The cells' budgets are not changed.

## 6. Built

- **The turn.** `ALWorkTurnQueue` (`packages/shared/alm/work/al-work-turn-queue.ts`) is the generic mechanism: turns
  offered while it is open wait, at most a bound of them, and its runner runs those waiting when it reaches them,
  oldest first, one after another; closing starts every waiting turn at once. The bound is per step of the runner
  (decision 8): `startStep()` arms `AL_WORK_TURN_MAX_WAIT_MS` (3 s) when a claim, the selection (`open()`) or the
  release flush starts, and `runWaiting()` disarms it when the runner comes back to the queue and arms it again when
  its turns end, so the expedited claim read after them is bounded too; time spent running turns counts toward
  nothing. A turn waits at most 3 s behind any one step -- a claim with its successor claim, an expedited claim, the finalize sweep and selection, or the release flush -- not 3 s in all: an expedited chain can hold it for a multiple of 3 s. A closed queue arms nothing. The timer comes
  in as the handler's required `timers` dependency; the lanes and the receipt-record worker pass
  `createDefaultBackgroundTimers()`, and handler tests pass manual timers. If it fires, every turn then waiting starts at once, each once, and the queue refuses
  turns until the next step. A first build bounded
  each turn's own wait; turns then timed out behind slower turns (below). `ALWorkHandler.runInTurn` offers to it,
  bounded at the owner's `pageSize` (16 for the outbound lane), and runs the task at once itself when the queue refuses
  it, so its callers hold no branch. A batch opens it when it starts. `shiftClaim` takes the expedited claims first;
  with none held it runs the waiting turns, claims a row a turn parked, then shifts its next claim. Disposal closes it,
  so the waiting turns run directly, and so does a batch that fails: handed on, they would start one failing batch
  after another.
- **One change from section 3.** "The batch does not end while turns are queued" was built first as written: the
  batch ran turns until none waited. On the fence probe at 100 ms a stream of arrivals then held one batch open for
  the whole 10.8 s window, and no `repair-hint` or `ack-timeout` claim ran, since a batch selects once. As built, a
  batch runs the turns waiting when it reaches them. One handed during its last turns runs in the batch a commit owes,
  after that batch's selection, or at once when no commit is owed: the handler closes the queue whenever no batch
  follows (decision 7). A first build started a batch for such turns; on the WS server a tail arrival would then cost a
  batch of its own, and could chain.
- **The lane.** `ALOutboundStoreLane.acceptControlMessage` and `acceptReceipt` hand their admission, unchanged, to
  `runInTurn`. A turn's verdict still reads `admission: 'direct'`.
- **Second review.** The bound is armed again when `runWaiting()` ends, so the expedited claim read after turns is
  bounded; `startStep()` arms nothing on a closed queue; the queue's unused `hasWaiting()` is gone; `timers` is a
  required handler dependency; the lane test waits on the 16 turns handed instead of a sleep. Queue tests pin the first
  two.
- **What a turn does not order.** Turns run between the claims a batch runs one at a time. A batch's dequeue group
  (`runClaimGroup`) starts its attempts together when the batch starts, and they stay in flight beside the turns, so on
  a lane that admits dequeued rows -- the WS server's -- a control still races the grouped rows' commits for the
  message fence. Oldest first holds among the turns waiting; an arrival past the page or behind a claim that outlasts
  the bound runs at once, possibly ahead of older waiting turns.
- **Style.** The turn queue lives beside the handler, in `alm/work/`, its one user. In `packages/shared/resilience` it
  would have been a 23rd primitive against that folder's reviewed density disposition of 22, and loosening a reviewed
  limit is not decided under the overnight instruction (decision 6).
- **The deadlock check.** No production path has a claim or a turn of an outbound lane wait for that lane's
  `acceptControlMessage` or `acceptReceipt`, so nothing admits directly from inside a claim. The callers are the
  runtime's two methods, reached from: incoming RTC frames and the RTC inbound lane's replay of a parked inbound control
  (`web-rtc-rx-streamer-service.ts`, `onControlMessage`); incoming WS frames and the WS client's inbound replays
  (`ws-queue-box-client-service.ts`); and the WS server's receipt aggregation, whose `acceptServerControl` serves
  incoming controls and whose `acceptServerReceipt` serves the receipt record's ended work, a handler of its own. An
  inbound batch that waits on an outbound turn closes no cycle: no outbound claim waits on an inbound batch. The one
  call from inside outbound claims is `WsQueueBoxServerTrackOrder.writeOutsideAudience`, which hands the server's own
  `not-sent` ACK to `WsQueueBoxServerReceiptAggregation.acceptControlMessage`; that ACK is always counted by the
  receipt record (`resolveWsQueueBoxServerHeadAbsentAck` routes only a recipient's ACK to the outbound owner), and a
  complete count only wakes the record's worker.
- **Tests that waited inside a claim.** Five tests awaited the runtime's admission inside a claim, inside another
  admission of the same lane, or before releasing a held claim, and would now wait forever. Their arrival is now
  admitted as another runtime of the store admits it (another tab of the session, another server instance), through
  `createTestALOutboundControlAdmission` or the new `createTestALOutboundReceiptAdmission`: the interleavings they pin
  still happen that way, and past the bound.
  - `first-hop/al-outbound-first-hop-wait.test.ts`: the two receipts that land between a resend's two commits.
  - `attempt-deadline/al-outbound-receipt-first-attempt.test.ts`: the refusal committed inside the send's commit.
  - `al-outbound-receipt-admission.test.ts`: the later receipt committed inside the earlier one's commit.
  - `al-outbound-acknowledged-receipt-timeout.test.ts`: the ACK beside a leased `ack-timeout` claim.
- **Tests that pinned the old order.** `outbound-ack-conflict-replay.test.ts` (six cases) awaited a parked verdict
  while the batch's first claim was held; the claim is now released first, since the batch admits the control after
  it. `al-outbound-durable-effects.test.ts` admitted a gap NACK while the batch was claiming; the batch now admits it
  in its turn, and the case is renamed for that. `al-outbound-message-runtime.test.ts` awaited an ACK while the send's
  claim was held; it now completes the send, then awaits the ACK. The fence probe binds each turn to the arrival's label, counts the
  turns, and asserts no arrival parks, where it asserted that direct attempts lost on a slow store.
- **New tests.** `packages/tests/shared/alm/work/al-work-turn-queue.test.ts`;
  `packages/tests/shared/alm/work/al-work-handler-turns.test.ts` (between claims, oldest first, after the expedited
  claims, a row a turn parked, the bound, no batch, the batch's last turns with and without a commit owed, the wait
  bound, a failing batch, a failing turn, disposal), with the expedite harness moved to `al-work-expedite-harness.ts`;
  `packages/tests/shared/alm/outbound/al-outbound-control-turn.test.ts` (a control arriving during a held claim is
  admitted after it, committed, with no `admit-control` row; one past a full page of turns is admitted at once beside
  the held claim, the same-runtime interleaving the rewritten tests used to drive through the lane).
- **The probe, before and after.** Per store operation, 50 / 100 / 200 ms: parked arrivals 4 / 4 / 4 before, 0 after;
  lost fence checks 16 / 17 / 17 before, 0 after; replays 5 / 6 / 6 before, 0 after. The admissions now queue one
  after another: the median gap commit latency rose from 1.4 / 2.8 / 6.1 s to 2.2 / 5.2 / 11.1 s, the longest from
  2.8 / 7.1 / 15.2 s to 3.0 / 7.9 / 17.8 s, and the window from 5.8 / 9.7 / 18.9 s to 6.3 / 11.5 / 21.4 s. The probe's
  store charges every operation alike and serializes nothing, so it cannot show the waits behind the batch's
  IndexedDB transactions that the turn removes; the lane rerun of section 5 decides.
- **The probe and the bound.** Bounding each turn's own wait counted its wait behind the turns before it: at 100 and
  200 ms per operation an admission takes over a second, so later turns outwaited 3 s, ran at once and raced: parks 2
  and 3, lost fence checks 10 and 11. Bounded per claim, at 0 / 5 / 20 / 50 / 100 / 200 ms: parks 0 at every delay,
  lost fence checks 0 / 0 / 2 / 0 / 0 / 0, every arrival at 50 ms and above taken in a turn, median gap commit latency
  21 ms / 75 ms / 0.5 / 2.1 / 5.2 / 11.1 s. The probe asserts no park at every delay again.
