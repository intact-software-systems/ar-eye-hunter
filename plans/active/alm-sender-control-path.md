# ALM sender control path: diagnosis of the relayed gap cells and the sender's version fence

Status: diagnosis delivered; no product code changed. Read on main `b3d37b0426` on 2026-12-18; revised after an
independent review the same day.

Naming: this document uses the queue numbers of [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md) section 7. Queue item 18
is the open part of G2, the relayed gap cells (the slice brief called it item 6). Queue item 24 is the sender's version
fence (the slice brief called it item 5).

## Queue item 18: what fails

Hosted job logs, three-agent family over `rtc`, read by job conclusion, not run conclusion. The sample is 40 `main`
pushes from 2026-12-10 to 2026-12-16.

- **Main observation job: red on 8 of 40.**
  - Three of the eight (48595702668, 48595366169, 48584099426) failed every job, `ws` included, with no lane
    measurement. They are left out below as environmental.
  - The other five (48577100805, 48621620890, 48678271736, 48693366454, 48706116699) ran at 59.5 to 81.75 ms/op.
  - Every pass ran at 54.88 ms/op or less. The 16 greens after 48706116699 ran at 49.84 ms/op or less, so they say
    nothing about runners above that speed.
- **Re-plan exposure job (15 s re-plan age): red on 16 of 40.**
  - The same three environmental runs are among them.
  - Two are the layout change the job exists to show.
  - Fast runners also fail in this job. 48879248118, at 18.56 ms/op, failed `relayed-gap-renewal` at the sender's
    `observe-acknowledged-2`, which is mode (b), below. 48651375409, at 19.14 ms/op, failed `granted-rtc-ordered-relay`.
  - Slow runners also pass: greens at 66.61 and 67.63 ms/op.
  - These results weaken the framing that only slow runners fail.
- **Pull-request runs at their merge commits.**
  - Red at 39.63 ms/op (49848986235), 58.69 (50067473113) and 64.94 (49645679292), and green at 69.46 (50113674472).
    All four are PR #1184 (`codex/mixed-provider-rtc`). It changes the api-v1 composition and
    `create-postgres-live-ws-notice-transport.ts`, the server the lane runs against, so these runs are not clean `main`
    equivalents.
  - 50067473113 also failed `granted-rtc-ordered-relay`, where `send-1` aborted.
  - Red at 61.56 ms/op (50102071823) is `codex/fjordfall-sandbox`, the only clean one of these branches.
  - Red at 58.45 ms/op (49780632544) is #1176's ALM branch.
- **Conclusion.** Runner speed makes a red more likely, but it does not decide one.
- **Two failure points.**
  - (a) The hold-phase wait `gap-request-N-for-<receiver>`.
  - (b) Seen more often since about 2026-12-10: the read of the held send's handle in the 30 s after its release
    (`observe-transport-accepted-2` or `observe-acknowledged-2`).

## Queue item 18: where the time goes

**Artifacts.** Eight lane artifacts were measured: six red and two green.

- The two greens are 50113674472 at 69.46 ms/op and main 49824496450 at 49.84 ms/op. The second is below this
  document's own 50 ms/op line, so it is not a slow run.
- The scripts are in the session scratchpad and are not committed.
- Times are counted from the failing origin's `send-3`.
- "NACK lag" is the time from the relay's forward (or the receiver's send) to the origin's commit.

| Run (ms/op)                   | Mode | NACK lag, median / max                                     | Release to handle               | Release to first repair commit of send 2 |
| ----------------------------- | ---- | ---------------------------------------------------------- | ------------------------------- | ---------------------------------------- |
| 50067473113 (58.7, #1184)     | b    | 16.2 / 23.2 s                                              | over 30.3 s; send 2 not re-sent | 22.6 s                                   |
| 49848986235 (39.6, #1184)     | b    | 21.0 / 24.6 s                                              | over 30.3 s; not re-sent        | 22.2 s                                   |
| 50102071823 (61.6, clean)     | b    | 5.2 / 15.2 s                                               | ACK 18 ms past the deadline     | 14.1 s                                   |
| 49168360485 re-plan (43.4)    | b    | 6.4 / 25.9 s                                               | over 30.2 s; not re-sent        | 24.4 s                                   |
| 49645679292 (64.9, #1184)     | a    | 11.7 / 13.7 s                                              | never released                  | none                                     |
| 49780632544 (58.5, ALM #1176) | a    | 22.7 / 25.7 s                                              | never released                  | none                                     |
| 50113674472 green (69.5)      | pass | 17.1 / 26.5 s (utr sender)                                 | 15.8 to 19.8 s (senders)        | 17.5 s (utr), 6.2 s (gap-renewal)        |
| 49824496450 green (49.8)      | pass | utr sender 10.8 / 14.8 s; gap-renewal sender 23.5 / 30.9 s | 21.7 to 22.1 s (senders)        | 9.8 s (utr), 19.1 s (gap-renewal)        |

In 49645679292, send 3 itself left 10.9 s late. In 49780632544, the origin parked 6 of 7 NACKs as `pending-control`;
its branch changes ALM code, so it carries less weight.

**What the cells have in common**, red and green alike:

- **Receivers and relay are fast.** Receivers renew on schedule, and the relay forwards in 4 to 12 ms.
- **The origin is slow.**
  - Its one durable outbound lane runs drains through the hold and the release.
  - The summed drain time over those windows came to 93 to 109 % in every cell. Drains that overlap on one worker are
    counted twice, so this is not an occupancy figure.
  - Its longest drains run 23 to 30 s, and claims are only 0.75 to 6.8 s of that.
  - The rest is mostly the control admissions that #1025 hands to the running batch as turns, plus selection.
- **Inferred cost per control.** The residual divided by the controls admitted is 1.3 to 3.6 s in the reds and 0.7
  to 2.0 s in the greens. Control admission emits no duration, so this is inferred, not measured, and it is not used
  as a finding below.
- **After the release, send 2 is not re-sent at once.**
  - Its original send row's claim settles as rescheduled. The reason is not emitted.
  - The re-send goes through the repair path: a `repair-hint` claim, a repair commit, then a repair copy.

**No red-only mechanism was found.**

- NACK lag, lane load and the inferred cost per control overlap between red and green. The green maxima, 26.5 s and
  30.9 s, are at or above the red maxima of 13.7 to 25.9 s.
- The figure that comes closest to separating them is the time from release to send 2's first repair commit:
  22.2 to 24.4 s in the three reds where send 2 never left, against 6.2 to 19.1 s on the greens' senders.
- Even that does not separate them cleanly. The clean red, 50102071823, had its first repair commit at 14.1 s.
- The difference is one of degree inside a 30 s budget, not a mechanism seen only in reds.

| Candidate                                                  | Verdict                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control admissions park or lose `msg-version`              | Not a red-only cause: `pending-control` was 0 to 1 at the failing origin in five reds. The green senders parked 6 (50113674472) and 5 (49824496450) and passed. |
| Serial control admission and long drains on the origin     | Present in red and green alike. It explains why the cells are slow, not why some go red.                                                                        |
| Post-release re-send through the repair path               | The nearest discriminator, by degree only: 22.2 to 24.4 s in three reds against 6.2 to 19.1 s in the greens. The clean red was at 14.1 s.                       |
| A sender-fence conflict behind the post-release reschedule | Not excluded. See "Queue items 18 and 24" below.                                                                                                                |
| RTC not-ready                                              | Unknown: no refusal, congestion or not-ready count was seen, but the reschedule reason is not emitted.                                                          |
| Layout change, relay leave, expiry                         | None seen on the origin during any hold, including the re-plan run.                                                                                             |
| Recipe budget                                              | The greens' senders use 15.8 to 22.1 s of the 30 s. The margin is thin, but the budget is not a mechanism.                                                      |

**Unknown:**

- why the origin's control admissions cost seconds on these runners (IndexedDB contention is plausible but not shown);
- why send 2's original row is rescheduled after the release (a 10 s work-lease expiry after a wait of 22 to 24 s fits
  two runs; the re-plan run, reserved 8.6 s earlier, does not fit);
- why some runs go red and others do not.

No local reproduction was attempted.

## Queue items 18 and 24: a link is not shown

**Excluded for control admissions.** Gap NACK, repair and ACK admissions never take the sender fence
(`packages/shared/alm/outbound/control/al-outbound-control-admission.ts:207-224`, `:420-455`).

**Excluded, by count, for dispatch and repair commits.**

- `commit-phases.commitAttemptCount` (`packages/shared/alm/outbound/al-outbound-commit-phases.ts:53-79`) counts the
  commit attempts of dispatch (`send`) and `repair` commits.
- In all eight artifacts, over the whole family run, there were 1 to 3 second attempts in all and none beyond a second.
  Reds and greens are alike:

  | Artifact    | Second attempts      |
  | ----------- | -------------------- |
  | 50067473113 | 1 `send`             |
  | 49848986235 | 2 `send`             |
  | 50102071823 | 2 `send`, 1 `repair` |
  | 49168360485 | 3 `send`             |
  | 49645679292 | 2 `send`             |
  | 49780632544 | 3 `send`             |
  | 50113674472 | 1 `send`, 1 `repair` |
  | 49824496450 | 3 `send`             |

- Fence losses on these commits, whether on the sender fence or on `msg-version`, are therefore near zero.

**Open for the commits that are not counted.**

- The post-release re-send runs fenced commits:
  - the repair-hint follow-up always fences the sender
    (`al-outbound-repair-retransmission.ts:300-302`, through `toALOutboundReadCommitFences`;
    `message-end/to-al-outbound-message-end-bundle.ts:65-73`);
  - the repair or the original re-dispatch of an ordered-track message fences the sender through D780
    (`compute-al-outbound-dispatch.ts:191`, `admission/al-outbound-admission-reads.ts:152`). These cells send ordered
    tracks.
- A `RetryableConflictError` from a fenced commit inside a claim becomes `retry` (`alm/work/al-work-loop.ts:961-964`).
  It is counted as rescheduled and gives no reason, so in these artifacts it looks the same as the unexplained
  reschedule of send 2's row.
- `commitAttemptCount` does not cover the follow-up hint, ACK-window, first-hop, message-end or retry-schedule commits.

**The verdict.** A link between the fence and the red cells is not shown. It is excluded for control admissions, and by
`commitAttemptCount` for dispatch and repair commits. It stays open for the commits that are not counted.

## Queue item 24: facts from the code

Paths are under `packages/shared/alm/outbound/`.

- **The sender fence** is the row `<ns>:version:<senderId>` (`admission/al-outbound-admission-keys.ts:12-14`).
  - It is checked only for bundles that set `fencesSender` (`admission/al-outbound-admission-store.ts:1147-1154`).
  - It is bumped at `:1105-1111`.
- **The per-message fence** `msg-version` (`keys.ts:30-40`) is checked for every bundle (`store.ts:1169-1173`).
- **D780's derivation** exists only for dispatches (`admission/al-outbound-admission-reads.ts:149-153`, used at
  `compute-al-outbound-dispatch.ts:191`).

| Commit                          | Where                                                                                           | Trigger                                      | Reads a sender-shared row?                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Message end                     | `message-end/write-al-outbound-message-end.ts:20-72`, `al-outbound-lane-message-end.ts:112-157` | local cancel or hand-over                    | No                                                                                                              |
| ACK window                      | `al-outbound-repair-admission.ts:267-306`, `:352-421`                                           | `ack-timeout` timer                          | Yes when the message has a supersedence key (`message-end/is-al-outbound-receipt-row-kept.ts:13`); otherwise no |
| First-hop wait                  | `first-hop/al-outbound-first-hop-wait.ts:139-200`                                               | `first-hop-timeout` timer                    | Yes when the message has a supersedence key; otherwise no                                                       |
| Repair hint follow-up           | `al-outbound-repair-retransmission.ts:289-316`                                                  | `repair-hint` work from a gap NACK or repair | No                                                                                                              |
| Not-yet-in-sync retry schedule  | `control/al-outbound-control-admission.ts:239-305`                                              | incoming `not-yet-in-sync` NACK              | No; the sender fence is its only fence                                                                          |
| Ordering report (server)        | `server-control/compute-al-outbound-ordering-report-admission.ts:63`, `:83`                     | incoming trusted ordering report             | Yes, it reads track rows; it fences the sender when the floor does not move                                     |
| Stray `nack-retry` after an end | `al-outbound-repair-retransmission.ts:208-219`                                                  | the scheduled retry                          | Its dispatch already follows D780 and writes nothing for an ended message                                       |

**Corrections to the backlog statement:**

- The ACK window and the first-hop wait are justified under D780 when the message has a supersedence key.
- Two commits run directly on an incoming control path: the `not-yet-in-sync` retry schedule, and the server's
  ordering-report admission. The ordering-report admission is justified.
- The repair-hint follow-up runs on the work loop, caused by incoming controls.

### Unproven: a lost not-yet-in-sync retry

This was read in the code; there is no evidence yet, so nothing changes.

How it could happen:

1. The NACK's control admission commits (`al-outbound-repair-admission.ts:139-141`).
2. The retry schedule is called only after a `committed` admission (`:148`).
3. The schedule reads separately (`:231`) and commits at `control/al-outbound-control-admission.ts:281-305`.
4. A conflict on the sender fence throws `RetryableConflictError` (`al-outbound-repair-admission.ts:254-256`).
5. What happens next depends on the path:
   - On the direct path, `runStoreOperation` rethrows (`alm/storage/al-storage-readiness.ts:110-112`), and the
     carrier discards the result (`packages/shared/alm/inbound/README.md:688`).
   - On a replay (`replayControlAdmission`, `al-outbound-repair-admission.ts:121-127`), the throw becomes a claim
     `retry`. The re-admission is then refused as `duplicate` (`control/validate-al-outbound-control-admission.ts:50-51`,
     `:167-177`), so `:148` skips the schedule.

Not established:

- whether anything can bump the sender version in that window, since the admission runs inside `runInTurn`;
- any relevance to the red cells. The schedule applies only to `not-yet-in-sync` NACKs from a peer that is not a relay
  child (`al-outbound-repair-admission.ts:191-194`).

### No doctrine question is drafted

The diagnosis does not show that a fence change is warranted now. A question would follow only if the evidence below
shows fence conflicts on the cells' critical path.

## Evidence that would settle the open points

- **A reason on claim retries.** Emit why the sender's `send-prepared`, `repair-hint` and `ack-timeout` claims settle
  as `retry` or not-ready: a conflict (and on which fence), not-ready, or held.
- **A conflict count for the other commits.** Count conflicts on the commits that do not go through dispatch: the
  repair-hint follow-up, the ACK window, the first-hop wait, the message end and the retry schedule.
- **A duration per control admission.** Emit how long each control admission takes, so the cost per control is
  measured, not inferred.

## Maintainer rulings, 2026-12-18

Asked one at a time, through the coordinator session.

1. Question: "What should the next step be [for the two relayed gap cells]?" Answer: "Add diagnostics (Recommended)".
   The other options were: design a change to the re-send after the release; leave the cells open in the flake ledger.
2. Question: "What should be done with [the possible lost retry schedule]?" Answer: "Failing test first
   (Recommended)". The other option was: record it in the backlog only.

File ownership (an agreement with the #1195 session, not a maintainer ruling): this slice makes both changes on this
branch now. The bar on `packages/shared/alm/outbound/**` is lifted for exactly this work; `packages/shared/alm/inbound/**`
stays barred. The #1195 session's constraints:

- no change to what is committed, retried or scheduled;
- no added await on a dispatch path;
- in `packages/shared/alm/work/al-work-loop.ts` only the emitted reason changes.

## Slice 2 plan

- Work 1, diagnostics, emission only, on the existing outbound diagnostic channel and shapes:
  - a reason on each sender claim's retry or not-ready: a conflict, not-ready, or held;
  - a conflict count for the commits that do not go through dispatch, including the swallowed sender-fence conflicts;
  - a duration for each control admission.
  - Each reading gets a test that asserts it is emitted, and is shown in a focused local lane artifact.
- Work 2, the lost retry schedule, failing test first. Bump the sender version between the NACK commit and the
  schedule commit, replay the identical NACK, and assert the retry is scheduled. Establish whether the window is
  reachable in production. If the test is red and the window is reachable, stop before any fix and report.

## Slice 2 results

### Work 1: the diagnostics, emission only

Pushed at `5ae882d306`. The work spans `56973d3f6f` to `5ae882d306` and adds no new channel or topic.

**The three readings:**

- **Why each claim ran again.** Each `effect-drain.claims[]` entry carries:
  - `retryReason`: one of `none`, `conflict`, `storage-unavailable`, `awaiting-authority`, `not-ready`, `retry` or
    `error`;
  - `thrownMessage`;
  - `commitConflicts`, as `{write, fence, count}`;
  - `readyAtMs`.
- **Lost commits, by write and fence.** `ALOutboundCommitConflictTally` counts each loss once.
  - Writes: `bundle` and `control-admission`. The `retry-schedule` write this slice first had is gone since #1200
    (D1111): the not-yet-in-sync retry now commits in the NACK's own admission, so its losses count as
    `control-admission`.
  - Fences: `sender-version`, `message-version`, `pending-admission`, `observed-work`, `guarded-row`, `canonical-fact`,
    `shared-write` and `backend`.
  - It is recorded at `writeCommit`'s catch, the shared-write pre-check and `writeControlAdmission`.
  - `effect-drain.commitConflicts` carries the lane's running total.
- **What each control admission costs.** `control-admission` now carries `durationMs`, and `turnWaitMs` when the
  admission ran directly.

**Checks:**

- **Tests:** each new reading had a test that was red first. The focused sweep passed 151 of 151, and
  `typecheck:tests` passed.
- **Lane artifact:** a local run of the three-agent family over `rtc` at `725de620b8` passed and shows every field:
  - 1,962 `retryReason` readings, of which 637 are `send-prepared` `not-ready`;
  - 3,532 `commitConflicts` readings;
  - 197 control admissions, with `durationMs` median 2 ms and maximum 36 ms.
- **Writes and style:** `check:direct-writes` reports +0 −0 ~0, and the changed-style check passes.

**Bundle budgets, raised to measured need:**

| Bundle              | Before      | After       | Budget             |
| ------------------- | ----------- | ----------- | ------------------ |
| `browser/rallar.ts` | 359.6 KiB   | 360.47 KiB  | 359.7 to 360.5 KiB |
| Headless agent      | 463.677 KiB | 464.790 KiB | 463.7 to 464.8 KiB |

**The path shared with inbound.** `ALOutboundStoreLane.acceptControlMessage` and `acceptServerControl`
(`lane/al-outbound-store-lane.ts`, about line 347) gain one synchronous clock read before `runInTurn`. There is no new
turn and no new await. `al-work-loop.ts` is unchanged.

**Limits:**

- A dequeue hold that ends at the work lease answers `retained`, not `not-ready`.
- A control admission's `durationMs` excluded the retry schedule. Since #1200 (D1111) the not-yet-in-sync retry
  commits in the NACK's own admission, so `durationMs` includes it.
- A claim's conflict count is the store-wide change over the claim's run, so work running at the same time can land
  in it.
- If the clock read for a claim's run fails, the run record is now dropped instead of thrown.

### Work 2: the lost retry schedule is real

The failing test is in `packages/tests/shared/alm/al-outbound-control-admission.test.ts`, beside the existing replay
case, because its fixtures are local to that file. It is red, and it is not committed. It fails with
`expected [] to include 'nack-retry'`, and the outcomes are `pending-control`, then `committed`, then `duplicate`.

**The window is reachable in production.** `runInTurn` orders only control admissions against a running batch's
claims. Any of these can bump the sender version between the NACK commit and the schedule's commit:

- send admissions and message ends, which never take a turn;
- dequeue attempts beside a batch;
- a turn that runs directly, with no batch or past its bounds;
- two not-yet-in-sync NACKs for two messages of one sender.

The live case is the RTC overlay and the WS server. WS client room sends do not schedule a retry.

**Proposed fix, not made:** in `control/al-outbound-control-admission.ts`, write the retry record and its `nack-retry`
effect in the NACK's own admission transaction, fenced by `msg-version`. That drops the separate commit and its
sender-version check and bump. A smaller alternative is to also run the schedule when a not-yet-in-sync NACK is
answered `duplicate`. It keeps the second commit and the sender fence the schedule does not need. Waiting on agreement
from the #1195 session.

### Lane re-run at the merged head, and bundles

`origin/main` 699da2ef40 (#1184) was merged in at `2cb05088ad`, taking main's values in both budget files.

**The lane.** The three-agent family over `rtc` passed in 10.0 min at 0.19 ms/op.

- Every reading is in the artifact:
  - `readyAtMs`: 7 values, on `send-prepared` claims that answered `not-ready`;
  - `retryReason`: 665 `not-ready`, 1,384 `none`;
  - `commitConflicts`, by write: 467 `control-admission`, 180 `bundle`;
  - fence labels: 351 `backend`, 191 `message-version`, 105 `sender-version`. These counts are of readings of the
    running tallies, not of distinct conflicts.
  - 190 `turnWaitMs` readings.
- `canonical-fact` does not appear: no commit lost on that fence in this run. The label is pinned by unit tests.
- The red test is no longer here; it moved to #1200.

**Bundles at the merged head.** Both fit main's budgets, so neither budget changes:

| Bundle              | Measured    | Budget  |
| ------------------- | ----------- | ------- |
| `browser/rallar.ts` | 360.985 KiB | 361 KiB |
| Headless agent      | 466.854 KiB | 467 KiB |

The lost retry schedule moved to its own draft PR, #1200.
