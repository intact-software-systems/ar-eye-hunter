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
targeted repair plan already states for its copy (`toRtcServedRecipientPeerIds`). A layout that cannot place every
recipient keeps the hop admitted, as that helper does. This amends D519/PL22's exemption for granted publications too.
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
