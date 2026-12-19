# ALM sender slice A: slow sender resend on relayed RTC

Status: slice 1 (diagnosis) delivered; the fix waits for a ruling. No product code changed. Branch `claude/alm-sender-resend` from `main`
`444f18b53c`. The pull request is the delivery record; this file is deleted before the candidate is complete.

## Goal

After a gap opens at a receiver behind a relay, the origin's repaired copy leaves late: on `main`'s last eight re-plan
exposure jobs (rtc, three-agent, 15 s re-plan age) it reached the receiver 1.9 to 55.4 s after the gap opened, and in
two jobs never. The maintainer ruled on 2026-12-19, "Accept skip, fix sender next (Recommended)": the receiver keeps
its 7 to 10.5 s give-up (#1195), and why the sender's resend takes 10 to 20 s is the first item of the sender slice.

Acceptance: a measured account of where the time goes between a gap NACK reaching the origin and the repaired copy
leaving it; a fix chosen from that account (by maintainer ruling where it reverses an accepted design, changes a
public guarantee or adds a stored write), proven test-first at the level that owns the delay.

## Slices

1. **Diagnosis (evidence only).** From hosted artifacts and a test on the real `ALWorkLoop` and outbound runtime:
   where the time goes phase by phase, why one step costs seconds, and whether the serial drain or the turn queue is
   the limiter. Fix options with costs.
2. **Fix**, after the ruling it needs: red test first, then the fix, proven at the owning level.

## Slice 1: what the artifacts show so far

Read from the eight jobs' lane artifacts (`alm-replan-exposure-<sha>`, snapshot
`alm-observation/rtc-full-three-agent-snapshot.json`). Every committed gap NACK on each origin of the two gap cells
(`relayed-gap-renewal`, `relayed-unreceipted-gap-renewal`) is followed by its effect ids: the NACK's
`control-admission`, the `repair-hint` claim the admission wrote (`repair-hint:<m3>:<from>:<track>:2-2:[<recipient>:]<n>`),
and the repair send claim that hint committed (`send:<m2>:immediate:repair-gap:<from>:<track>:2:<n>`).

The chain a repair takes on the origin (code: `al-outbound-store-lane.ts`, `al-outbound-repair-admission.ts`,
`al-work-loop.ts`):

1. the NACK reaches the outbound lane and waits for its turn (`runInTurn`, between two claims of a running batch);
2. its admission commits a `repair-hint` work row and calls `committed()`, which owes a batch after the running one;
3. a later batch claims the hint; the hint's claim commits the repair dispatch (`send-prepared` rows);
4. a batch after that claims the repair send, which leaves.

Steps 2 to 3 and 3 to 4 are each a batch crossing: the rest of the running batch (its claims and the turns it runs
between them), its release flush, and the next batch's reservation and the claims ahead of the row.

Per run (s; p50 / max over the gap NACKs whose chain was found; turn wait and admission only where the diagnostics
carry them, from #1199):

| Run         | ms/op (regime) | turn wait  | admission  | commit→hint | hint      | hint→send   | arrival→send |
| ----------- | -------------- | ---------- | ---------- | ----------- | --------- | ----------- | ------------ |
| 50380170582 | 1.75 normal    | -          | -          | 0.9 / 3.4   | 0.4 / 1.0 | 1.4 / 3.8   | -            |
| 50471659771 | 1.69 normal    | 0.1 / 1.3  | 0.3 / 1.3  | 1.9 / 4.3   | 0.1 / 1.0 | 0.8 / 4.3   | 2.9 / 7.1    |
| 50482731399 | 1.94 normal    | 0.0 / 1.3  | 0.1 / 1.1  | 0.4 / 1.4   | 0.0 / 0.8 | 0.0 / 1.1   | 1.3 / 2.7    |
| 50482773757 | 5.56 normal    | 1.3 / 5.6  | 0.3 / 8.4  | 4.3 / 14.8  | 0.4 / 3.2 | 2.8 / 7.8   | 12.3 / 19.6  |
| 50398952655 | 42.06 slow     | -          | -          | 9.5 / 31.7  | 1.0 / 6.5 | 8.8 / 28.2  | -            |
| 50399949847 | 65.09 slow     | 6.2 / 17.8 | 1.2 / 11.7 | 10.4 / 20.5 | 0.5 / 5.3 | 10.5 / 23.0 | 28.7 / 34.7  |
| 50461797950 | 63 slow        | 1.4 / 9.9  | 0.9 / 13.6 | 7.1 / 16.4  | 1.0 / 4.6 | 7.0 / 21.6  | 23.5 / 31.1  |
| 50463885070 | 56.41 slow     | 3.7 / 20.1 | 0.9 / 9.6  | 14.0 / 24.2 | 0.7 / 6.6 | 8.2 / 23.5  | 30.8 / 35.8  |

Over the 122 chains with every phase found (the six runs from #1199 on), the two batch crossings carry 70 % of
arrival→send (commit→hint 37 %, hint→send 33 %), the turn wait 15 %, the parked replays 2 %, the admission 8 % and the
hint claim 5 %. The repair send ran in the hint's own batch in 10 of 122.

What the origin's durable lane did during those crossings (each ms counted once): on the six runs with turn
diagnostics it was idle 1 to 10 % of the time; it ran other controls' admission turns 21 to 54 % and repair-hint
claims 17 to 44 %. On the two older runs, whose admissions carry no turn timing, 43 to 56 % is unattributed.

### Why one step costs seconds

The timed store steps on the origins (gap −5 s to +35 s) are bimodal. On the slow runs a repair dispatch's reads cost
1 to 3 ms per operation at the median and 54 to 189 ms at p90; its commit 13 to 15 ms at the median and 0.6 to 1.6 s at
p90; a batch's reservation 0.6 to 1.0 s at the median and up to 3.1 s. The same steps on the normal runs: reads 0 to
1 ms per operation, commits 4 to 7 ms (p90 0.3 to 0.4 s). Same work, two costs: **inferred**, the store answers fast
when free and slowly when the request waits behind another transaction. Repair commits that ran while a control
admission ran on the same page took 0.6 to 1.6 s at the median on three of the four runs with four or more of them,
against 6 to 15 ms alone (**inferred**, small samples). The inbound lane's drains on the same pages stay short (p50
8 to 10 ms). The flake ledger records an unmerged measurement build (2026-11-29, before #1025) that timed every
IndexedDB transaction: 30 to 108 ms a request on a slow runner and up to 3 to 4 s before a transaction's first answer
on the database the inbound and outbound lanes share. **Not measured** now: the phases inside one control admission
(authority read, repair plan, admission reads, commit attempts); the diagnostics do not carry them.

### The real runtime on a manual clock

A scratch test (not committed; `experiments/zz-scratch-repair-batch-crossings.test.ts` in the session scratchpad) runs
the real outbound runtime, durable lane and `ALWorkLoop` with a faked `Date`. A gate send holds one batch while K
unrelated sends commit; each send costs D = 1,000 ms on the clock; a gap NACK arrives during the first of the K. 7 of 7
passed, and a rerun printed the same.

| Case                                           | →commit | →hint claim | →repair send  | batches between |
| ---------------------------------------------- | ------- | ----------- | ------------- | --------------- |
| K = 4                                          | 1,000   | 4,000       | 4,000         | 2               |
| K = 8                                          | 1,000   | 8,000       | 8,000         | 2               |
| K = 4, each send commits another (a stream)    | 1,000   | 5,000       | 8,000         | 2               |
| K = 4 or 8, hint row expedited                 | 1,000   | 1,000       | 4,000 / 8,000 | 1               |
| K = 4 or 8, hint row and repair send expedited | 1,000   | 1,000       | 1,000         | 0               |

The code path: the NACK is admitted at the batch's next claim boundary (`al-work-loop.ts` `shiftClaim` →
`turns.runWaiting`); its admission writes the `repair-hint` row (`compute-al-outbound-control-admission.ts:380`) and
`committed()` only sets `commitPending` while the batch runs. The owed batch claims the hint; the hint's claim commits the
repair through the dispatch admission directly (`al-outbound-repair-retransmission.ts`), which calls no `committed()`,
so the repair send waits for the engine's next round after that batch. With a stream of other work, the hint and the
repair send each wait behind the other claims of their batch (claims run in key order).

### Answers

1. **Where the time goes** (shown, 122 chains on six runs): the two batch crossings 70 %, the turn wait 15 %, the
   admission 8 %, the hint claim 5 %, parked replays 2 %. On the two runs before #1199 only the crossings are timed,
   and they are as long.
2. **Why a step costs seconds:** inferred, queueing in the page's IndexedDB behind other transactions; not measured
   inside an admission.
3. **The limiter:** the serial drain, in all six measured runs (shown: crossings 70 % against the turn wait's 15 %);
   inferred in the two older runs. The turn queue adds to it twice: its own wait, and the admission turns that run
   inside the batch between its claims (21 to 54 % of the crossing time).

## Fix options (none chosen)

1. **Expedite a repair's own rows (recommended).** When a gap NACK's admission commits its `repair-hint` row, and when
   the hint's claim commits the repair dispatch, the lane names those rows to `ALWorkLoop.expedite()`, so the running
   batch runs them before its next claim. On the manual clock this takes arrival → repair send from K × D to D. Changes
   `al-outbound-store-lane.ts` and the result the admission and the retransmission return; not `al-work-loop.ts`, the
   turn queue's bounds or the carry-over (D947), and no stored row. Cost: `expedite()` was built for parked controls
   (D733, ruling 21) and was declined for the inbound hand-on because it grows a batch past its page; a repair's rows
   then run ahead of the batch's other sends, and each expedite reads and claims its row (two store steps). Every
   renewal mints its own hint and repair, so each one would jump the queue too. Expected hosted effect (inferred from
   the phase medians): the 70 % goes; the turn wait, admission, hint and send stay, about 3 to 9 s at the median on a
   slow page.
2. **Coalesce renewals.** A renewal for a range whose repair has not yet been sent writes no new hint. Cuts the lane's
   load (renewals are most of the controls in these windows). Cost: changes what an incoming control writes and the
   per-request hint identity (S4ii-R3); effect not measured.
3. **Bound a turn's whole wait** (reverses D947's as-built design). Addresses the 15 % only.
4. **Measure first:** time an admission's phases in the diagnostics. Changes the diagnostic contract; fixes nothing.

## Boundaries

Another session owns `packages/shared/alm/inbound/session-conversation/**`, `packages/shared-web/browser/messages/**`
and the lane cells `relayed-unreceipted-gap-renewal` and `volatile-default`. A change to
`packages/shared/alm/work/al-work-loop.ts` is put to the coordinating session first (#1195 depends on it).
