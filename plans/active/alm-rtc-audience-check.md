# ALM: the RTC audience check on a repair

Status: proven red on `main` `c3bc711240`; fix in progress in this branch's pull request.

Named in `plans/active/alm-ordered-delivery.md` on #1195's branch: "On `main` the RTC sender re-sends a message
meant for others to a neighbour that asks." Set aside there as its own pull request; no later slice waits for it.

## The fault

A room neighbour's gap NACK names the message that revealed the gap and the missing sequences below it. The control
admission judges the requester against the named message only. `retransmitFromRepairHint`
(`packages/shared/alm/outbound/al-outbound-repair-retransmission.ts`) then repairs every missing sequence to the
requester. On RTC the repair plan (`planTargetedRepairDispatch` in
`packages/shared/multicast/web-rtc-overlay-multicast-manager.ts`) asks the room authority only whether the requester is
a room member. The one audience check on that path, `isRepairTargetAdmitted` in
`packages/shared/multicast/publication/rtc-signed-publication-carrier.ts`, applies to granted publications only (D530's
pin, `rtc-relay-gap-repair.test.ts`). So an ordinary room send's sequence, frozen to others, is sent to a neighbour that
asks for it, directly or as a relay for a recipient below it, with or without a receipt.

It is an information leak: the copy carries the message's payload to a page outside its frozen audience. The receiver's
own admission does not deliver it to the app, but the bytes are on that page.

## Evidence

`packages/tests/shared/multicast/rtc-repair-frozen-audience.test.ts` with `main`'s product code: 4 failed, 5 passed,
each at its check after the NACK (`:46`, `:77`). In the first red commit the direct cases ran without an accepted
layout, so the origin's no-layout fan-out had already sent seq 2 to `c` before any NACK; the fix commit gives them the
layout, and they still fail on `main`'s product code only at the repair.

| Case                                                                 | `main`             |
| -------------------------------------------------------------------- | ------------------ |
| Direct requester outside seq 2's audience, `receiver` and `none`     | one copy sent: red |
| Relay asking for a recipient outside seq 2's audience, both receipts | one copy sent: red |
| Requester or relay's recipient inside the audience, both receipts    | served: green      |
| `hop` receipt, relay asking for its own subtree (R-S2c-ii-9)         | served: green      |

Found in review after `88ef2479b8`: a `hop` or `subtree` receipt admitted any hop, granted and ordinary alike, so a
direct leaf outside a sequence's audience, or a relay whose subtree holds none of it, was still sent that sequence when
it asked through a later one it was owed. Red in `4fbaa6436a` on `5144f9e9a8`'s product code: 8 failed, 27 passed
across `rtc-repair-frozen-audience.test.ts` and `compute-rtc-repair-target-admission.test.ts`; each manager case at its
check after the NACK (`:123`, `:137`), each unit case `expected undefined to deeply equal { kind:
'outside-frozen-audience' }`.

| Case                                                                      | `5144f9e9a8`       |
| ------------------------------------------------------------------------- | ------------------ |
| `hop` and `subtree`, direct leaf outside seq 2's audience                 | one copy sent: red |
| `hop` and `subtree`, relay whose subtree holds none of seq 2's audience   | one copy sent: red |
| `hop` and `subtree` unit, granted and ordinary, copy serving no recipient | admitted: red      |
| `subtree`, relay whose subtree holds seq 2's audience                     | served: green      |

## The fix

Built in `88ef2479b8` (D1118, amending D519): `computeRtcRepairTargetAdmission` applies the frozen-audience rule to
every frozen room send; the room-authority gate and the subscribe-grant rule stay for granted publications; a `hop` or
`subtree` receipt still admits a relay (superseded by the hop case below: it admits a hop only for a subtree that holds
some of the audience). `isRepairTargetAdmitted` reads it for every message, so both RTC repair paths
(the requester's repair and the missing-recipient retry) keep one check. Proofs: the red test 9 of 9; a deliberate
break turns 6 tests red; `packages/tests/shared/multicast` 1,119 passed, `packages/tests/shared/alm/outbound` 1,479
passed.

The hop case (D1118's hop rule): under a `hop` or `subtree` receipt `computeRtcRepairTargetAdmission` admits a hop
only when it is a frozen recipient or the repair's copy toward it serves one, read from the served recipients the
targeted repair plan already states for its copy (`toRtcServedRecipientPeerIds`). Since F1 no copy serves an unplaced
recipient, so over a layout that cannot place every recipient a hop is admitted only when it is a frozen recipient or
its subtree holds a placed one. This amends D519/PL22's exemption for granted publications too.
The function now reads its sequence once. Proofs: the red tests green (35 of 35); a deliberate break of the hop line
turns 8 red; `packages/tests/shared/multicast` 1,128 passed; `packages/tests/shared/alm/outbound` 1,477 passed with two
IndexedDB first-attempt cases timing out at 5 s under the parallel run, 13 of 13 when that file runs alone.

What a refused requester gets back: nothing. No copy and no refusal control; it holds its gap to its own give-up, as
the granted case (D530). Pinned by `rtc-repair-frozen-audience.test.ts:69` (ordinary, through a relay) and
`rtc-relay-gap-repair.test.ts:154` (granted). WS needs nothing: its server answers a ranged repair per sequence to that
sequence's captured audience (`ws-queue-box-server-ordered-repair.test.ts:277`).

## Review follow-up

- **The hop rule enforces its own contract.** The check admitted a hop under a `hop` or `subtree` receipt whenever the
  copy's served list was non-empty; it now asks that a served peer is a frozen recipient. Red: 2 failed, 21 passed in
  `compute-rtc-repair-target-admission.test.ts` (`expected undefined to deeply equal { kind:
  'outside-frozen-audience' }`). Pinned beside it: a granted message with no frozen audience is refused under
  `receiver` and admitted under a hop receipt, and a copy that states no served recipients is refused; a mutation of
  each guarding line turns its case red.
- **The origin's direct and relay refusals commit the NACK.** The manager cases that asserted only "no copy" now also
  read the control admission `committed`, and an in-audience direct leaf under a hop receipt is served. A gap NACK
  naming a sequence whose audience leaves the requester out is `not-handled` (D1118's named-message bullet); with
  `readRepairAuthority`'s planning bypassed it reads `rejected`.
- **A re-routed receipt retry is held to the check.** Under a hop receipt, the origin's first receipt retry for the
  un-ACKed hop `c` sent seq 2, frozen to `c`, to the relay `r` (visited `["c","a","r"]`) once the replaced layout was
  gone, although `r`'s subtree in the only layout in force is `{r, b}`. Cause, by a probe of
  `planRtcAlternateParentRepair`: the re-plan marks `c` visited, the dispatch planner finds no route toward `c` in the
  one layout and its fallback addresses every remaining neighbour; the plan itself stated `r`'s copy serves `[]`. With
  the replaced layout in force the overlap fallback prunes `r`, so those cases were green. The re-routed copies now go
  only to the hops `isRepairTargetAdmitted` admits, each with its stated served recipients. Red: 2 failed, 2 passed
  (`expected [ { … } ] to deeply equal []`); passing no served recipients instead turns 19 manager cases red.
- The missing-recipient retry passes no served recipients (only a hop receipt reads them).
- **A re-routed retry's receipt expects only the hops it sends to.** Second review: `planRtcAlternateParentRepair`
  narrowed the copies but kept the re-plan's receipt, so a fallback that kept `b`'s copy (serving `d` over the replaced
  layout) and dropped `r`'s (serving none) still expected `[b, r]`. Red, manager level in
  `rtc-repair-frozen-audience.test.ts` (seq 1 frozen to `c` and `d`, `b` complete, `c` left the room, a new layout
  placing `c` and `d` apart from the origin): 2 failed, 36 passed; after the first retry the row read `expectedPeerIds: ["b","r"]` under
  `hop` and `["b","c","r"]` under `subtree` after `c`'s late ACK. `toRtcReceiptCopiesAddressedToAny` now narrows
  `ackTracking.nextHopPeerIds`, `receiptNextHopPeerIds` and, under `hop`/`subtree`, `expectedPeerIds` to the kept
  copies' hops. Restoring the unnarrowed expected peers turns both red; the hop-view narrowing alone changes no
  observed settlement. The missing-recipient retry keeps its re-plan's hop view: a probe (frozen `[b, c]`, `b`
  confirmed through the relay `r`, retry to `c` alone) settles `complete: true, unconfirmedHopPeerIds: ["r"]`, which is
  true of `r`; narrowing would drop it, a reporting choice left as it is.

## Known delivery fault, out of this pull request (F3)

During a layout overlap, the origin's subtree repair copy toward a relay `r` carries `visitedPeerIds ["a","r","c"]`
although no copy reached the frozen recipient `c`, so `r` never forwards to `c` and sends the `[c]`-frozen sequence to
`b` instead: `c` is starved through `r` and the copy leaks to `b`. Red on `main` and on this branch, not caused by
D1118: the case "… the replaced layout in force, and the relay carries it on to the frozen recipient below it alone"
fails at its carry-on check (`rtc-repair-frozen-audience.test.ts:204` in the patch). The red test is kept out of the
pull request as `/private/tmp/claude-501/s/935958199887/scratchpad/alm-rtc-audience-check/0001-Red-during-a-layout-overlap-an-RTC-relay-s-subtree-r.patch`;
the coordinator raises it as its own task.

## Slice 2: a frozen send without a layout (F1)

Ruled by the maintainer, 2026-12-19. Question: "RTC audience check (#1207), a finding from its tests: what should a
sender do with a message for a limited audience when it has no accepted room layout yet? Today, with no layout, the
first send of a message frozen to recipient b goes to every direct neighbour, so neighbour c, who is not in the
audience, receives the bytes too (shown red on main; the code comments document it as intended fan-out). The same
happens on a repair when the layout cannot place every recipient." Options: "Send to in-audience neighbours, hold the
rest (Recommended)", "Hold the whole send", "Keep the fan-out, state the limit". Answer: "Send to in-audience
neighbours, hold the rest (Recommended)".

Built test-first as its own slice, with its own whole-picture review and code review. Evidence first: which existing
hold or retry path carries the held copies, what ends the hold (a layout accepted; the message's deadline, and the
verdict the sender then gets), whether an unrestricted room send keeps its fan-out without a layout, and the repair
whose layout cannot place every recipient. A stored row or a new public verdict stops the slice for a question first.

Evidence, gathered before the second question (scratch, not committed; marks: shown = run, inferred = read from code):
no production caller sends a limited-audience room message over ALM-RTC without a logical receipt (inferred); a late
joiner waits p50 0.86 s, p90 1.25 s, max 2.3 s for a layout that places it over 843 hosted joins (shown,
`/private/tmp/claude-501/s/935958199887/scratchpad/alm-rtc-audience-check/f1-gap/join-to-accepted-gap.mjs`); a
draining session up to 5 s and a room holding re-planning without bound (inferred); option 1 recovers as today in every
joiner case (shown, `.../f1-gap/tests/f1-joiner-experience.test.ts`); the whole-send hold ended unroutable 22 of 22 and
still leaked in the overlap (shown, `.../f1-options/opt2/`); a per-recipient hold is 400–700 lines (inferred); an
unmodified out-of-audience page forwards but never delivers (shown).

Second question, word for word, after the maintainer's first answer ("It is hard to rule on these three options until
I see some evidence. Your recommendation, is it really the best one? And why?"): "RTC audience check (#1207), held
copy, asked again with the evidence above: what should happen to a recipient the layout has no place for yet, when the
message is best-effort and nothing resends it?" Options: "Waiting recipient may miss best-effort (Recommended)" (send
only to in-audience neighbours; the unplaced recipient is served later only where a resend exists (receiver/leader
receipts, ordered gap repair); a message whose whole audience is unplaced is held, or handed to WS on a fallback
connection; a future caller's best-effort message can miss a late joiner for about 1 s, unbounded if the app holds
replanning; 17 tests change; no current caller affected), "Same, plus WS for the whole send", "Hold the whole send",
"New per-recipient hold". Answer: "Waiting recipient may miss best-effort (Recommended)".

Built in 979f7eb026 (red) and 3313e10910 (fix), narrowed to a layout with an adjacency that has no row for a recipient:
copies and repairs go only to in-audience neighbours, and a relay keeps only the children toward a recipient its
adjacency places (none when it places none); the origin's missing-recipient retry copies no hop for a recipient the
layout does not place; a layout without an adjacency keeps its fan-out; a persisted send routed to none is held at the
carrier gap and re-checked at each dequeue, released once a plan routes it toward some recipient (a layout that places
one, or a lane toward a placed one turning ready); on `rtc-with-ws-fallback` it is handed to WS; a volatile one on a plain `rtc` leg ends `unroutable` (`no-route`). The limit is stated in
`docs/rallar-alm-limits.md` ("Open: added by #1207").

## Likely separate faults, out of this pull request

Found while gathering the F1 evidence; the coordinator raises them as tasks.

- **A `receiver` retry does not reach a newly placed child.** After a layout places `d` below `b`, the origin's
  retries of a sequence `d` missed go to `b`, which drops each as a duplicate and does not forward it to `d`; the
  receipt ends `receipt-exhausted` at about 8 s with `d` unconfirmed. Same on `main`'s code. Inferred from the fixture,
  not checked against `b`'s own inbound retry worker. Evidence:
  `/private/tmp/claude-501/s/935958199887/scratchpad/alm-rtc-audience-check/f1-gap/tests/f1-joiner-experience.test.ts`,
  `/private/tmp/claude-501/s/935958199887/scratchpad/alm-rtc-audience-check/f1-gap/report-base.txt`.
- **An ordered late joiner stalls about 8 s.** A joiner on an ordered `none` track NACKs seq 1, which it was never in
  the audience for, alongside seq 2; seq 2 is repaired at once but delivered only at about 9.2–9.8 s. Same on `main`'s
  code. Evidence: the same two files, and
  `/private/tmp/claude-501/s/935958199887/scratchpad/alm-rtc-audience-check/f1-gap/report-proto.txt`.
- **An ordered recipient placed below a relay later loses the missed sequences under `hop` and `receiver`.** Relay
  `b` forwards seq 1 and 2, frozen to `c` and `u`, to `c` alone while the layout leaves `u` unplaced; a layout then puts
  `u` below `b` and seq 3 shows `u` the gap. Under `none` (at-least-once) the repair is answered and `u` delivers seq
  1–3 600 ms after seq 3's send (pinned, `rtc-relay-unplaced-ordered-gap-repair.test.ts`). Under `hop` the relay marks
  `u`'s gap NACK `not-handled`, neither forwards it nor answers it, and `u` delivers seq 3 only after about 7.85 s with
  seq 1–2 lost. Under `receiver` the relay forwards the NACK but drops the origin's repair copies as duplicates (the
  relay-holds-the-copy fault above), and `u` delivers seq 3 after about 9.65 s with seq 1–2 lost. Both happen on the
  pre-F1 code too. Not in this pull request. Evidence:
  `/private/tmp/claude-501/s/935958199887/scratchpad/alm-rtc-audience-check/relay-ordered/`.
