# ALM sender control path: diagnosis of the relayed gap cells (item 6) and the sender's fence (item 5)

Status: diagnosis delivered; no product code changed. Queue items: `plans/active/alm-v1-production-readiness.md`
section 7, items 18 (the open part of G2) and 24. Read on main `b3d37b0426` on 2026-12-18.

## Item 6: what fails

Hosted job logs, three-agent family over `rtc` (job conclusions, not run conclusions):

- Main observation job, 40 `main` pushes from 2026-12-10 to 2026-12-16: red on 5 (48577100805, 48621620890,
  48678271736, 48693366454, 48706116699), all at 59.5 to 81.75 ms/op. Every pass was at 54.88 ms/op or less. No main
  runner above 50 ms/op has come since 2026-12-11, so the 13 greens since then say nothing about the cause.
- Re-plan exposure job (15 s re-plan age): red on 13 of 40; two are the layout change the job exists to show, the rest
  are the same cells or `granted-rtc-ordered-relay`.
- Pull-request runs of branches that change no ALM code (merge commits): red at 39.63, 58.69, 61.56 and 64.94 ms/op;
  green at 69.46 ms/op (50113674472). Runner speed correlates with red but does not decide it.
- Two failure points: (a) the hold-phase `gap-request-N-for-<receiver>` wait; (b) since about 2026-12-10 more often,
  the post-release read of the held send's handle (`observe-transport-accepted-2` / `observe-acknowledged-2`, 30 s).

## Item 6: where the time goes

Measured from seven lane artifacts (six red, two green slow; scripts in the session scratchpad, not committed). Times
from the failing origin's `send-3`:

| Run (ms/op)                   | Mode | NACK relay-to-commit, median / max | Lane time per admitted control | Release to handle                 |
| ----------------------------- | ---- | ---------------------------------- | ------------------------------ | --------------------------------- |
| 50067473113 (58.7)            | b    | 16.2 / 23.2 s                      | 3.6 s                          | over 30.3 s, send 2 never re-sent |
| 49848986235 (39.6)            | b    | 21.0 / 24.6 s                      | 3.5 s                          | over 30.3 s, never re-sent        |
| 50102071823 (61.6)            | b    | 5.2 / 15.2 s                       | 1.6 s                          | ACK 18 ms past the deadline       |
| 49168360485 replan (43.4)     | b    | 6.4 / 25.9 s                       | 1.4 s                          | over 30.2 s, never re-sent        |
| 49645679292 (64.9)            | a    | 11.7 / 13.7 s                      | 1.3 s                          | send 3 itself left 10.9 s late    |
| 50113674472 green (69.5)      | pass | 17.1 / 26.5 s                      | 0.7 to 1.2 s                   | 15.8 to 19.8 s                    |
| 49824496450 green main (49.8) | pass | 10.8 / 23.5 s                      | 0.7 to 2.0 s                   | 21.7 to 22.1 s                    |

- Receivers renew on schedule and the relay forwards in 4 to 12 ms. The time is on the origin.
- The origin's one durable outbound lane is busy 93 to 109 % of the hold and release windows, red and green alike.
  Its longest batches run 23 to 30 s, of which claims are 0.75 to 6.8 s; the rest is the control admissions that
  #1025 hands to the running batch as turns, run one after another. Lane time per control is inferred (batch time minus
  claims and release); control admission emits no duration.
- After the release, send 2 is not re-sent at once. Its original send row's claim settles rescheduled (reason not
  emitted), and the re-send goes through the repair path (`repair-hint` claim, repair commit, repair copy). The first
  repair commit came 22.2 to 24.4 s after the release in the three never-re-sent reds.
- No RTC not-ready, congestion refusal, expiry or layout change on the origin in any hold.

Candidates:

| Candidate                                                        | Verdict                                                                                                               |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Controls lose their version fence or park                        | Out. `pending-control` was 0 at the failing origin in three reds, 1 in two; the green-slow sender parked 6 and passed |
| Controls queue serially behind each other and the batch's claims | In: the largest share of the time                                                                                     |
| Long durable batches                                             | In, but their length is mostly those serial admissions                                                                |
| Post-release re-send through the repair path                     | In: about 22 s of a 30 s budget in mode (b)                                                                           |
| RTC not-ready                                                    | No evidence; the reschedule reason is not emitted                                                                     |
| Recipe budget                                                    | Greens use 16 to 22 s of 30 s; the margin is thin, but widening it is not a cause                                     |

Unknown: why one control admission costs 1.3 to 3.6 s on these runners (IndexedDB contention is plausible, not shown);
why the original row's post-release claim reschedules (a 10 s work lease after a 22 to 24 s wait fits two runs, the
re-plan run does not fit); no local reproduction was attempted.

## Items 5 and 6 are not linked

Gap NACK, repair and ACK admissions never take the sender fence (`packages/shared/alm/outbound/control/al-outbound-control-admission.ts:207-224`,
`:420-455`), and the measured cost is not in fence or `msg-version` losses. Item 24 stays a separate correctness and
contention item. Caveat: sender-fence conflicts emit no diagnostic on main (`admission/al-outbound-admission-store.ts:1153`
and `control/al-outbound-control-admission.ts:285` are caught and not emitted), so their count in these runs is not
measured, only their absence from the critical path's controls.

## Item 5: facts from the code

The sender fence is the row `<ns>:version:<senderId>` (`admission/al-outbound-admission-keys.ts:12-14`), checked only
for bundles that set `fencesSender` (`admission/al-outbound-admission-store.ts:1147-1154`) and bumped at `:1105-1111`.
The per-message fence `msg-version` (`keys.ts:30-40`) is checked for every bundle (`store.ts:1169-1173`). D780's
derivation exists only for dispatches (`admission/al-outbound-admission-reads.ts:149-153`, used at
`compute-al-outbound-dispatch.ts:191`). Paths under `packages/shared/alm/outbound/`.

| Commit                          | Where                                                                                           | Trigger                                      | Reads a sender-shared row?                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Message end                     | `message-end/write-al-outbound-message-end.ts:20-72`, `al-outbound-lane-message-end.ts:112-157` | local cancel or hand-over                    | No                                                                                                              |
| ACK window                      | `al-outbound-repair-admission.ts:267-306`, `:352-421`                                           | `ack-timeout` timer                          | Yes when the message has a supersedence key (`message-end/is-al-outbound-receipt-row-kept.ts:13`); otherwise no |
| First-hop wait                  | `first-hop/al-outbound-first-hop-wait.ts:139-200`                                               | `first-hop-timeout` timer                    | Yes when the message has a supersedence key; otherwise no                                                       |
| Repair hint follow-up           | `al-outbound-repair-retransmission.ts:289-316`                                                  | `repair-hint` work from a gap NACK or repair | No                                                                                                              |
| Not-yet-in-sync retry schedule  | `control/al-outbound-control-admission.ts:239-305`                                              | incoming `not-yet-in-sync` NACK              | No; the sender fence is its only fence                                                                          |
| Stray `nack-retry` after an end | `al-outbound-repair-retransmission.ts:208-219`                                                  | the scheduled retry                          | Its dispatch already follows D780 and writes nothing for an ended message                                       |

Corrections to the backlog statement: the ACK window and the first-hop wait are justified under D780 for a message
with a supersedence key. Only the retry schedule runs directly on an incoming control path; the repair-hint follow-up is
on the work loop, caused by incoming controls. An unverified finding from reading (no evidence yet, so no change): the
retry schedule's sender-fence conflict throws after the NACK's control commit (`al-outbound-repair-admission.ts:258-260`),
and on a replay a `duplicate` answer would skip the schedule (`:147`), so a retry might be lost.

No doctrine question is drafted: the diagnosis does not show the fence on item 6's path, so it gives no reason to
change the fence now.
