# A resend that goes as a new message to the missing alone (M and M2)

Ordered on 2027-01-01 by the session that owns the plan, after the maintainer said "Build the trial". Measurement only: nothing here ships, and [the joint test without the server's help](alm-edge-reliable-rtc-joint-trial.md#the-next-test-t-o-and-eb-without-the-servers-help) judges it. This page says what was built and what the bench is to prove before the patch is handed over.

**The question:** does today's way with EB's kind of resend do as well as EB? Then a change to the edge design may not be needed. Expected, to be tested: M closes most of the gap to EB for players who have just joined, and little of it on a poor network.

## What M is

M is O (today with bundled confirmations) with one change, off as shipped (`NARROW_RESEND`, `packages/shared/alm/outbound/narrow-resend/narrow-resend-setting.ts`).

- **The sender.** When a receipt's wait runs out, the sender no longer sends the same message again. It sends a new one with a new id, the same payload and the same deadline, signed anew, to the recipients that have not confirmed. The new message names the first one in its id (`resendsMsgId`).
- **The relays.** The id is new to them, so one that has finished the first message passes this one on. It goes one way to each recipient, by the rule of D1370, however many are missing.
- **The recipient.** It knows both by the id of the first. Whichever comes first is handed to the app, under the first id. Each later one is confirmed and passed on like any message and not handed over. The server's copy has the first id and is treated alike.
- **The receipt.** A confirmation of the new message counts for the first one's receipt. There is no second receipt, so the end, the hand-over to the server and its time stay today's.
- **When.** M resends at today's times, after 2, 4 and 6 s. M2 waits as EB does: the round trip as measured, at least 0.5 s, twice as long after each copy, 8 s at most. Both end when today's receipt ends, after 8 s, so the server takes over no sooner. EB with a server hands over after its last wait, which can be 1.5 s.
- **The end.** A resend that still waits for a full channel ends with its message, as today's copies do.

**What stays with today's resend:** ordered messages, a topic with a publication grant, a live value that a newer one replaces, and the receipts `hop`, `subtree` and `leader`. A list the sender chose is resent narrowly like the whole room.

**Not added, as ordered:** EB's new try 250 ms after a refused copy. The product tries a copy that a full channel refused again about every 50 ms, as it does today. The harness notes each resend and every try of it (`narrowResends` in a page's record), so refused ones can be counted.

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

Written after the first runs, before the others: rounds 41201 and 41202 on the mobile-like network, since M stood out in round 41200; and round 41200 without the server with up to 8 resends.

## What the bench showed

All on 2027-01-01. O and M at commit `ebe5e6c2b`, M2 at the one after it, which changes M2 alone.

**M failed the mark for traffic on the bad networks. M2 did not. Both reach the newcomer on the good one.**

| Good network                                | T           | O         | M         | M2          | EB          |
| ------------------------------------------- | ----------- | --------- | --------- | ----------- | ----------- |
| 100 pages: newcomers late / by the server   | 14 / 13     | 14 / 13   | 14 / 0    | 14 / 0      | 14 / 0      |
| 100 pages: most of them had it after        | 8 s         | 8 s       | 2 s       | under 1.5 s | under 1.5 s |
| 100 pages: data and confirmation frames     | 253 + 1,770 | 254 + 491 | 253 + 491 | 265 + 499   | 270 + 186   |
| 100 pages: kB a message                     | 3,922       | 2,530     | 2,493     | 2,565       | 1,958       |
| 30 pages, two rounds: newcomers, not by RTC | 21 of 27    | 20 of 27  | 2 of 28   | 4 of 28     | 0 of 26     |

| Mobile-like, 7 pages, rounds 41200 to 41202 | O          | M           | M2         | EB         |
| ------------------------------------------- | ---------- | ----------- | ---------- | ---------- |
| Data frames a message                       | 5.6 to 6.1 | 9.7 to 10.2 | 5.5 to 5.7 | 5.5 to 5.8 |
| Pairs later than 1.5 s, all rounds          | 1,889      | 3,227       | 1,922      | 1,833      |
| Handed to the server, all rounds            | 255        | 836         | 237        | 210        |

- **Truth held in every run:** no pair missed with a server, none doubled, nobody wrongly confirmed. No resend went twice from one page to the same neighbour.
- **Why M overloads a bad network,** by the counts and the code, not traced copy by copy: after a stall the links stay full. Each resend of M is a new message, so every page on the way queues one more copy, three times over, while in O a page that still waits for a neighbour adds none. The confirmations then come later than 2 s and the next resend follows. Poor network, one round: 10.1 data frames a message, O 6.8, M2 4.5.
- **M2 resends once here** (`--today-receipt 2000x1`, as EB) and waits by the round trip. Which of the two keeps it light is not told apart.
- **Without the server, up to 8 resends, 40 s of sending, one round:** M 15.3 data frames a message, O 6.1, M2 6.5. Within 3 s M served 79.0 % of the pairs, O 94.2 %, M2 94.4 %. So M2 stays light with 8 resends too, and the joint test must expect M to collapse there.
- **M2's resend is not always narrow.** At 100 pages 5 of its 14 resends went through the whole mesh, about 225 frames each. Half a second after the send the sender's layout did not yet place the newcomer, and then the rule of D1370 finds no path. M's came after 2 s and took 1 to 5 frames each. EB sends by the same rule.

**Another adjustment worth a test, not built:** a page that sends a resend could end the earlier one that still waits at it, and a resend to somebody whom no layout places yet could wait for the next layout.

**Not shown:** the bench cannot reload or slow a page. A reload of the recipient between the copies is covered by tests over IndexedDB, of the sender by a reviewer's run.

**One slowed page, real Chromium,** 10 pages, the joint trial's setting for that room, round 65390, one run each. It decides nothing; the joint trial needed 20 rounds.

| Told                                          | O             | M            | M2            |
| --------------------------------------------- | ------------- | ------------ | ------------- |
| The slowed page lost its server connection    | no            | after 78 s   | yes           |
| Pairs missed, and of those to the slowed page | 0             | 172, 91      | 25, 25        |
| Wrong `acknowledged`, all for the slowed page | 0             | 5            | 2             |
| Served within 1, 8 and 18 s                   | 44, 67, 100 % | 36, 53, 89 % | 58, 76, 100 % |
| Data frames a message                         | 21.4          | 18.5         | 8.8           |

- **The losses follow the lost connection,** which the page closes itself (`server-clock-unavailable`). `main` does that in 12 of 20 rounds of the joint trial, with wrong `acknowledged` for the slowed page in 11 of them. In six of the seven cases here the message went by the server alone, which no longer counted that page as in the room.
- **The seventh (p8-47, M) fits a fault of `main`, not of M.** While a page connects, its WebSocket inbox has the state cache as its only consumer; the app's listeners are attached when the connect ends, after the snapshots are read. A message that comes in between goes to the state cache alone, is confirmed as delivered, and never reaches the app. The slowed page confirmed the server's copy of p8-47 0.8 s after its socket had opened again, and its app got the next one 0.2 s later. The record does not hold who was handed the copy, so for this message the cause is inferred. The fault itself is shown by a failing test, on `main` (`e954a3eb2`) as here: `create-browser-web-socket-queue-box.test.ts`, "hands the app a message that arrived while the page was still connecting, and confirms none before". It is left red, since nobody has decided on a repair.
- **M lost 81 pairs among the other pages too.** T did so in 2 of 20 rounds, O in 3.

## If it ever shipped

- **Size:** 698 lines added and 102 removed in `packages/shared`, 596 net, tests and harness aside. M without the setting for EB's times would need about 130 fewer.
- **Needless then: almost nothing.** Today's resend stays for ordered, granted and replaceable messages and for the other receipts. Only what D1126 and D1161 do for the receipt `receiver` of an unordered message would lose its use.
- **The style check** still has five findings on size (three files and a constructor), not solved for a trial.
- **A page of an older release refuses a message with the new field,** so it would need two releases, as way O does.
- **Database writes outside AppInbox: none added or widened.** The server never gets a resend. A page's own browser storage gets one more row for each message that a resend brought.

| Ruling       | What it would change                                                                    |
| ------------ | --------------------------------------------------------------------------------------- |
| D1215, D1175 | The newcomer two steps away is no longer a stated limit                                 |
| D25          | A retry is a new message, not the same one again                                        |
| D686         | Holds for each id, but a page that finished the message sends again under another id    |
| D1126, D1161 | No longer used for an unordered message with the receipt `receiver`                     |
| D1370        | One way also for a message with a receipt, and when half of the room or more is missing |
| D1390        | Holds. The record that the message was taken in may be that of its resend               |
| D1475        | One message can have several ids, each made by its sender                               |
| D756         | Each resend is signed anew, with one more signed field                                  |
| D587, D596   | Pages forward confirmations of an id that the sender counts for another                 |
| D56, D1440   | Hold. When and for whom the server takes over stays as it is                            |

## For the joint trial

- **The product:** `alm-edge-reliable-rtc-narrow-resend/m.patch` is O and M together, to be laid on the base in place of `o.patch`. As it lies there M is off, and the product behaves as O.
- **The harness:** `alm-edge-reliable-rtc-narrow-resend/harness.patch`. It is the same for every way; a checkout without M builds its page too.
- **M:** the options of O and `--narrow-resend today-times`. **M2:** `--narrow-resend early`. With a server add `--today-receipt 2000x1`, as EB resends once. Without one, `--today-receipt 2000x8 --narrow-ends-after 18000`.
- Both were laid on `claude/alm-resend-wait-trial` at `7dda23d4c` without a conflict.
