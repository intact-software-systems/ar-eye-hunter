# A resend that goes as a new message to the missing alone (M and M2)

Ordered on 2027-01-01 by the session that owns the plan, after the maintainer said "Build the trial". Measurement only: nothing here ships, and [the joint test without the server's help](alm-edge-reliable-rtc-joint-trial.md#the-next-test-t-o-and-eb-without-the-servers-help) judges it. This page says what was built and what the bench is to prove before the patch is handed over.

**The question:** does today's way with EB's kind of resend do as well as EB? Then a change to the edge design may not be needed. Expected, to be tested: M closes most of the gap to EB for players who have just joined, and little of it on a poor network.

## What M is

M is O (today with bundled confirmations) with one change, off as shipped (`NARROW_RESEND`, `packages/shared/alm/outbound/narrow-resend/narrow-resend-setting.ts`).

- **The sender.** When a receipt's wait runs out, the sender no longer sends the same message again. It sends a new one with a new id, the same payload and the same deadline, signed anew, to the recipients that have not confirmed. The new message names the first one in its id (`resendsMsgId`).
- **The relays.** The id is new to them, so one that has finished the first message passes this one on. It goes one way to each recipient, by the rule of D1370, however many are missing.
- **The recipient.** It knows both by the id of the first. Whichever comes first is handed to the app, under the first id. Each later one is confirmed and passed on like any message and not handed over. The server's copy has the first id and is treated alike.
- **The receipt.** A confirmation of the new message counts for the first one's receipt. There is no second receipt, so the end, the hand-over to the server and its time stay today's.
- **When.** M resends at today's times, after 2, 4 and 6 s. M2 waits as EB does: the round trip as measured, at least 0.5 s, twice as long after each copy, 8 s at most.

**What stays with today's resend:** ordered messages, a topic with a publication grant, a live value that a newer one replaces, and the receipts `hop`, `subtree` and `leader`. A list the sender chose is resent narrowly like the whole room.

**Not added, as ordered:** EB's new try 250 ms after a refused copy. A resend that is refused waits for the next one. Each resend states its outcome (`narrow-resend` among the outbound diagnostics).

## Written before the runs of the bench

Good network, one message a second in the whole room, 200 bytes, 90 s of sending and 32 s after it. T, O, EB, M and M2 on the same rounds. EB's setting is that of the joint trial.

| Room                                                     | Rounds       | For                                                       |
| -------------------------------------------------------- | ------------ | --------------------------------------------------------- |
| 100 pages, one sender, a join or leave every 3 s         | 41000        | No flood, no loop                                         |
| 30 pages, all send, a join or leave every 3 s            | 41100, 41101 | Newcomers, and nothing lost, doubled or wrongly confirmed |
| 7 pages, all send, mobile-like and poor, one every 6.5 s | 41200, 41210 | The same with lost and late frames                        |

- **No flood:** M sends at most O's data and confirmation frames a message, and 10 % more. No frame of a resend reaches a page twice from the same neighbour, and no page passes one on more than once to the same neighbour.
- **Truth:** no pair missed that stayed 9 s (31 s on the bad networks), none doubled, no message `acknowledged` that somebody in the room lacks.
- **Newcomers:** told, not judged. One round a cell is no comparison of ways; that is the joint test's.
