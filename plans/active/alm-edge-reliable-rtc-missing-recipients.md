# Handing over to the missing recipients alone

A trial for measurement. The maintainer answered "Build the trial" on 2026-12-26 to that question alone. Nothing here is approved to ship.
It follows [the comparison of an earlier hand-over](alm-edge-reliable-rtc-early-handover.md), which found that a hand-over to the whole room
sends the server's copy to many recipients that already have the message.

**What it does.** When the RTC leg of a room send ends without every confirmation, the server gets the message for the recipients that have
not confirmed, and not for the whole room. The sender's own record of who confirmed decides.

## Conclusions

**Handing over to the missing recipients alone does what it was meant to: far fewer server copies at every size, nothing lost, nothing given twice.**

1. **The server's copies fall by 57 to 93 % on the good network and by 26 to 32 % on poor.** Every room passes the mark set before. With one
   resend the narrowed way also sends fewer copies than Today: 0.10 against 0.24 a message at 7 pages, 0.19 against 1.03 at 15, 0.28 against 3.08
   at 30, and 3.08 against 4.10 on poor. So the cost that spoke against an earlier hand-over is gone.
2. **It ends most of today's false "expired".** In the counted rounds the whole-room arms told the sender 270 times that a message had expired
   though every recipient had it. In 208 of these the page that then left had confirmed over RTC before the hand-over: the server asked it
   again, and it was gone. The narrowed arms have none of that kind, and 27 false ends in all.
3. **Delivery is as fast as with the whole room,** beyond what chance explains neither better nor worse. The gain in speed comes from the earlier
   hand-over, as before: the slowest pair on good is 4.2 to 6.7 s with one resend and 8.3 to 10.5 s with three.
4. **It does not reach the maintainer's 3 s for 99.9 % of the pairs.** With one resend 99.5 to 99.7 % arrive in time, since the server gets the
   message only after 4 s.
5. **With one overloaded page, no page that stayed lost a message in the 12 narrowed runs; in 15 of the 18 whole-room runs pages did,** 2 to 268 pairs
   a run. The server's queue explains it: whole-room copies and their confirmations held it up for as long as a message lives. **Whether the
   room recovers better is not shown:** the share of late pairs fell, and chance could explain it.
6. **The two wrong reports it added are gone, without a change in the server.** Both needed a stored copy. A message that the server or the page
   stores is now handed over to the whole room, as today. One gap is left: a page that read a topic as live before the server began to store it.

**The rule in one sentence:** if RTC does not get every confirmation in time, the server gets the message for those who have not confirmed; a message
that is stored, ordered on a track or on a granted topic goes to the whole room, as today.

**What I would do:** this can now go to the maintainer as a change that keeps every end of today's or ends it more truly. Shipping stays theirs to decide.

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

**The whole room is still named when:**

- the server keeps the topic in its outbox, or fans it out nowhere, by the policy the page read when it connected;
- the page stores the message itself (`local-checkpoint`, `local-outbox`, `local-inbox`), also after a reload;
- the message is ordered on a track, since its positions belong to its whole audience;
- it is a publication on a granted topic, which only its proof shows as granted;
- the receipt counts next hops and not recipients; or nobody has confirmed, so also when RTC refused the message at once.

The runs were made before the first two conditions. They change nothing for the trial's topic, which nobody stores.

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

### Two wrong reports, found and taken out

Both are described as the first build had them. **Neither can happen any more on a topic whose policy the page knows,** since each needed a stored copy.

**1. `expired` where today says `acknowledged`, on topics that the server keeps in its outbox.** The server looks up who is connected when it
first sends the copy and again at each resend, 2 s apart. A named recipient with no connection at such a moment is recorded as outside the
audience. When every named recipient ends like that, nobody has confirmed, and a receipt that nobody confirmed stays open to its deadline by
rule. With the whole room named, the others' confirmations complete it. The window is seconds, and a dropped connection is enough.

What the sender hears when the only missing page has left, by the server's real code (`ws-queue-box-server-receipt-retransmission.test.ts` and
`browser-message-cross-carrier-receiver-receipts.test.ts`):

| The page left                                                      | Whole room     | Narrowed  | Shown by                                 |
| ------------------------------------------------------------------ | -------------- | --------- | ---------------------------------------- |
| Before the server got the copy                                     | `expired`      | `expired` | Test, live topic; outbox topic from code |
| Between the server's admission and its first sending, outbox topic | `acknowledged` | `expired` | Test                                     |
| Between the first sending and a resend, outbox topic               | `acknowledged` | `expired` | Test                                     |
| After the server got the copy, live topic                          | `expired`      | `expired` | Code read                                |

Topics that are sent live only, the router's default and the one this trial uses, never record anybody outside. There both ways end `expired`,
and only the part on a topic in the outbox, below, could have shown this case. For shipping it fails the first mark, "tells no wrong outcome". A repair before the deadline needs
the server to know that others confirmed. That changes the contract, so it is not built.

**2. A `failed` diagnostic after a page dies in the middle of a hand-over.** A checkpoint send is saved on both sides, RTC and WebSocket, each on its own
timer a second after its oldest unsaved change. If the page dies after the WebSocket side saved the narrowed copy and before the RTC side saved the end
of its leg, the next page restores both and hands the whole-room message over again. The store refuses it as different content, where it reads two equal
copies as one. A test goes through the real restore path with saved stores for both sides (`browser-message-resumed-checkpoint-hand-over.test.ts`): the
diagnostic says `failed` for the narrowed copy and nothing for a whole-room one. Nothing is lost, since the saved copy goes out, and no caller holds that
message's handle. The gap is at most about a second.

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

## Results: server copies, delivery and reports

Counted rounds: 6 at 7 pages, 7 at 15, 6 at 30 and 6 on poor. Round 627 at 15 pages is void, since the machine was 91.8 % busy under Early. The
ranges are what 95 % of redraws of the rounds give.

| 7 pages                               | Today               | Early               | Today, narrowed     | Early, narrowed     |
| ------------------------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| Server copies a message               | 0.24 (0.20 to 0.27) | 0.27 (0.20 to 0.33) | 0.10 (0.08 to 0.12) | 0.10 (0.08 to 0.12) |
| Busiest page, server copies a minute  | 18.7                | 23.6                | 12.8                | 13.8                |
| Server's bytes received a message     | 448                 | 498                 | 230                 | 232                 |
| Later than 3 s, of about 15,070 pairs | 70                  | 74                  | 59                  | 61                  |
| 99th percentile, slowest, ms          | 2,064, 8,414        | 2,071, 4,206        | 2,062, 8,262        | 2,040, 4,154        |
| Told undelivered though all had it    | 51                  | 0                   | 0                   | 0                   |

| 15 pages                              | Today               | Early               | Today, narrowed     | Early, narrowed     |
| ------------------------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| Server copies a message               | 1.03 (0.95 to 1.09) | 1.08 (0.98 to 1.18) | 0.19 (0.15 to 0.24) | 0.19 (0.16 to 0.24) |
| Busiest page, server copies a minute  | 30.4                | 35.0                | 15.3                | 13.5                |
| Server's bytes received a message     | 2,024               | 2,133               | 468                 | 471                 |
| Later than 3 s, of about 44,030 pairs | 243                 | 188                 | 232                 | 206                 |
| 99th percentile, slowest, ms          | 2,120, 8,980        | 1,283, 4,915        | 2,117, 8,629        | 2,131, 4,394        |
| Told undelivered though all had it    | 90                  | 16                  | 0                   | 0                   |

| 30 pages                             | Today               | Early               | Today, narrowed     | Early, narrowed     |
| ------------------------------------ | ------------------- | ------------------- | ------------------- | ------------------- |
| Server copies a message              | 3.08 (2.39 to 4.01) | 3.89 (2.68 to 5.10) | 0.26 (0.09 to 0.43) | 0.28 (0.11 to 0.46) |
| Busiest page, server copies a minute | 8.1                 | 11.6                | 2.3                 | 3.6                 |
| Server's bytes received a message    | 7,499               | 9,481               | 773                 | 822                 |
| Later than 3 s, of about 9,470 pairs | 25                  | 18                  | 19                  | 28                  |
| 99th percentile, slowest, ms         | 1,930, 10,544       | 1,956, 5,360        | 1,784, 8,779        | 2,107, 6,699        |
| Told undelivered though all had it   | 13                  | 6                   | 0                   | 2                   |

| 7 pages on poor                      | Today               | Early               | Today, narrowed     | Early, narrowed     |
| ------------------------------------ | ------------------- | ------------------- | ------------------- | ------------------- |
| Server copies a message              | 4.10 (3.83 to 4.39) | 4.51 (4.31 to 4.70) | 3.05 (2.70 to 3.37) | 3.08 (2.83 to 3.30) |
| Busiest page, server copies a minute | 76.4                | 72.7                | 62.5                | 59.7                |
| Server's bytes received a message    | 7,962               | 8,760               | 6,274               | 6,368               |
| Later than 3 s, of about 3,300 pairs | 1,591               | 1,513               | 1,582               | 1,403               |
| 99th percentile, slowest, ms         | 12,051, 13,783      | 8,430, 9,636        | 12,035, 13,655      | 8,025, 10,010       |
| Told undelivered though all had it   | 51                  | 43                  | 16                  | 9                   |

**In every arm and room:** no pair missed, no message given twice, no message told `acknowledged` that a counted pair missed.

| The mark                                   | 7 pages     | 15 pages    | 30 pages    | Poor        |
| ------------------------------------------ | ----------- | ----------- | ----------- | ----------- |
| Copies fall by at least                    | 50 %        | 60 %        | 60 %        | 20 %        |
| Three resends: fall, p                     | 57 %, 0.016 | 81 %, 0.008 | 92 %, 0.016 | 26 %, 0.016 |
| One resend: fall, p                        | 63 %, 0.016 | 82 %, 0.008 | 93 %, 0.016 | 32 %, 0.016 |
| One resend narrowed against Today: fall, p | 58 %, 0.016 | 81 %, 0.008 | 91 %, 0.016 | 25 %, 0.016 |

These p are the lowest that six or seven rounds can give: every round points the same way.

**Why poor falls least.** There 3.6 to 3.9 recipients of 6 have not confirmed when the RTC leg ends, but on good 1.0 to 1.5 (2.5 at 30 pages). About
900 of the 2,300 to 2,500 unconfirmed on poor had the message, and only the confirmation was late or lost. Messages that RTC refused at once,
49 to 69 there, still go to the whole room.

**Two rows looked wrong and are not.** Senders were told in 0 to 15 cases an arm that a page confirmed whose record lacks the message. All of
those pages left within 0.4 s of the send; the trial read their record just before it closed them. And 0 to 11 messages an arm ended
`acknowledged` without naming everybody of the sender's list. All of those had gone to the server at once, for a page that had left before the send.
Both are alike in every arm.

**The server's processor** did not notice at 7 to 30 pages: 41, 47 to 50 and 60 to 63 %, in every arm.

**How often only leavers were missing.** Of the hand-overs after RTC, in counted rounds, each arm's count for Today, Early, Today narrowed and Early
narrowed in that order:

| Room            | Hand-overs after RTC | All missing pages had left by then | The last missing page left within 1 s after it |
| --------------- | -------------------- | ---------------------------------- | ---------------------------------------------- |
| 7 pages         | 110, 116, 90, 114    | 45, 28, 36, 32                     | 0, 10, 0, 6                                    |
| 15 pages        | 252, 264, 242, 250   | 88, 111, 89, 83                    | 0, 2, 0, 2                                     |
| 30 pages        | 37, 46, 29, 52       | 21, 21, 24, 25                     | 0, 0, 0, 0                                     |
| 7 pages on poor | 612, 676, 635, 639   | 3, 2, 7, 6                         | 0, 0, 0, 0                                     |

So it is a common case, 24 to 42 % at 7 and 15 pages and 46 to 83 % at 30. Every message of the third column whose sender stayed ended `expired`, in
every arm. Those of the last column all ended `acknowledged`, in every arm. The trial's topic is live only, so it has no wrong end to count.

**A page left out had the message.** At the hand-overs of all rooms, the overloaded one included, about 59,700 recipients had
confirmed, over all four arms. Not one of those that stayed was without the message.

## Results: one overloaded page

In rounds 701 to 706, 30 runs, one page slowed as said above. **The room starts alike in five rounds.** In 702 the slow page's share differs by 0.17
between the runs, 0.02 too much.

| The other pages' pairs                     | Today                   | Early                 | Early again           | Today, narrowed       | Early, narrowed      |
| ------------------------------------------ | ----------------------- | --------------------- | --------------------- | --------------------- | -------------------- |
| Never delivered, by round 701 to 706       | 16, 90, 112, 268, 0, 29 | 13, 135, 130, 0, 7, 9 | 52, 2, 0, 8, 5, 18    | 0 in all six          | 0 in all six         |
| Later than 3 s after the freeing, %        | 75, 82, 71, 81, 97, 74  | 52, 50, 74, 3, 60, 32 | 53, 47, 0, 65, 61, 31 | 62, 87, 0, 68, 18, 79 | 58, 55, 0, 0, 22, 43 |
| Server's queue, longest wait of a batch, s | 15 to 21                | 24 to 26              | 24 to 29              | 3 to 18               | 1 to 17              |
| The same, 95th percentile, s               | 0.4 to 10.8             | 1.9 to 15.8           | 4.5 to 18.8           | 0.0 to 0.8            | 0.0 to 1.1           |

**Late pairs: not shown.** In the rounds that started alike the narrowed arms were late less often in three or four of five, p = 0.06 for Today
and more for Early. The two runs of Early on one seed differ by up to 65 points: chance alone does that. By the mark the answer is no.

**Lost messages: shown, though I had not set a mark for this figure in this part.** The worst whole-room runs lost up to 1 in 13 of the other
pages' pairs. Neither narrowed arm lost one, in any round (p = 0.03 each over all six rounds, 0.06 over the five that started alike). Their senders were told `expired` or `failed`, which is
true. The reason fits in the figures: a message handed over after 4 s has 26 s left to live, and after 8 s it has 22. The longest waits in the
whole-room arms are 24 to 29 s and 15 to 21 s. There messages died in the server's queue. In the narrowed arms every wait ended at least 4 s sooner.
The slow page itself lost about 80 to 210 messages in every run; nothing here helps it.

**The late share mostly tells whether the room built a way round the slow page.** Where the links after the slowing led around it, lateness fell
to nearly nothing; where they did not, 70 to 87 % of the pairs were late. Which of the two happened looks like luck.

**The slow page's own messages show a known limit.** In 47 cases over the 30 runs a sender was told `acknowledged` though the slow page's
application never got the message: Today 11, Early 9 and 3, Today narrowed 21, Early narrowed 3. The page took the copy near the end of its 30 s,
confirmed it, and the message expired before the application's turn came. The [limits page](../../docs/rallar-alm-limits.md) states it: a receiver
confirms when it admits a message, before the application has it. The earlier comparison listed such a case as a possible fault; this fits it.
It is in every arm, and which one has more is within chance.

**Told undelivered though all had it, under the slowness:** 8 to 21 % of the messages under Today, 10 to 16 % under Early, 3 to 10 % under Today,
narrowed and 9 to 14 % under Early, narrowed. The gain holds for three resends (p = 0.03) and is not shown for one.

**Does signalling wait, or does the server lack processor time? Both, and the queue makes it worse.** In every arm the server's one processor
was full after the freeing (95 to 107 %), and its thread was held up for as long as 7.5 s at once. But signalling waited longer than that explains. Under Early
118 of 270 signalling messages waited more than 1 s, and 114 of these more than twice as long as the thread was held up meanwhile, up to
23 s; four were dropped unread. Narrowed that is 9 of 96, of which 5. One worker hands on both kinds. So a full
processor makes the queue grow, and then signalling stands behind handed-over messages. That was only inferred before.

**One limit weighs here.** The trial's server keeps its database in its own process. Ended receipts, one write each, were a large part of its work.
With PostgreSQL beside it the same room may stay clear of this, or not; it was not run.

## A topic kept in the server's outbox

The runs above use a topic that the server sends live only, where the wrong `expired` cannot happen. This part repeats 7 pages with the same topic
kept in the outbox, by the server's own configuration of the trial.

**Settings and marks, set before the counted runs.** Today and Today narrowed, rounds 720 to 731, everything else as for 7 pages above. Round 710 was
a pilot with Today alone: 29 hand-overs after RTC, and none of the server's receipts named anybody outside.

- **Wrong end of the narrowed way:** messages told `expired` or `failed` where the last receipt names each missing recipient outside.
- **The same case today:** messages told `acknowledged` where everybody that had not confirmed at the hand-over ended outside.
- One wrong end in the narrowed arm shows that the case is reached in a room like this. None in twelve rounds means only that it is rarer than about 3 in as
  many hand-overs as the arm made; the tests above show it either way.
- Beside it, as before: pairs missed, messages given twice, false `expired`, server copies.

**Results.** All twelve rounds count.

| 7 pages, topic in the outbox                                | Today               | Today, narrowed     |
| ----------------------------------------------------------- | ------------------- | ------------------- |
| Hand-overs after RTC                                        | 338                 | 329                 |
| Wrong end: undelivered, though each missing one was outside | 0                   | 0                   |
| The same case, told `acknowledged`                          | 0                   | 0                   |
| Told undelivered though all had it                          | 108                 | 0                   |
| Missed, given twice                                         | 0, 0                | 0, 0                |
| Server copies a message                                     | 0.36 (0.29 to 0.42) | 0.15 (0.13 to 0.18) |
| Server process, % of a processor                            | 59.5                | 51.4                |

**The new wrong end did not come up in 329 hand-overs**, so in a room like this it is rarer than about 1 in 110. No receipt in either arm named anybody
outside. In none of these hand-overs did the last missing page leave in the second after it: the pages had left before (then both ways say `expired`) or left
after they had the copy. In the same rounds the narrowed way ended all 108 false `expired` of Today. So here it told fewer wrong ends, not more. The
case is still real, by the tests, and these rooms do not have what makes it likely: connections that drop and come back. In the trial a page leaves for good.

## Narrowing only where both ways end alike

Asked after the outbox rounds. Both answers below hold, so the condition is built.

**Does the page know how the server sends a topic?** Yes, in all cases but one.

| Case                              | What the page does                                                                                       | Shown by  |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- | --------- |
| The topic is declared             | Reads its fan-out; a proxy rule that stores a copy counts as stored, also when it would not run          | Test      |
| The topic is not declared         | Reads the server's default fan-out, which the policy states                                              | Test      |
| The policy is not read yet        | Cannot be: a page connects only after it has read a valid policy, and sends only through that connection | Code read |
| The server's policy changed since | **Does not notice** until the page connects anew. A socket that only reopens keeps the old policy        | Code read |

The last case is the gap that is left: a server restarted with the topic now stored, while pages that read it as live stay open. For them the first
wrong report can still happen, until they connect anew. The page's other checks of the policy have the same gap today.

**Do both ways end alike on the live path?** Yes, by a test on two servers that share their stores, with the missing page on the other server
(`rallar-server-ws-live-path-resend.test.ts`). Whether it leaves before its copy arrives or after a resend, both copies end `timed-out`, and no receipt names
anybody outside. Only stored rows, ordered positions and granted subscriptions ever write that.

**The outbox topic ends as today again.** By a test with the server's and the sender's own code: the copy names everybody, b confirms again, c is outside,
and the sender hears `acknowledged`. In two browser rounds (740 and 741) the server sent 158 and 165 copies against 163 and 139 of Today, so nothing is saved
there. That also gives up what narrowing had won there: the false `expired` of Today, 108 in the twelve rounds above, comes back.

**The live topic keeps its saving:** one round at 15 pages (750) after the change, 90 copies against 418. A check that it still works, no measurement.

**For the reload, whole room for stored sends is the smaller true answer.** It is one more condition of the same kind. Saving both carriers together would join
two stores that are apart on purpose, each with its own timer and its own failures. The condition also covers durable sends, whose hand-over can fail to save in RTC
while the WebSocket copy is stored.

## A repair in the sender alone

Asked: when the server's receipt ends with every named recipient outside, and RTC confirmed another, can the sender say `acknowledged` by itself?
**It is the right place, but the sender learns it too late. Not built.** The facts, in one test with the server's and the sender's own code
(`browser-message-cross-carrier-receiver-receipts.test.ts`):

1. **The receipt comes after the end.** The server ends an open receipt at the message's deadline and then sends it. At that same deadline the sender has
   ended the message `expired`, has answered whoever waits for it, and never reopens an ended message. The late receipt only adds that the recipient was outside.
2. **An earlier answer exists, but nobody asks for it.** A second copy of the message makes the server answer at once with an `admitted` receipt, which names
   the recipient outside. The sender's timer for asking again stops at the first `admitted`. To ask later it would need a new timer, one more frame a
   hand-over, and a new rule in the sender's runtime that every WebSocket send uses. That is more than the narrowing itself.
3. **It would be no more wrong than today.** One recipient confirmed and the other outside is `acknowledged` today at once, also when the one outside comes
   back a moment later and never gets the message.
4. **The delay.** Today the sender hears within about 2 s, at the next resend. At the deadline it would be 22 s after the hand-over, or 26 s with one resend.

**Another way without the server, not built and not measured:** name one confirmed recipient beside the missing ones. It confirms again, so the receipt can complete
as today, for one more copy a hand-over. But when that one leaves, the false `expired` of today comes back in part. So it does not keep both ends true.

## Connections that drop and come back

Asked for a fair choice on topics that the server stores: keep the whole room there, or narrow there too. Two arms at 7 pages with the topic in the
server's outbox. **Today** is also what "narrowed except on stored topics" sends there. **Narrowed everywhere** has that condition taken out in the trial.

**Settings and marks, set before the counted runs.** Rounds 770 to 783. One message a page a second for 90 s, good network, nobody joins or leaves. Every 17 s one page
but the first loses its connections, five times a run, in this order: fading, short, fading, long, fading.

| Drop     | RTC packets lost for | WebSocket closed for  | What it stands for                                                                        |
| -------- | -------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `fading` | 13 s                 | The last 4 s of these | A wireless network that fades, where UDP fails first, until the device changes to another |
| `short`  | 4 s                  | The same 4 s          | A change of network                                                                       |
| `long`   | 10 s                 | The same 10 s         | A lift or a tunnel                                                                        |

The fading drop is aimed: RTC gives a message up after 8 s, so the hand-overs for the page fall just around the closing of its WebSocket. One page cut off every 17 s is far more
than people see; it is there to reach the case, not to say how often it happens. The page closes its own socket, so the server knows at once. A server that
does not notice records nobody outside, and both ways end alike.

Two pilots led to this: with both connections lost together the case hardly came up, since the room forgets a page within two seconds of its socket.

**Counted, by message, over the whole run and near each kind of drop:**

- **The disputed end:** `expired` or `failed` with each missing page outside, against `acknowledged` beside a page outside. For both, whether a page never got the message.
- **Told wrong:** `acknowledged` though a page of the sender's list never got it; undelivered though all had it. The way with fewer wrong ends of both
  kinds together tells the sender more truly, at p ≤ 0.05 in the one-sided test by round.
- Pairs never delivered, messages given twice, server copies. An arm that loses more pairs at p ≤ 0.05 is worse, whatever it tells.
- A round with a machine busier than 90 % is void.

**Results.** All fourteen rounds count, none is void. By message, over all rounds:

| Count                                          |      Today | Narrowed everywhere | p by round |
| ---------------------------------------------- | ---------: | ------------------: | ---------- |
| Messages                                       |      8,813 |               8,746 |            |
| Handed over after RTC                          |      4,160 |               3,702 | 0.18       |
| Of them near a fading drop, near another       | 1,475, 223 |          1,603, 208 | 0.17, 0.42 |
| **Undelivered, each missing page outside**     |          8 |                 160 | 0.0001     |
| Of them: a page never got the message          |          4 |                 158 |            |
| **Acknowledged beside a page outside**         |        779 |                 375 | 0.0001     |
| Of them: a page never got the message          |        612 |                 351 | 0.002      |
| Told `acknowledged`, a page never got it (all) |        815 |                 466 | 0.0007     |
| Told undelivered, all had it                   |        226 |                 282 | 0.35       |
| **Told wrong, either way**                     |      1,041 |                 748 | 0.015      |
| Pairs never delivered                          |      9,540 |               5,198 | 0.0001     |
| Given twice                                    |          0 |                   0 |            |
| Server copies                                  |     26,415 |              13,956 | 0.0001     |

**The disputed end is real, and it is nearly always the true one.** Narrowed, 160 of 3,702 hand-overs ended `expired` or `failed` with each missing page outside: 4 %, and 8 % near
a fading drop. In 158 of the 160 a page of the sender's list never got the message. So the sender was told rightly that it was not delivered. Today says `acknowledged`
in such a case, as soon as one other page has confirmed, and 612 times it said so though a page never got the message. "Outside the audience" means here only that the page was cut
off at the moment the server looked.

**The narrowed way also lost fewer messages,** 5,198 pairs against 9,540, with half the server copies. In both arms most of these belong to the page that was cut off. The surplus under Today comes from
the trial's server: with the topic in its outbox it was full (105 to 109 % of a processor) from 30 s to the end in nearly every round of Today, and messages waited there as in the part on one overloaded
page. The narrowed way left it room in most rounds. The database in the trial server's own process makes this heavier than it would be beside PostgreSQL, so the size of this gain is
not to be carried over. That each arm's drops hit other pages adds noise too: the seed fixes the order of the draws, not which page is second in the room.

**Side finding, not proven.** After 2 of 70 drops under Today and 4 of 70 narrowed the page never got a message again, in one round for over 100 s after it had its network back, and in most of these the other pages no longer
listed it in the room. The numbers are within chance. It has nothing to do with the hand-over, and it was not followed up.

### The two ways side by side, on topics that the server stores

|                                                         | Narrowed except on stored topics (as built) | Narrowed everywhere                                |
| ------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------- |
| What it sends there                                     | What Today sends                            | A copy for the missing pages                       |
| False `expired` when pages leave for good (12 rounds)   | 108 in 338 hand-overs                       | 0 in 329                                           |
| Told wrong when connections drop and return (14 rounds) | 1,041 of 8,813 messages                     | 748 of 8,746                                       |
| `expired` where Today says `acknowledged`               | Never                                       | 160 in 3,702 hand-overs, 158 of them rightly       |
| Server copies, leaving and dropping                     | 0.36 a message; 26,415                      | 0.15 a message; 13,956                             |
| Needs to know the server's topic policy                 | Yes, with the gap when it changes           | No                                                 |
| The rule                                                | Stored, ordered or granted: whole room      | Stored by the page, ordered or granted: whole room |

**By the marks, narrowed everywhere is the better of the two:** fewer wrong ends in both kinds of rounds, no more lost, half the copies, and one condition less. By the letter of the maintainer's
first mark it changes an outcome, so the choice is theirs: may `acknowledged` become `expired` for a message whose missing page was cut off and mostly never got it?

## Connections that drop and come back, on a topic that the server sends live only

**Settings and marks, set before the counted runs.** Rounds 790 to 803, seeds 1790 to 1803. The arms are Today and Today narrowed, with the rule as built. 7 pages, one message a page
every 1.5 s for 90 s, then 32 s of waiting, good network, nobody joins or leaves. The drops are those of the part above, in the same order. About two in three of them cut their page off
within a second of a send. Those messages are also counted apart. Two pilots set the pace, one run an arm each: at one message a second the server used 77 and 80 % of a processor (round 786), at one
every 1.5 s 58 and 53 % (round 787).

**What is compared.** Only messages that were handed over after RTC's leg ended go another way in the two arms. The marks look at these alone. Messages that RTC refused at once go to the whole
room in both arms. They stand beside as a control: a difference there comes from the room or from chance, not from the rule.

- **Worse:** more pairs never delivered, more messages `acknowledged` that a page never got, or more told undelivered though all had them, each at p ≤ 0.05 in the one-sided test by round.
  Any message given twice is worse too.
- **Better:** fewer server copies over the whole run at p ≤ 0.05. Fewer messages told undelivered though all had them is a second gain, if it reaches p ≤ 0.05.
- A difference that chance can explain is called "not shown", and never "equal".
- A round is void for both arms when the server used more than 80 % of a processor while the room was sending, or the machine was busier than 90 %, in either. Void rounds are not replaced. With
  fewer than five counted rounds the answer is "undecided".
- Lost pairs are counted twice: all, and only those of a page whose own connections held for the 30 s that the message lived.
- The live path never records anybody outside. So "no wrong end of the kind that the outbox can give" is certain before the runs and is no result.
- **Beside the marks:** after each drop, whether the page gets a message again, and how it and the others list the room and its layout. This follows the side finding above. It is a look, not a test.

## The check of these figures

An agent that saw the arms as letters only recomputed the figures from the stored runs with scripts of its own. It found the same falls in server
copies, the same losses in the overloaded room and the same void round. It added the last three paragraphs on the overloaded page above. Its copies a
message are a little higher, since it leaves out messages whose sender left soon after; the falls are equal. It warns that the longest
waits of the narrowed arms, 17.5 and 18.1 s, leave a small margin: with a longer slowdown or more pages they might lose messages too.

Before the runs one reviewer looked at the fit with the plan and one at the code. They led to the counts of who had not confirmed at a hand-over, a
new design for the overloaded page, one fix (a receipt that counts hops was joined as if it named recipients) and the two wrong reports above.

## Size and simplicity

- **Product code: about 85 lines added and 10 removed, in four files, comments included.** No timer, stored row, control message or setting is added.
- **Slightly more complex than today's way.** Two rules come on top: which messages still go to the whole room, and how the final receipt joins two
  carriers.
- **The exceptions are worth it.** They have one thought in common: where a copy is stored, or its list of recipients has another meaning, nothing changes.
  And they are the rare kinds. Every channel purpose is volatile unless its channel says otherwise, a topic is live only unless the server says otherwise,
  and no application in this repository has the server store a room topic; only test configurations do.

## How it fits with the rest

**On today's `main`.** The runs stand on the base of the earlier comparison, so that they compare with it. `main` has since taken #1399 and #1421. In a copy of
`main` (51 commits ahead, not looked at one by one) the change applies with one small conflict, in the lines that hand the leg over; with that
resolved, 2,052 tests of the affected folders and both type checks pass. It was not run in browsers there. #1399 lets a page keep its own message for a
neighbour whose link is still opening, and such a message can end by going to the server. So `main` may hand over more often, for few missing
pages each: the case where narrowing saves most. The figures here do not measure that.

**Can a page confirm before its application has the message?** Yes, on an unordered topic: the page confirms when it admits the message. The limits page
says so, on `main` too; #1421 changed held messages of ordered topics only, and those still go to the whole room here. Narrowing leaves such a page out. The
whole-room copy would not have helped it either: the page reads it as a duplicate and only confirms again.

**With the rulings of 2026-12-08** ([per-recipient fallback](alm-per-recipient-fallback.md)). They are for `live` channels, which ask for no receipt, and
take the missing pages from the hops that RTC refused at admission. Here they come from the receipt at its end. The two are one step with two ways to
know who is missing. Slice 1 there is built and only states those hops; slice 2, the narrowing, is not. It can use `toALMissingRecipientsMessage`
as it stands, with the pages that RTC accepted in place of those that confirmed, so no second mechanism is needed. Two things differ: that ruling has a setting
for the sender, `fallback: 'per-recipient'`, and this trial has none; and that plan narrows a room broadcast, where this narrows the frozen list.

## Adjustments worth a look, none built

1. **Let the server take signalling first.** It shares one queue with room messages, and waited behind them in most of the overloaded whole-room
   runs that had signalling to hand on. This is today's way, whatever becomes of the hand-over.
2. **Tell the server that others have confirmed,** so that a receipt with only outside recipients can complete. Needed before narrowing ships.
3. **No hand-over when the only missing pages have left.** With one resend 24 to 44 % of the hand-overs at 7 and 15 pages lack nobody else, and about 60 % at 30. Narrowed they cost no copy, but still a message to the server and an `expired` after 30 s.
4. **Try the hand-over at the first missed deadline again, narrowed.** Its cost was the whole-room copy. It is the one setting tried so far that could bring
   the late pairs under 3 s.

## What was not run

- The ALM conformance lane, the Bun and PostgreSQL suites, and any hosted run. The lane's cells `no-fallback-after-deadline` and `hand-over-reload` would need
  rework for one resend, as said in the earlier comparison.
- In a browser: durable sends, a page that dies in the middle of a hand-over, connections that drop and come back, a topic in the outbox at more than 7
  pages, and any room of more than 30 pages.
- The changed-range style check, since this clone has no `origin/main`.
