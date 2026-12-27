# Handing over to the missing recipients alone

A trial for measurement. The maintainer answered "Build the trial" on 2026-12-26 to that question alone. Nothing here is approved to ship.
It follows [the comparison of an earlier hand-over](alm-edge-reliable-rtc-early-handover.md), which found that a hand-over to the whole room
sends the server's copy to many recipients that already have the message.

**What it does.** When the RTC leg of a room send ends without every confirmation, the server gets the message for the recipients that have
not confirmed, and not for the whole room. The sender's own record of who confirmed decides.

## What had to change, and where

**The server did not change, nor any contract, and no database write is touched.** The server already takes a room message that names some
of the room's sessions:

- `toWsQueueBoxServerFrozenAudience` opens the receipt for exactly the sessions the message names, less its sender.
- `resolveALAdmittedRoomAudience` delivers to the named sessions the room still authorizes, so naming can narrow and never widen.

The change is in the sender's page:

| Where                                | What                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `al-frozen-multicast-audience.ts`    | `toALMissingRecipientsMessage`: the message with its confirmed recipients taken off, without the proof that signed the whole list |
| `browser-rallar-message-dispatch.ts` | The hand-over builds the server's copy from what the message's handle says was confirmed                                          |
| `compute-al-delivery-lifecycle.ts`   | The final receipt joins both: whom RTC confirmed stays confirmed beside whom the server answers for                               |

The server's copy carries no publisher's proof. The proof signs the list of recipients, so the old one would be refused. The server
knows the sender by its own login, and it takes the proof off every copy it sends on already.

**The whole room is still named when:** nobody has confirmed, so also when RTC refused the message at once; the message is ordered on a
track, since its positions belong to its whole audience; it is a publication on a granted topic, which only its proof shows as granted;
the receipt counts next hops and not recipients; or the page no longer has the message's record, as after a reload.

## The cases to watch

| Case                                                       | What happens                                                                                                                                  | Shown by  |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| It has the message, and its confirmation never came        | It is named, gets the server's copy as a duplicate, gives the application nothing twice, and confirms again to the server                     | Test      |
| It joined between the send and the hand-over               | As today: the list was fixed at the send, so neither way sends it the message                                                                 | Code read |
| It left, and others are missing too                        | As today: it is named, the server sends it nothing, and the message ends `expired` naming it                                                  | Code read |
| It left, and is the only one missing                       | The server sends nobody a copy. The message ends `expired`, naming it alone; the whole-room copy ends the same way, after a copy to everybody | Test      |
| A confirmation arrives while the hand-over is on its way   | It is not counted, as today. That recipient stays named and confirms to the server                                                            | Test      |
| The receiver still holds the RTC copy for want of its room | The two copies differ in whom they name; the message is given once                                                                            | Test      |
| The server never answers                                   | The message ends `failed` and keeps naming who confirmed and who did not. Today that end names nobody                                         | Test      |

### Two wrong reports this adds

**1. `expired` where today says `acknowledged`, on topics that the server keeps in its outbox.** The server looks up who is connected when it
first sends the copy and again at each resend, 2 s apart. A named recipient with no connection at such a moment is recorded as outside the
audience. When every named recipient ends like that, nobody has confirmed, and a receipt that nobody confirmed stays open to its deadline by
rule. With the whole room named, the others' confirmations complete it. A reviewer showed it in the server's code with a test of their own:
two recipients named end `complete`, the one alone ends `timed-out`. The window is seconds, not an instant, and a dropped connection is enough.

Topics that are sent live only, the router's default and the one this trial uses, never record anybody outside. There both ways end `expired`,
and **no figure below can show this case**. For shipping it fails the first mark, "tells no wrong outcome". A repair before the deadline needs
the server to know that others confirmed. That changes the contract, so it is not built.

**2. A `failed` diagnostic after a reload in the middle of a hand-over.** The new page hands the whole-room message over again. If the
narrowed copy is already in the page's store for the server, the store refuses the second as different content, where it reads two equal
copies as one. Nothing is lost, since the first copy still goes out, and no caller holds that message's handle. The refusal was run by the
reviewer; that a real reload reaches it is read from the code.

## The settings and marks, set before the counted runs

**Arms**, on the same seeds, in an order that turns from round to round:

| Arm             | Resends over RTC | The server's copy names            |
| --------------- | ---------------- | ---------------------------------- |
| Today           | 3, so 8 s        | The whole room                     |
| Early           | 1, so 4 s        | The whole room                     |
| Today, narrowed | 3                | Whom the sender has not heard from |
| Early, narrowed | 1                | Whom the sender has not heard from |

The whole-room arms send what the branch sent before. All four join the final receipt the new way, which changes no whole-room outcome.

**Runs.** 90 s of sending, then 32 s of waiting, 200-byte messages, somebody leaves or joins every 6.5 s. A page that leaves is closed as in a
crash, without a goodbye. The settings per room are those of the earlier comparison. The seeds are 1000 and the round:

| Room             | One message a page every | Rounds  |
| ---------------- | ------------------------ | ------- |
| 7 pages          | 1 s                      | 610-615 |
| 15 pages         | 2.5 s                    | 620-627 |
| 30 pages, a mesh | 45 s                     | 630-635 |
| 7 pages on poor  | 4 s                      | 640-645 |

A round counts when all four runs are fit: no carrier refusal by rate and no machine busier than 90 %. Void rounds are shown beside, and not
replaced. A cell with fewer than five counted rounds cannot reach p ≤ 0.05 and is called undecided.

**A gain in server copies**, for each number of resends on its own, against the same number with the whole room: the copies the server sends on
for each message fall by at least this much, p ≤ 0.05 in the one-sided test by round, and the busiest page receives less over its WebSocket:

| Room            | At least | The most the stored runs allowed |
| --------------- | -------- | -------------------------------- |
| 7 pages         | 50 %     | 65 to 70 %                       |
| 15 pages        | 60 %     | 82 to 87 %                       |
| 30 pages        | 60 %     | 94 to 96 %                       |
| 7 pages on poor | 20 %     | 45 %                             |

The right column is what a server would save that knew exactly who lacks the message, counted in the stored runs of the earlier comparison.

**It is worse** if any of this holds, against the whole-room arm with the same resends: a pair missed or a message given twice where the other
has none; a higher 99th percentile or slowest delivery, beyond chance; a sender told that somebody confirmed who never had the message.

**The maintainer's marks** then judge Early, narrowed against Today: slowest and 99th percentile better on good, no worse on poor, at least
99.9 % of the pairs within 3 s on good, and the server's copies at most a quarter above Today's or, where Today is near zero, half a copy a message.

## The overloaded page: settings and marks, set before its counted runs

The first design did not hold. Pages left and joined during it, so the tree had changed before the page was slowed, and at 15 pages the
machine passed the limit. The pilots since then, with 10 pages and nobody leaving, one run each:

| The slow page runs   | What happened                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| 2, 3, 5 times slower | Nothing: no late pair, no hand-over                                                              |
| 8 times slower       | 52 to 60 % of the others' pairs later than 3 s, also after the page was freed; machine 76 % busy |

**Settings.** 10 pages, one message a page every 1.5 s for 90 s, good network, nobody leaves. After 20 s the page that most pairs of others
rely on runs 8 times slower for 20 s; the browser may take longer to free it, and the real time is given. Half-way one page joins, so that
the server has signalling to hand on. Rounds 701 to 706. Each round has the four arms, and Early a second time.

**A round starts alike** when, in all five runs before the slowing, nothing is handed over and no pair is later than 3 s; the slow page is on
the way of a share of the others' pairs that differs by at most 0.15 between the runs; and the machine stays below 90 % busy. Whichever page has
that place is slowed: the seed does not fix the tree, so it is the same place and not the same name.

**What is compared:** the share of the pairs between the other pages that is later than 3 s, while the page is slow and after it is freed.
The narrowed copy changes what the room does when that share after the freeing is lower in the one-sided test by round, p ≤ 0.05, for Early
or for Today, and the mean difference is larger than the mean difference between the two runs of Early. With fewer than five rounds that
started alike, the answer is "undecided".

**Waiting or lack of processor time** is told by the server's own rows: signalling that waits far longer than the thread was held up in that
time waits behind other work; about as long, it waits for the processor. The trial's server keeps its database in its own process, so its
processor time includes work that a server with PostgreSQL gives to another process.
