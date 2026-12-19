# ALM sender slice A: slow sender resend on relayed RTC

Status: slice 1 (diagnosis) in progress; no product code changed. Branch `claude/alm-sender-resend` from `main`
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

Shown so far: on slow pages the delay is the origin lane's serial throughput, and each repair crosses two batches of
it. Not yet measured: what inside one admission or one claim costs seconds (the diagnostics carry no per-phase timing
of a control admission; `commit-phases` times the repair dispatch's reads and commit).

## Boundaries

Another session owns `packages/shared/alm/inbound/session-conversation/**`, `packages/shared-web/browser/messages/**`
and the lane cells `relayed-unreceipted-gap-renewal` and `volatile-default`. A change to
`packages/shared/alm/work/al-work-loop.ts` is put to the coordinating session first (#1195 depends on it).
