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

Built in `88ef2479b8` (D1112, amending D519): `computeRtcRepairTargetAdmission` applies the frozen-audience rule to
every frozen room send; the room-authority gate and the subscribe-grant rule stay for granted publications; a `hop` or
`subtree` receipt still admits a relay. `isRepairTargetAdmitted` reads it for every message, so both RTC repair paths
(the requester's repair and the missing-recipient retry) keep one check. Proofs: the red test 9 of 9; a deliberate
break turns 6 tests red; `packages/tests/shared/multicast` 1,119 passed, `packages/tests/shared/alm/outbound` 1,479
passed.

The hop case (D1112's hop rule): under a `hop` or `subtree` receipt `computeRtcRepairTargetAdmission` admits a hop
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
