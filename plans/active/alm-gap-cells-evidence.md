# ALM relayed gap cells: evidence from the diagnostics on `main`

Status: diagnosis delivered; no product code changed. Read on 2026-12-19 at `main` `c3bc711240`. The fix was a later
slice; its sender work (#1211, #1215) is paused by D1129 (`docs/decisions/alm/d962-onwards.md`).

Naming: queue numbers are those of [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md) section 7. The gap cells are
`relayed-gap-renewal` (`rgr` below) and `relayed-unreceipted-gap-renewal` (`rugr`), three-agent family over `rtc` (G2;
queue item 18's leftover). Item 24 is the sender's version fence. `plans/active/alm-sender-control-path.md` is the
earlier diagnosis (#1199). It found no red-only mechanism and added the diagnostics read here. Its hypotheses were
re-tested here, not inherited.

## The answer

**Mechanism of lateness, shown in all three reds.** The origin does not admit the gap NACKs in time.

- Every renewal a red cell waited for was sent toward the origin 14 to 26 s before the deadline.
- While a durable batch runs, the origin admits incoming controls in that batch's turn queue, one after another
  (`packages/shared/resilience/bounded-turn-queue.ts:75-89`).
- Outside a batch, past the queue's page of turns, and while the queue is overdue, `runInTurn` runs a control at once
  instead
  (`packages/shared/alm/work/al-work-loop.ts:439-449`; `bounded-turn-queue.ts:55`). The greens show that too.
- Each step of the batch holds the waiting turns for at most 3 s. The wait behind other turns, and behind a chain of
  steps, has no bound, because time spent running turns counts toward none (`bounded-turn-queue.ts:13-20`).
- The design was ruled in D947 (#1025). It is pinned by
  `packages/tests/shared/resilience/bounded-turn-queue.test.ts` (`:51`, `:172`, `:200`), which passed 16 of 16
  locally.
- On a slow page one admission costs 1 to 16 s. A renewal that waits behind several such admissions misses a 30 s
  budget.

**What is not shown.** What makes the difference between red and green.

- The slow greens show the same mechanism at smaller sums.
- No measured property separates the classes with a margin. The nearest is the origin's median durable
  readiness-probe time over the hold: the three reds rank highest of 40 windows, by 38 ms. That probe reads how long a
  read queued behind the page's other IndexedDB transactions (`alm-observation-artifact.md`, `pageRegime`), so it can
  be the hold's own admission load as much as a property of the page. Measured over the 15 s before `send-3` instead,
  the separation disappears: a green ranks second, above two reds.
- Each red also has one aggravating event. Two of them were seen in no green window (the re-plan's start also fell at the end of the same cell's owner window). The third, admissions
  started side by side, was seen in two slow greens, after their required commits.
- No counterfactual was run in the lane. A local lane run was attempted, and RTC did not connect on this machine (see
  "Experiments"). A unit-level counterfactual of the queue alone is under "Experiments".

**Also not shown:**

- why one admission costs seconds on these pages;
- why these pages' IndexedDB is slow.

**Not the cause, by count** (with one exception, below):

- #1200's not-yet-in-sync retry (D1111): no not-yet-in-sync NACK was admitted in any window;
- conflicts on the message's version fence: 0 to 6 per window, in red and green alike.

The sender's version fence lost a commit in 2 of 40 windows. In red 1 the re-run it caused sat on the critical path,
for 1.5 s. Whether that decided the cell is not shown.

## Runs read

These are all the ALM conformance observation runs since #1199 merged (`1cf2f00ac3`, 2026-12-18 22:16 UTC) in which the
two cells ran. Ten three-agent `rtc` jobs ran in seven runs. Each job was classified by its job conclusion and its
per-cell lane result (`alm-lane-result/rtc-full-three-agent.json`), with the lane's own pace line.

- The re-plan exposure job ran on the three `main` pushes. It does not run on a pull request.
- The release gate's `alm-full` lane runs `ws` only. The smoke scope does not run these cells, so neither has an `rtc`
  run of them.
- Run 50466778366 (#1201) was still running when it was read. Its three-agent job had completed.

| Run (event, head)             | Job          | Pace (ms/op, regime) | `rgr`                                           | `rugr`                                       | Other red cell              |
| ----------------------------- | ------------ | -------------------- | ----------------------------------------------- | -------------------------------------------- | --------------------------- |
| 50399949847 (main 1cf2f00ac3) | main         | 16.39, normal        | green                                           | green                                        | none                        |
| 50399949847                   | re-plan 15 s | 65.09, slow          | green                                           | green                                        | `granted-rtc-ordered-relay` |
| 50408277396 (#1200 merge)     | main         | 6.88, normal         | green                                           | green                                        | none                        |
| 50410123036 (#1202 merge)     | main         | 1.56, normal         | green                                           | green                                        | none                        |
| 50461797950 (main b8edd34138) | main         | 21.94, normal        | green                                           | green                                        | none                        |
| 50461797950                   | re-plan 15 s | 63, slow             | green                                           | **red**, sender `gap-request-2-for-receiver` | `granted-rtc-ordered-relay` |
| 50462598728 (#1202 merge)     | main         | 2.14, normal         | green                                           | green                                        | none                        |
| 50463885070 (main c3bc711240) | main         | 50.75, slow          | **red**, sender `gap-request-3-for-recipient-b` | green                                        | none                        |
| 50463885070                   | re-plan 15 s | 56.41, slow          | green                                           | **red**, sender `gap-request-2-for-receiver` | none                        |
| 50466778366 (#1201 merge)     | main         | 3.38, normal         | green                                           | green                                        | none                        |

**Counts:**

- 20 cell runs: 3 red, 5 green slow, 12 green normal.
- Every red is on a slow job.
- All 6 normal jobs passed the family, and all 4 slow jobs failed it.
- Each cell has two origins, the sender and the owner (`receiver`). That gives 40 origin windows: 3 red, 13 green
  slow, 24 green normal.
- Every red failed at the origin's wait for a committed gap NACK, the step `gap-request-N-for-<receiver>`. It waits
  30 s from the origin's `send-3` (`HOLD_BUDGET_MS`,
  `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/relay-path/relayed-gap-renewal.ts:73-80`, `:131-150`).
- None failed at the held send's handle, failure mode (b) of #1199.

**Artifacts.** All ten three-agent lane artifacts were downloaded: the three re-plan exposure artifacts
(`alm-replan-exposure-<sha>`) and the seven main-job artifacts. They are in the session scratchpad, under
`alm-gap-cells-evidence/artifacts/run-<id>-{main,exposure}/`, beside the scripts that read them. Neither is committed.
The exposure job now uploads its lane artifact, which #1199's sample did not have.

## Timelines of the three red cells

Times are seconds from the origin's `send-3` result (the hold anchor). "Arrived" is the time the control reached the
origin's outbound lane: the `control-admission`'s time less `durationMs` less `turnWaitMs`
(`control/write-al-outbound-control-admission-diagnostic.ts:76-78`; the clock read is at
`lane/al-outbound-store-lane.ts:351`). In every red cell `recipient-b` was the relay. A NACK's send time is its
`acknowledgement-handoff` on the page that sent it.

### 1. Run 50463885070, main job, `rgr`: the sender's wait for `recipient-b`, request 3

1. **0.**
   - `send-3` (S3) commits.
   - The durable batch that started at −0.03 s had already selected its rows: S2's held send (`not-ready`) and S1's ACK
     window.
   - The ACK window's run lost on `sender-version` (`retryReason: conflict`, "Outbound ack timeout commit conflict"),
     so it ran again later, at 17.6 s, for 1.5 s.
   - That loss is the only sender-fence loss in this cell.
2. **3.6 to 31.3.** The next batch (27.5 s; the run ended at teardown, `end: aborted`) runs in this order:
   - the replay of a parked ACK, 4.5 s;
   - S2's ACK window, 2.3 s;
   - S3's `send-prepared`, from 10.4 to 11.2, 6.8 s into the batch;
   - S3's own ACK window, from 11.23 to 13.20. The first turn starts when it ends.

   S3 leaves the origin at **11.2 s**, the latest of all 40 origin windows. The next latest are 6.9 s and 4.5 s, both
   green slow. S3 reaches `recipient-b` at 11.38 and the owner at 11.47, so the gap opens 11 s into the 30 s budget.
3. **11.4 to 21.3.** `recipient-b` reports the gap at once and renews on its schedule (11.39, 13.79, 16.32, 21.29). It
   forwards each of the owner's renewals within 15 ms of receiving it.
4. **13.2 to 26.1.** From 13.19 on, the origin admits the controls one after another. Each starts when the one
   before it settled. The exception is the last row: between 17.58 and 19.10, the batch re-ran S1's lost ACK window
   (17.59 to 19.13).

   | Control (for whom)        | Arrived | Started | Settled |
   | ------------------------- | ------- | ------- | ------- |
   | repair                    | 11.53   | 13.19   | 13.26   |
   | request 1 (`recipient-b`) | 11.69   | 13.26   | 14.62   |
   | request 1 (owner)         | 13.19   | 14.62   | 14.66   |
   | repair                    | 13.99   | 14.66   | 14.69   |
   | request 2 (owner)         | 14.46   | 14.69   | 14.71   |
   | request 2 (`recipient-b`) | 14.46   | 14.71   | 17.58   |
   | request 3 (owner)         | 17.16   | 19.10   | 26.07   |

   Request 3 for the owner ran **7.0 s** on its own.
5. **To 30.4.** `recipient-b`'s request 3 was sent at 16.32. No verdict is reported for it before the deadline. Its
   arrival at the outbound lane is not measured.
   - The queue starts turns oldest first (`bounded-turn-queue.ts:75-89`).
   - Had this request been waiting before the owner's request 3 (17.16), it would have started at 19.10 in that
     request's place.
   - So it reached the lane after 17.16, at least 0.84 s after it was sent, or it never reached the lane while the
     batch was running.
   - Its place in the queue is inferred, not observed.
   - Its first and only inbound record on the origin is an `acknowledgement-association` at 30.42, `result: threw`,
     with both lanes `not-handled`, 18 ms after the cell failed. The record is published when the ingress ends
     (`packages/shared/alm/inbound/al-inbound-message-runtime.ts:502`), so the control's ingress was still open until
     then.
   - The two later renewals got the same record at the same moment.
   - The cell fails at 30.40.

### 2. Run 50461797950, re-plan exposure job, `rugr`: the sender's wait for the owner, request 2

1. S3 leaves at 1.8 s.
2. The relay forwards the owner's requests 1 to 4 at 2.92, 4.21, 7.92 and 13.23.
3. Seven admissions started between 13.884 and 13.905. Four had arrived at 3.9 to 4.7 s and waited 9.2 to 9.9 s, two
   had arrived at 8.2 and 8.5 s and waited 5.7 and 5.4 s, and one arrived at 13.9 s and did not wait.
   - The longer waits are more than the 3 s per-step bound (`AL_WORK_TURN_MAX_WAIT_MS`, `alm/work/al-work-loop.ts:28-34`).
   - Starting together within 21 ms is the pattern of two paths that start every waiting turn at once:
     - the queue's overdue release (`bounded-turn-queue.ts:98-106`);
     - its `close()` (`:92-96`), which `completeBatch` calls when no owed batch follows (`al-work-loop.ts:565-568`).
   - The starts fall at a batch boundary: the previous drain's record was written at 10.23, and the next
     `effect-drain-started` is at 13.889.
   - Which path started them, and which step held them past the bound, is not named by any diagnostic.
4. The seven admissions ran **side by side**, for 6.8 to 16.1 s each. The lane counted 23 `control-admission`
   conflicts on fence `backend` over the window, the most of all 40 windows. Four of the seven ended `pending-control`.
5. The owner's request 1 reached `pending-control` at 29.98. Its request 2 has no verdict before teardown
   (`acknowledgement-association` 30.63, `threw`). Its arrival at the outbound lane is not measured.
6. The cell fails at 30.10.

### 3. Run 50463885070, re-plan exposure job, `rugr`: the sender's wait for the owner, request 2

1. S3 leaves at 2.7 s.
2. The relay forwards the owner's requests 1 to 4 at 3.41, 5.48, 9.26 and 16.61.
3. At **13.0 to 14.0** the three pages plan and accept a new layout. This is the re-plan the exposure job exists to show
   (its API runs at a 15 s re-plan age).
4. The origin's turn queue is serial and slow. The first two turns ran from 3.72 to 6.58. The durable batch's record
   was written at 7.95. The owed batch opened at about 8.02, and its turns started at 10.08 after a 2,056 ms
   reservation of rows ("Red 3's batch boundary"). The waiting turns
   then ran one after another:
   - the owner's request 1 started at 10.09 and settled at 19.70 (9.6 s);
   - then a repair, 5.7 s;
   - then `recipient-b`'s request 2, from 25.35 to 29.07.
5. The owner's request 2 had arrived at 5.80. It started at 29.07 after a **23.3 s** turn wait, the longest of all 40
   windows. It settled at 29.08 as **`not-handled`**, 15 ms after it started, 1.6 s before the deadline.
6. The cell fails at 30.69.

`admitControl` answers `not-handled` in four places (`al-outbound-repair-admission.ts:144-146`, `:180-213`):

- the control does not decode;
- the sent message's snapshot is gone;
- for a room send whose own hop answers for it, the NACK's sender is not a hop peer of the plan
  (`isALOutboundOwnHopPeer`, against the page's current hop peers);
- the repair planner plans nothing.

None of the four emits a reason, so which one answered is unknown. The hop-peer check reads the current layout, so a
re-plan 15 s earlier is a plausible link. It is not shown.

On that page a committed admission took 0.8 to 9.6 s, so a commit started at 29.07 would probably have overrun the
deadline too.

## Red against green

From the same artifacts, by origin window. "Last required commit" is the latest commit of a gap NACK at the cell's
request floor (3 for `rgr`, 2 for `rugr`) over the origin's two receivers.

| Measure (origin window)                                   | Red (3)                                                                                  | Green slow (13) | Green normal (24) |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------- | ----------------- |
| Last required commit                                      | none by the deadline                                                                     | 9.3 to 22.9 s   | 1.4 to 15.2 s     |
| Latest arrival of a required renewal at the outbound lane | the missing renewal was sent at 4.2 to 16.3 s; its arrival is known in red 3 only, 5.8 s | 3.1 to 12.6 s   | 1.4 to 10.8 s (a) |
| Longest turn wait                                         | 2.1 / 9.9 / 23.3 s                                                                       | 3.0 to 17.8 s   | 0.3 to 10.5 s     |
| Median control admission (`durationMs`)                   | 1,360 / 14,389 / 2,023 ms                                                                | 39 to 2,404 ms  | 12 to 1,829 ms    |
| S3 leaves the origin                                      | 11.2 / 1.8 / 2.7 s                                                                       | 0.03 to 6.9 s   | 0.02 to 2.7 s     |
| Median durable readiness probe on the origin              | 771 / 1,006 / 795 ms                                                                     | 22 to 733 ms    | 5 to 647 ms       |
| Sender-version losses named (tally delta)                 | 1 / 0 / 0                                                                                | 1 in 13 windows | 0                 |
| Not-yet-in-sync NACKs admitted                            | 0                                                                                        | 0               | 0                 |

Notes on the measures:

- (a) 10.8 s is an `expedited` admission, whose "arrival" is the replay's start. With direct admissions only, the range
  is 1.4 to 8.5 s.
- Windows differ by measure:
  - control admissions: those settled from 0 to 30 s;
  - the conflict tally: 0 to 40 s, read from the drains' running totals. Both sender-version losses fell on claims
    that started just before `send-3`, at −0.02 and −0.98 s.

- The probe is the outbound owner's `readiness-probe` on the durable lane, from 15 s before `send-3` to the end of the
  gap waits.
  - That window is longest for the reds, about 45 s against 17 to 38 s, so it covers more of the hold's own admission
    load.
  - Over the 15 s before `send-3` alone, one red ranks first (red 2, 931 ms over 5 probes); a green (50399949847
    exposure, `rugr`, owner, 901 ms) is second, above the other two reds (898 and 751 ms).
  - The lane's own page probe (`pageRegime`) scored every one of the ten jobs `normal`.
- The tally is the lane's running `commitConflicts` total on durable `effect-drain`s, from `send-3` to 40 s after it.
- The renewals leave in time even in the reds: the missing one was sent toward the origin 14 to 26 s before the
  deadline. In red 3 the time is measured as lost in the queue. It is inferred in red 1 and not measured in red 2.
- The slow greens show the same mechanism: turn waits up to 17.8 s, single admissions up to 11.7 s, commits up to 22.9
  s. Even a normal-regime job (50399949847 main, 16.39 ms/op) had a 10.5 s turn wait. The difference is degree.
- No single measure above separates red from green with a clear margin. The durable probe median puts the three reds
  above all 37 greens in this window, by 38 ms. It does not in the window before `send-3`.
- Every NACK admitted in all 40 windows had reason `gap`. Since #1200 a not-yet-in-sync NACK's admission includes its
  retry write (D1111), but no such NACK was admitted in these windows. D1111 is not on this path.

### #1199's hypotheses, re-tested

- **Serial control admission and long drains on the origin: confirmed as the mechanism, with timing.**
  - #1199 inferred the cost per control from residuals. Here it is measured: 0.01 to 16 s per admission, with turn
    waits up to 23.3 s.
  - The queue is the batch's turn queue, serial by design (D947).
- **Control admissions park or lose `msg-version`: not a red-only cause.**
  - `control-admission`/`message-version` tallies are 0 to 6 in red and green windows alike.
  - `pending-control` appears in red 1 (once) and red 2 (four times, after the side-by-side release), and in 8 of the
    37 green windows (one to four times each).
- **A sender-fence conflict behind the post-release reschedule: not tested.** No red reached the release, so there was
  no post-release path to test.
- **A sender-fence conflict anywhere in the hold: present once.**
  - `bundle`/`sender-version` was named in 2 of 40 windows: red 1 and one slow green (50399949847 exposure, `rgr`,
    sender).
  - In red 1 it cost one re-run of S1's ACK window, 17.59 to 19.13, 11.3 s before the deadline. The re-run sat
    between `recipient-b`'s request 2 and the owner's request 3, on the path the missing request had to wait behind.
    Whether those 1.5 s decided the cell is not shown.
  - Fence `backend` hides which fence lost (`runtime-diagnostic-contract.md`, "`backend` means the fence is unknown").
    `control-admission`/`backend` was 0 to 23 per window, and 23 only in red 2.
- **RTC not-ready: no sign of it.** Every `send-prepared` `not-ready` in the hold windows is S2's held send, which the
  cell holds on purpose.
- **Layout change during a hold: once, in red 3, on all three pages.**
  - The only other window that saw any of it is the owner-origin window of the same cell, which stayed green. That
    window ends at 14.07, just after the owner page's `layoutPlanned` at 14.01.
  - None was seen in the other 38 windows, by `rallar.browser.formation.layout` events between the origin's
    `path-before-hold` and the end of its gap waits.
  - The identity assessment names no layout-held issue in any red job log. It cannot: a failed cell has no
    after-release layout read.

## Experiments

### (a) The real work loop on manual timers, fed red 3's numbers

This scratch test was not committed. It is `experiments/zz-scratch-gap-cell-turn-wait.test.ts` in the session
scratchpad, and it was copied under `packages/tests/shared/alm/work/` for one run, then removed. Vitest reported 3 of
3 passed, and the reviewer's re-run gave the same output.

**Setup.**

- It drives the real `ALWorkLoop` and `BoundedTurnQueue` on manual timers.
- The batch's claims are given fixed durations.
- Each incoming control is a turn offered through `runInTurn` at its measured arrival time. The turn holds the queue
  for its measured admission time.
- The outbound store lane and the admission itself are not in the test.
- Turn durations do not change when turns run side by side. In red 2, admissions run that way took 6.8 to 16.1 s
  each.

**Inputs (red 3, ms from `send-3`).**

- The first claim ends at 3,724, the observed first turn start.
- One middle step of 2,900 ms stands in for the observed 3.5 s batch boundary (6,584 to 10,085). The boundary's real
  shape is described under "Red 3's batch boundary".
- The owner's request 2 is given an assumed committed admission of 3,718 ms, the length of the request before it. It
  was observed answering `not-handled` in 15 ms.

| Case                                                                    | Owner's request 2: started | settled | turn wait | Deadline 30,693 |
| ----------------------------------------------------------------------- | -------------------------- | ------- | --------- | --------------- |
| Measured admissions, a 2.9 s single step in place of the 3.5 s boundary | 28,471                     | 32,189  | 22,675    | missed          |
| Same arrivals, admissions one tenth as long                             | 8,809                      | 9,181   | 3,013     | met             |
| Measured admissions, middle step 3,500 ms (> 3 s)                       | 9,584, beside four others  | 13,302  | 3,788     | met (a)         |

(a) This assumes that side-by-side admissions keep their serial durations. Red 2 shows they need not.

**What the test shows.**

- With every step under the bound, the queue runs the seven turns one after another, oldest first. The turn wait is
  the sum of its inputs, so it matches red 3 by construction. The 0.6 s gap to the observed 23.3 s is the one input
  that was not measured, the middle step.
- What the test confirms is that the queue serializes these inputs. It does not reproduce the lane.
- Of the two inputs varied, both move the renewal inside the deadline:
  - Shorter admissions do so serially.
  - A step past the bound does so only by starting the turns side by side. The test does not model the cost of that:
    in red 2, 23 backend conflicts coincided with it.

**What it does not show.** Why the admissions are slow.

### Red 3's batch boundary

This was read from the artifact after (a). Red 3 has one 3.5 s interval between turn runs with no release.

- Between the two turn runs (6.584 to 10.085), the durable batch's record was written at 7.946.
- The next batch's `effect-drain-started` is at 10.079. Its `claimDurationMs`, 2,056 ms, is the port's reservation of
  rows, not a selection read.
- A drain's start is its `effect-drain-started` time less its `claimDurationMs`. This holds to within 11 ms on the
  earlier batches (−0.050 against −0.049; 2.677 against 2.666).
- That puts the next batch's open at about 8.02, 75 ms after the previous record. The owed batch started at once.
- The boundary is two steps, each under 3 s: 1.36 s to the end of the previous batch, then 2.06 s of reservation.
- The five waiting turns then started one after another, from 10.085, 6 ms after `effect-drain-started`, inside
  `runWaiting`. They did not start side by side.

**Why no release fired.**

- The waiting turns are carried into the owed batch, and that batch's `open()` re-arms the 3 s bound from its own
  start (`al-work-loop.ts:537`, `:549-568`; `bounded-turn-queue.ts:37-50`).
- A wait across a batch boundary is therefore bounded by no single step.
- This is the accepted design.
  - D947's one-line summary is ambiguous here. It reads "Those waiting when reached (Recommended)" for the batch's
    end, and "Run them directly (Recommended)" for a batch's end with turns waiting, both "as built".
  - What was built and accepted already carried waiting turns into the owed batch. #1025 (`4a673a1b63`) built it, and
    D947 accepts that design as built. Its `runInTurn` doc reads "One handed after the batch's last turns runs in the
    batch a commit owes, or at once when none is owed."
  - `completeBatch` calls `close()` only when no batch follows (`al-work-loop.ts:565-568`).
  - A test pins the carry-over: `packages/tests/shared/alm/work/al-work-loop-turns.test.ts:156`.

**What that batch did next.**

- It ran turns from 10.085 to 29.886, about 19.8 s.
- Its two claimed rows never ran. Its record (`end: aborted`) was published at teardown, about 1.75 s later.

**Red 2, the same arithmetic.**

- The next batch's `effect-drain-started` is at 13.889, with a `claimDurationMs` of 2,759 ms. That puts its open at
  about 11.13. The previous record was written at 10.231.
- From an open at 11.13, the bound would fire at 14.13, after the observed starts (13.884 to 13.905).
- From 10.23, the boundary step is 3.66 s, over the bound. A release would then fire at 13.23, 0.65 s before the
  observed starts.
- Red 2's turns started side by side around its `effect-drain-started`. Red 3's started one after another inside
  `runWaiting`. Neither prediction matches red 2's starts, so the path that started them stays unnamed.

### (b) A local lane run under load: not produced

On this machine RTC did not connect in any local ALM lane run, so no gap cell could be reached.

**Setup.**

- The lane commands ran outside the sandbox, as did the `lsof` port checks.
- Before runs 2 to 4, `lsof` found no listener on the chosen ports (API 18380, SPA 5377, control 5380). No `lsof` ran
  before runs 5 and 6.
- The environment values below are those of the launching command lines. The logs do not record them.
- Every run used the in-memory API.
  - Runs 4 to 6 also set `RALLAR_API_CONFIGURATION_PROFILE=prod-in-memory` and `RALLAR_ICE_MODE=local`.
  - Runs 1 to 3 set neither.

**Runs.** Logs are in `experiments/local-run-<n>/log.txt`.

| Run | Selection                                                   | Result                                                                                                                          |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `three-agent` over `rtc`, full scope, the two cells         | The API did not start: `Cannot find module 'hono/bun'`. The worktree had no install of its own.                                 |
| 2   | the same, with `node_modules` linked to the main checkout's | The same failure. The main checkout's install has no `hono` 4.11.9 under `apps/api-v1`. The worktree then had its own `npm ci`. |
| 3   | the same, after `npm ci`                                    | Both cells failed at the origin's `connect`: `RALLAR_BB_RTC_READY_TIMEOUT`.                                                     |
| 4   | the same, with the profile and ICE mode set                 | The same failure.                                                                                                               |
| 5   | family `baseline`                                           | "No tests found": `baseline` is not a family name.                                                                              |
| 6   | `two-agent` over `rtc`, smoke scope                         | Every cell failed at `connect` with the same timeout (6.7 min).                                                                 |

**A second observation.** Another session (#1203's) independently reports that today, on `main`, the local
three-agent lane fails at `connect` with `RALLAR_BB_RTC_READY_TIMEOUT` over `rtc`, while the same lane over `ws`
passes 2 of 2.

**What the runs do not tell apart.** RTC on this machine failing, and a restriction on local or UDP binding in the
environment the browsers ran in, explain the timeout equally. Which one it is was not tested.

The branch is docs-only on top of `c3bc711240`, so the code under test is `main`'s.

**Load and burners.**

- No CPU burners were started, so none had to be stopped.
- `uptime`, run in the launching shells, showed load averages of 30.5 / 36.9 / 32.3 at 10:49 and 9.6 / 19.0 / 25.5
  before run 4.
- A counterfactual needs a red to compare against, so no scratch patch was tried.

**What a reproduction needs.** A machine where local Playwright RTC connects, or a hosted dispatch of the exposure job
from a scratch branch. Neither was available to this slice.

## Cause, and what stays open

**Shown: the mechanism of lateness.**

- (a) It is present in all 3 reds. The renewal each cell waited for was sent toward the origin 14 to 26 s before the
  deadline, and it had no committed verdict by the deadline.
  - Red 3: it is measured waiting 23.3 s in the turn queue.
  - Red 1: it is inferred, from the queue's oldest-first order.
  - Red 2: its arrival is not measured.
- (c) While a durable batch runs, the origin admits incoming controls in that batch's turn queue, one after another
  (`bounded-turn-queue.ts:75-89`). The path is `al-work-loop.ts:439-449` from `lane/al-outbound-store-lane.ts:347-353`.
  A step holds the waiting turns for at most 3 s. The wait behind turns, and behind a chain of steps, has no bound.
- On a slow page each admission costs seconds.
- Fed red 3's arrivals and admission times on manual timers, the real work loop and turn queue run them one after
  another. The test confirms that the queue serializes these inputs; it does not reproduce the lane ("Experiments",
  (a)). With the same arrivals and admissions a tenth as long, the renewal meets the deadline.
- The wait also carries across batches.
  - In red 3 the waiting turns crossed a batch end and the owed batch's 2,056 ms row reservation.
  - The owed batch's `open()` re-arms the 3 s bound, so the 3.5 s interval released nothing.
  - This carry-over is the accepted, as-built design (#1025, D947), pinned by `al-work-loop-turns.test.ts:156`.
    D947's one-line summary words it ambiguously ("Red 3's batch boundary").

**Not shown: what separates red from green.**

- The slow greens show the same mechanism at smaller sums: their latest required commit was at 22.9 s.
- Criterion (b), a cause absent from or below threshold in the greens, is therefore not met by the mechanism itself.
  "Committed by the deadline" restates the outcome.
- The closest measured separator is the origin's median durable probe over the hold, by 38 ms. It depends on the window
  and may be the admissions' own load (above). It is a correlation, not a named cause.

**One aggravating event per red.** No counterfactual was tested for any of them.

- **Red 1:** S3 left 11.2 s late. Because the renewal schedule starts when the gap opens, that used 11 of the 19.5 s
  allowance (`GAP_REQUEST_ADMISSION_ALLOWANCE_MS`). S3's own ACK window then held the first turns until 13.2 s.
  No green window had a third send that late (the next latest is 6.9 s).
- **Red 2:** seven admissions started together after waits up to 9.9 s, then ran side by side, with 23 backend
  conflicts. Admissions starting together were also seen in two slow greens:
  - 50463885070 exposure, `rgr`, sender: six at 21.17 s;
  - 50461797950 exposure, `rgr`, sender: six at 23.61 s.

  In both they came after the required commits, and their waits were at most 3.3 s.
- **Red 3:** a re-plan during the hold, then a `not-handled` verdict. The re-plan was seen in no other green window, apart from the start of the same re-plan at the end of the same cell's owner window.

**Open:**

- Why one gap NACK admission costs 1 to 16 s on these pages, when the same admissions cost tens of milliseconds on
  fast ones. The admission's reads and writes are not timed separately: `commit-phases` covers dispatch and repair
  commits, not control admissions.
- What separates red from green beyond degree.
- Whether the durable probe's queueing is a property of the page or the hold's own load. IndexedDB contention between
  the inbound and outbound lanes, and CPU starvation, are both plausible. Neither is shown.
- Which path started red 2's seven turns together, and which step held them past the 3 s bound. Neither timing
  prediction matches their starts ("Red 3's batch boundary", "Red 2, the same arithmetic").
- Which of the four `not-handled` branches answered red 3's request 2.

**Not attempted:**

- A committed unit test. The queue's serial order and its unbounded wait behind turns are its specified behaviour, and
  existing tests pin them. The scratch test in "Experiments" stays uncommitted.
- A counterfactual lane run: the same cell without the late S3, without the side-by-side start, or without the
  re-plan. No local lane reached RTC readiness ("Experiments", (b)).

**Evidence that would decide what is left:**

- a per-phase timing of a control admission (authority read, repair plan, commit);
- the branch and reason of a `not-handled` verdict;
- the step that releases overdue turns, or the close that starts them, named in the `effect-drain` record;
- about ten more slow-regime runs of the family, to make the probe-median separation more than three points.

## Item 24

**What the code says (at `c3bc711240`):**

- The sender fence is the row `<ns>:version:<senderId>` (`admission/al-outbound-admission-keys.ts:12-14`).
- It is written only for bundles that set `fencesSender` (`admission/al-outbound-admission-store.ts:1109-1115`).
  `fencesSender` is derived only for dispatches (`compute-al-outbound-dispatch.ts:191`), by D780's shared read
  (`admission/al-outbound-admission-reads.ts:149-153`).
- `msg-version` is written for every candidate (`admission/al-outbound-admission-store.ts:1116-1118`).
- Since #1200 (D1111) the not-yet-in-sync retry commits in the NACK's own admission. The separate retry-schedule commit
  and its sender-fence check are gone, so that row of #1199's table no longer exists.

**What the runs say:**

- The sender fence lost a commit in 2 of 40 hold windows, once each.
  - In the green one, the cell passed anyway.
  - In red 1, the re-run it caused put 1.5 s on the path ahead of the missing request. Whether that decided the cell is
    not shown.
- A `backend` conflict can hide a sender-version loss. In red 1, red 3 and most greens those counts are 0 to 11. Red 2's
  23 come from seven admissions run side by side, which take no sender fence (#1199: control admissions never take it,
  `control/al-outbound-control-admission.ts`).

**Verdict:** item 24 is not the mechanism of the red gap cells. It lost a commit in one of the three, and the
evidence does not show whether that loss decided it. It stays what the readiness plan queues: a narrowing of
which commits fence the sender, under D780's rule, whose "This writes outside AppInbox" question comes before any code.

## What a fix slice would touch

These are candidate fixes, not a design, and none is chosen. The choice is the maintainer's. Each one's cost is what
the evidence and the code show, not a measurement.

1. **Shorten each control admission on a slow page.**
   - Needs first: a per-phase timing of an admission (authority read, repair plan, commit), because which phase costs
     the seconds is unknown.
   - Cost: unknown until that is measured. A new diagnostic touches the diagnostic contract.
   - Changes no queue semantics.
2. **Let a newer renewal take the place of an older waiting one** (same message, same logical recipient).
   - Effect: in red 3 the owner's request 2 would not have waited behind its own request 1's 9.6 s. Whether it would
     then have committed in time is not known: the 3,718 ms used for its committed admission in (a) is assumed, not
     measured.
   - Cost: the queue gets keyed turns, which it does not have today. The superseded NACK is never admitted, so its
     history row and its count are gone, and whether any rule depends on every renewal being admitted is unchecked.
   - Changes `bounded-turn-queue.ts`, `al-work-loop.ts` and `al-outbound-store-lane.ts`. The last two are also
     changed by #1203.
3. **Bound a turn's whole wait, not each step**: a turn that has waited past a limit starts directly.
   - Cost: D947 rules "3 s per step, then direct (Recommended)" for a turn's wait behind the claim in flight. The
     wait behind other turns has no bound. That is the as-built design the maintainer accepted under "Accept the
     design (Recommended)", so changing it needs a new ruling. It also changes the test that pins it
     (`bounded-turn-queue.test.ts:172`).
   - Admissions started this way run beside the batch and beside each other. In red 2, admissions started side by
     side coincided with 23 backend conflicts and four `pending-control` results. That they caused them is not
     tested, and `pending-control` also appears in 8 green windows.
4. **Run waiting turns at a batch's end even when a batch is owed.**
   - Today the turns are carried into the owed batch (`al-work-loop.ts:537`, `:549-568`). This is the accepted,
     as-built design of #1025 and D947.
   - In red 3 the turns waited across a batch end and a 2,056 ms reservation of rows.
   - Cost: it reverses accepted, tested behaviour, so it needs a new maintainer ruling and a change to
     `al-work-loop-turns.test.ts:156`. The owed batch would also start later, by the turns' run time.
   - It removes one carry-over, not the serial wait.
   - Its effect on reds 1 and 2 is not shown.
5. **Stop starting waiting turns side by side**, on the overdue release or `close()`, for control admissions.
   - Cost: those turns then wait longer, which lengthens the serial wait in (3)'s place.
   - It trades the conflicts that coincided with side-by-side starts in red 2 for longer waits.
6. **Give the cell more time.** The 19.5 s allowance is sized on the slowest holds measured
   (`relayed-gap-renewal.ts:76-80`).
   - Cost: the cell proves less about how fast an origin answers a renewal.
   - It fixes nothing in the product.

The files:

- `packages/shared/resilience/bounded-turn-queue.ts`: the turn order, the overdue release and `close()`.
- `packages/shared/alm/work/al-work-loop.ts`: `runInTurn`, `AL_WORK_TURN_MAX_WAIT_MS`, and where a batch runs its
  turns.
- `packages/shared/alm/outbound/lane/al-outbound-store-lane.ts`: `acceptControlMessage`.
- `packages/shared/alm/outbound/al-outbound-repair-admission.ts`: the authority read and plan inside each admission.
- `packages/shared/alm/outbound/control/al-outbound-control-admission.ts`, and the admission store reads it makes
  (`packages/shared/alm/outbound/admission/`).
- With a diagnostic first: `control/write-al-outbound-control-admission-diagnostic.ts`.
- If the recipe changes: `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/relay-path/relayed-gap-renewal.ts`.

**Overlaps with open work, checked on 2026-12-19:**

- **#1203** (`claude/alm-claim-renewal`) changes `al-outbound-store-lane.ts` and `al-work-loop.ts`.
- **#1195** (`claude/alm-ordered-delivery`) changes `alm/work/al-work-queue-port.ts` and the inbound side.
- Its sender slice was not read here. It shares the outbound sender files above, so the fix slice must not run beside
  it. None of the files above is in `packages/shared/alm/inbound/**`, `packages/shared-web/browser/messages/**` or
  `packages/shared-web/browser/al-runtime/**`.

## How this was read

The scripts are in the session scratchpad and are not committed. Each one reads the snapshot
`alm-observation/rtc-full-three-agent-snapshot.json` of each artifact:

- per-cell recipe steps from `results[].result.value.results`;
- the outbound `effect-drain` claims, `control-admission` events and readiness probes;
- the inbound `acknowledgement-handoff`, `acknowledgement-association` and `admission-outcome` events by control id.

The job logs gave the pace lines and the failing step of each job.
