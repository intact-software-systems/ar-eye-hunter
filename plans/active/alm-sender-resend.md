# ALM sender slice A: slow sender resend on relayed RTC

Status: slices 1 (diagnosis) and 2 (measure, two hosted rounds) delivered; ruled 2026-12-20 "Repairs to the front
(Recommended)" (D1125). Slice 3 (the fix) in progress. Branch `claude/alm-sender-resend` from `main`
`444f18b53c`, `main` merged in at `c95087eef4` (#1213's `readClaimedRow` kept beside `repairHint`). The pull request is
the delivery record; this file is deleted before the candidate is complete.

## Goal

After a gap opens at a receiver behind a relay, the origin's repaired copy leaves late: on `main`'s last eight re-plan
exposure jobs (rtc, three-agent, 15 s re-plan age) the first repair send claim at the origin came 1.9 to 55.4 s after
the gap opened. **Correction:** this pull request first said the resend "never arrived" in two jobs. In those two the
cell failed `gap-request-2-for-receiver`: the origin did not admit the receiver's second request within the cell's hold
budget. That is a turn wait and admission failure, not a resend that never left. The cell holds each origin's second
send at its RTC transport and drops it and every repair until request 3 (2 in the unreceipted cell) is admitted
(`relay-path/relayed-gap-renewal.ts`), so the renewal load is the cell's own, and repairs before the release cannot reach
a receiver. The maintainer ruled on 2026-12-19, "Accept skip, fix sender next (Recommended)": the receiver keeps
its 7 to 10.5 s give-up (#1195), and why the sender's resend takes 10 to 20 s is the first item of the sender slice.

Acceptance: a measured account of where the time goes between a gap NACK reaching the origin and the repaired copy
leaving it; a fix chosen from that account (by maintainer ruling where it reverses an accepted design, changes a
public guarantee or adds a stored write), proven test-first at the level that owns the delay.

## Slices

1. **Diagnosis (evidence only).** From hosted artifacts and a test on the real `ALWorkLoop` and outbound runtime:
   where the time goes phase by phase, why one step costs seconds, and whether the serial drain or the turn queue is
   the limiter. Fix options with costs.
2. **Measure** (ruled "Measure more before choosing"): diagnostics only, two hosted rounds.
3. **Fix**, after the maintainer re-rules on the measured options: red test first, then the fix, at the owning level.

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

**Correction (independent review).** A receiver sends two controls per request, a gap NACK and an
`al.control.repair.v3`, and both build the same hint id: the first to commit writes the hint, the second is absorbed
(`control/to-al-outbound-control-repair-hint.ts`). The first count started every chain at the NACK; in 147 of 152 the
repair control had committed first (p50 0.9 s earlier). Two matching bugs also paired some NACKs with the other
receiver's repair. Recomputed from the first control to arrive, with both bugs fixed: 115 complete chains (six runs
from #1199 on); arrival → first repair send claim p50 17.3 s, p90 33.7 s, max 38.1 s; the two batch crossings carry
**about 75 %** (first crossing 40 %, hint → send 36 %), not the 70 % first reported. The repair send never ran in its
hint's own batch (0 of 115; the first count's "10 of 122" were mismatches), as the code implies: the hint's claim calls
only `claimCommitted()`. "Repair send" here is the first claim of the send row; 19 of the matched first claims settled
`not-ready` (mostly on the normal runs), and 29 hints committed a dispatch whose send claim was not found in the
window. The per-run table above predates the correction.

What the origin's durable lane did during those crossings (each ms counted once within a chain; overlapping chains
count twice; the occupancy script shares the matching bugs, so these are approximate): on the six runs with turn
diagnostics 1 to 10 % is unattributed (readiness probes, finalize sweeps, engine rounds); it ran other controls' admission turns 21 to 54 % and repair-hint
claims 17 to 44 %. On the two older runs, whose admissions carry no turn timing, 43 to 56 % is unattributed.

### Why one step costs seconds

The timed store steps on the origins (gap −5 s to +35 s) have a heavy tail. On the slow runs a repair dispatch's reads cost
1 to 3 ms per operation at the median and 54 to 189 ms at p90; its commit 13 to 15 ms at the median and 0.6 to 1.6 s at
p90; a batch's reservation 0.6 to 1.0 s at the median and up to 3.1 s. The same steps on the normal runs: reads 0 to
1 ms per operation, commits 4 to 7 ms (p90 0.3 to 0.4 s). Same work, two costs: **inferred**, the store answers fast
when free and slowly when the request waits behind another transaction. Repair commits that ran while a control
admission ran on the same page took 0.6 to 1.6 s at the median on the three runs with four or more of them (n = 4, 4, 5),
against 6 to 15 ms alone (**inferred**, tiny samples). The inbound lane's drains on the same pages stay short (p50
7 to 10 ms). The flake ledger records an unmerged measurement build (2026-11-29, before #1025) that timed every
IndexedDB transaction: 30 to 108 ms a request on a slow runner and up to 3 to 4 s before a transaction's first answer
on the database the inbound and outbound lanes share. **Not measured** now: the phases inside one control admission
(authority read, repair plan, admission reads, commit attempts); the diagnostics do not carry them.

### The real runtime on a manual clock

`packages/tests/shared/alm/outbound/al-outbound-repair-batch-crossings.test.ts` (committed as a characterization of
today's behaviour, today's cases only) runs the real outbound runtime, durable lane and `ALWorkLoop` with a faked
`Date`. A gate send holds one batch while K
unrelated sends commit; each send costs D = 1,000 ms on the clock; a gap NACK arrives during the first of the K. 7 of 7
passed, and a rerun printed the same. The two expedite rows come from the uncommitted scratch version, which spied
production prototypes; they are shown only as a counterfactual. Limits: the memory store's steps cost nothing, one NACK
and no repair control or renewal, and with K = 4 and no stream the hint and its send fall at the same instant, so the
second crossing costs nothing there. The test shows the structure, not the hosted size.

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

1. **Where the time goes** (shown, 115 corrected chains on six runs): the two batch crossings about 75 %; the rest is
   the turn wait, the first control's admission and the hint claim. On the two runs before #1199 only the crossings
   are timed, and they are as long.
2. **Why a step costs seconds:** inferred, queueing in the page's IndexedDB behind other transactions; not measured
   inside an admission.
3. **The limiter** (restated after review): one serial lane saturated by control admissions (two per request) and their
   hints. Crossings against turn wait does not separate the drain from the turn queue: a batch stays open because
   `runWaiting` runs every waiting turn between its claims (D947), and admission turns are 21 to 54 % of the crossing
   time. Each origin admits up to four requests per receiver, two controls each, at about 1 s each at the median and
   4 to 15 s at p90 on slow pages: more serial work than the window holds.

## Ruling 2026-12-19 (D1125)

Question, as put to the maintainer: "Sender resend (#1211): a repair waits through two extra work batches after the
sender admits the request, which is 70% of the 10 to 30 s delay on a slow page. How should the sender fix that?"
Options: "Move a repair's own rows to the front (Recommended)", "Front of the line, and skip repeat requests", "Only
skip repeat requests", "Measure more before choosing". Answer: **"Measure more before choosing"**. (The question's 70 %
is the uncorrected figure; it is about 75 %.)

## Ruling 2026-12-20 (D1125)

Question, as put to the maintainer: "#1211: a repair resend waits through two extra work batches on the sending page
(76-86% of the delay on every run). Which fix should the builder implement?" Options: "Repairs to the front
(Recommended)", described as "Move a repair's own rows to the front and make the duplicate second control cheap.
Removes the two waits; ordinary sends wait behind a repair's two rows (15 ms median, 0.6 s p90 each). No stored rows
change."; "Profile the main thread first"; "Only skip repeat requests"; "Bound a turn's whole wait". Answer: **"Repairs
to the front (Recommended)"**.

## Slice 3: the fix (options 1 and 5 below)

- Red test first, on the real runtime: a repair's hint row and its send row are claimed ahead of queued ordinary work
  in the running batch; a request's duplicate second control (its hint row already exists) is cheap.
- Then the fix: the lane names the hint's key after a control admission commits it, and the repair's send keys after
  the hint's dispatch commits them, to `ALWorkLoop.expedite(keys, 1)`; the admission and retransmission results carry
  the keys. Covers `al.control.repair.v3` as well as the gap NACK. Bounds: no change to `al-work-loop.ts`, D947 or any
  stored row; widening `expedite()` amends D733 (said there). Ordinary sends are shown not starved: a bounded number of
  expedited rows a turn, or why starvation cannot occur.
- Target: #1195's receiver gives up 7 to 10.5 s after a gap; about 4 s go through the relay, so the sender's part must
  leave the whole under 7 s.
- Then one hosted round with the diagnostics in place; then trim the transaction recorder, the timer-lag history, every
  transaction-window field and `recordIndexedDbTransactions` (the phase split and the hint fields stay); budgets to
  the measured need merged with `main`; one hosted round after the trim.
- Backlog line, not built here: profile what occupies the page's main thread (80 to 86 % of every step's time).

## Slice 2: measure (diagnostics only, no behaviour change)

- Done: the characterization test above; `control-admission` split by phase (`authorityReadDurationMs`,
  `decisionReadDurationMs`, `recipientProofDurationMs`, `commitDurationMs`, `retainDurationMs`, `otherDurationMs`, which
  sum to `durationMs`, plus `readOperationCount` and `commitAttemptCount`, on peer controls); a repair dispatch's
  `commit-phases` names the hint whose run made it (`repairHintEffectId`) and that run's own read and plan time.
- Done: an injected IndexedDB transaction recorder at the shared open point (`open-indexed-db.ts`), created only when
  the page asks (`recordIndexedDbTransactions`, set by the black-box runner from `almDiagnostics`), labelling each
  transaction's owner (inbound, outbound, cleanup) and timing its wait (created → first answer) and run; a timer-lag
  history (`packages/shared/runtime-health/timer-lag-history.ts`) for the main thread's delay; both stated as
  `transactionWindow` on peer control admissions and repair dispatches, and as `claimTransactionWindow` /
  `releaseTransactionWindow` on durable `effect-drain`. Not timed: the session-end purge.

### Round 1 (e7b69f85af: phases, windows without owner or main-thread delay)

Runs 50548738217 (8.8 ms/op; `relayed-gap-renewal` failed), 50548748057 (45 ms/op), 50548757481 (24.7 ms/op), and
50548823312 (19.4 ms/op, merged with #1195's f5e28ef39d). **Shown:** the compute phase ("other") is 0 % of every
admission; decision reads 38-45 %, commits 27-33 %, authority reads 17-25 %. On the 45 ms/op page an admission took
p50 0.54 s, p90 4.3 s, and its turn wait p50 1.5 s, p90 13.4 s. Corrected chains, arrival → first repair send claim p50:
8.2 s, 17.0 s, 32.8 s; the two crossings 76 to 80 %. #1195-merged: 6.4 s (one run; inferred lower load).

### Round 2 (b1f2433d2c: owners and main-thread delay)

Runs 50557930864 (2.7 ms/op), 50557939480 (4.1), 50557948541 (3.8), all passed, and 50557957626 (9.6 ms/op, merged with
#1195's 0217fc73fd; `relayed-gap-renewal` failed). All four runners were fast, so no slow page carries the round 2
fields.

- **Shown: the main thread, not IndexedDB, holds a slow step.** The timer-lag history was late for 80 to 86 % of the
  summed time of every step class (admissions, hint dispatches, batch reservations, release flushes) on every run.
  Transactions' mean wait for their first answer is 3 to 380 ms by scope, and that wait includes the same thread delay.
- **Shown: whose transactions.** Per admission the database creates about 8 to 10 readonly `['alm-work']` transactions
  of the inbound pair (its readiness walks) and 5 to 8 readonly `['alm-work','entries']` of the outbound pair; the
  inbound pair's `['alm-work','entries']` reads (where #1195's 3 s listing would fall) are 0.1 to 0.7 a step; cleanup
  sweeps are negligible. No readwrite queue stands out.
- **Not measured:** what occupies the main thread (lane code, RTC, the harness's diagnostics relay, or the page), and
  the main-thread share on a slow page.
- Corrected chains, arrival → first repair send claim p50 5.1 to 9.5 s (11.3 s p90 on the merged run); the crossings 80
  to 86 %. Claims held 5 s or more: 0 of 759.
- The two failing `relayed-gap-renewal` runs (one on this branch, one merged with #1195) were not investigated here;
  the cell fails on `main` too.

## Fix options (chosen 2026-12-20: 1 and 5)

1. **Expedite a repair's own rows.** When a gap NACK's admission commits its `repair-hint` row, and when
   the hint's claim commits the repair dispatch, the lane names those rows to `ALWorkLoop.expedite()`, so the running
   batch runs them before its next claim. On the manual clock this takes arrival → repair send from K × D to D. Changes
   `al-outbound-store-lane.ts` and the result the admission and the retransmission return; not `al-work-loop.ts`, the
   turn queue's bounds or the carry-over (D947), and no stored row. Cost: `expedite()` was built for parked controls
   (D733, ruling 21) and was declined for the inbound hand-on because it grows a batch past its page; a repair's rows
   then run ahead of the batch's other sends; each expedite is a read and a claim, so about four store steps a repair
   (roughly 1 to 2 s on a slow page, ahead of everything else); it must cover repair controls too, and needs the hint and
   send keys the admission and dispatch results do not carry today. Every
   renewal mints its own hint and repair, so each one would jump the queue too. Expected hosted effect (inferred from
   the phase medians): the 70 % goes; the turn wait, admission, hint and send stay, about 3 to 9 s at the median on a
   slow page.
2. **Coalesce renewals.** A renewal for a range whose repair has not yet been sent writes no new hint. Cuts the lane's
   load (renewals are most of the controls in these windows). Cost: changes what an incoming control writes and the
   per-request hint identity (S4ii-R3); effect not measured.
3. **Bound a turn's whole wait** (reverses D947's as-built design). Addresses the 15 % only.
4. **Measure first** (ruled, slice 2).
5. **Make the absorbed second control cheap** (from review): each request costs two full admission turns; short-circuit
   the second when its hint exists. Not yet costed.
6. **Successor for the second crossing** (from review): the hint names its repair send as a successor so the send runs in
   the same batch, within the page bound. Not yet costed.

## Boundaries

Another session owns `packages/shared/alm/inbound/session-conversation/**`, `packages/shared-web/browser/messages/**`
and the lane cells `relayed-unreceipted-gap-renewal` and `volatile-default`. A change to
`packages/shared/alm/work/al-work-loop.ts` is put to the coordinating session first (#1195 depends on it).
