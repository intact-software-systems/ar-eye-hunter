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

`packages/tests/shared/multicast/rtc-repair-frozen-audience.test.ts` on `main`: 4 failed, 5 passed.

| Case                                                                 | `main`             |
| -------------------------------------------------------------------- | ------------------ |
| Direct requester outside seq 2's audience, `receiver` and `none`     | one copy sent: red |
| Relay asking for a recipient outside seq 2's audience, both receipts | one copy sent: red |
| Requester or relay's recipient inside the audience, both receipts    | served: green      |
| `hop` receipt, relay asking for its own subtree (R-S2c-ii-9)         | served: green      |

## The fix

The existing check applies to every frozen room send: a repair never widens the audience its origin froze. The
subscribe-grant part stays for granted publications. One check, where it already lives; WS keeps D530's
`admittedAudience` rule.
