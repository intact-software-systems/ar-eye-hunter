# Handing over to the missing recipients alone

A room send goes over RTC first. When some page does not confirm it in time, the sender's page hands the message to the server. Today the server
then sends it to the whole room, also to the pages that have it already. This page is about a trial in which the server sends it only to the pages that have not confirmed.

**What was approved.** The maintainer answered "Build the trial" on 2026-12-26 to this question alone: "When the RTC leg of a room send ends without
every confirmation, the server gets the message for the recipients that have not confirmed, and not for the whole room. The sender's own record of who
confirmed decides." It is built for measurement on the branch `claude/edge-rtc-early-handover`. **Nothing here is approved to ship.**

**The result in short.** On a live topic the server sends 26 to 92 % fewer copies, fewer senders are told that a message failed when it did not, and no added loss was shown. That also holds when connections drop and come back, and on the code of `main` of 2026-12-27. On stored topics nothing changes.

**Words used here**

| Word            | Meaning                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Hand-over       | The sender's page gives a message to the server after RTC did not get every confirmation in time. That is 8 s, with three resends    |
| Refused at once | RTC does not take the message at all, for example because no link is open. It goes to the server without waiting                     |
| Today           | The server's copy names the whole room                                                                                               |
| Today, narrowed | The server's copy names only the pages that have not confirmed to the sender                                                         |
| Pair            | One message and one page that should get it                                                                                          |
| Server copy     | One copy of a message that the server sends to one page                                                                              |
| Live topic      | The server sends the copy on at once and stores nothing. This is the server's default                                                |
| Stored topic    | The server keeps the copy in its outbox until it is confirmed. No application in this repository uses this for a room topic          |
| Outside         | The server notes that a named page had no connection when it looked. It then no longer waits for that page. Only stored topics do so |
| Poor            | A slow network that loses packets, as defined in the [earlier comparison](alm-edge-reliable-rtc-early-handover.md)                   |

## The rule

**If RTC does not get every confirmation in time, the server gets the message for the pages that have not confirmed. In the cases below it still goes to the whole room, as today.**

| The whole room is still named when                                                                            | Why                                                                                                    |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The server stores the topic, or sends it to nobody                                                            | Its receipt could otherwise end differently from today's (see "Why stored topics keep the whole room") |
| The sender's page stores the message (`local-checkpoint`, `local-outbox`, `local-inbox`), also after a reload | A page that dies between two saves would hand over two copies that differ                              |
| Every hop keeps the order of the message (`ordering`)                                                         | Its positions belong to its whole audience                                                             |
| It is a publication on a granted topic                                                                        | Only its proof shows the grant, and the proof signs the whole list                                     |
| The receipt counts next hops and not recipients                                                               | A next hop's confirmation says nothing about the pages behind it                                       |
| Nobody has confirmed, so also when RTC refused it at once                                                     | There is nobody to leave out                                                                           |

An edge-ordered send (`order: 'edge'`) is narrowed. Its position travels in the payload, which stays as it is.

**The server did not change, nor any contract, and no database write is touched.** The server already accepts a room message that names some of the room's
sessions. It opens its receipt for exactly those, and it delivers only to those that the room still allows. So naming can narrow the audience and never widen it. The change is in the sender's page:

| File                                       | What                                                                                                       |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `al-frozen-multicast-audience.ts`          | Takes the confirmed recipients off the message, and the proof that signed the whole list                   |
| `browser-rallar-message-dispatch.ts`       | Decides whether a hand-over is narrowed, and builds the server's copy                                      |
| `is-rallar-server-ws-live-only-message.ts` | Tells whether the server sends a topic live and stores nothing                                             |
| `compute-al-delivery-lifecycle.ts`         | Joins both receipts at the end: who confirmed over RTC stays confirmed beside those the server answers for |

That is about 85 lines added and 10 removed, comments included. It adds no timer, stored row, control message or setting. It is slightly more complex than today's way.

## What it saves

**On a live topic it sends far fewer server copies at every size, and nothing was lost or given twice.** Today against Today, narrowed:

| Room            | Server copies a message | Fall | Told undelivered though all had it | Pairs missed | Given twice |
| --------------- | ----------------------- | ---- | ---------------------------------- | ------------ | ----------- |
| 7 pages         | 0.24 and 0.10           | 57 % | 51 and 0                           | 0 and 0      | 0 and 0     |
| 15 pages        | 1.03 and 0.19           | 81 % | 90 and 0                           | 0 and 0      | 0 and 0     |
| 30 pages        | 3.08 and 0.26           | 92 % | 13 and 0                           | 0 and 0      | 0 and 0     |
| 7 pages on poor | 4.10 and 3.05           | 26 % | 51 and 16                          | 0 and 0      | 0 and 0     |

Every round points the same way (p = 0.008 to 0.016, the lowest that 6 or 7 rounds can give). Every room passes the mark that was set before the runs.

**Where these figures hold:** a live topic, messages of 200 bytes that live 30 s, pages that leave for good, one machine, and a test server that keeps its database in its own process.

- **A page that has the message is not asked again.** Under Today the server asks every page to confirm again. When a page that had confirmed over RTC has left by then, the sender is told `expired`,
  though every page had the message. With the narrowed copy that kind did not occur.
- **No page that was left out lacked the message.** Over all runs of the main cells and the overloaded room, about 59,700 recipients were left out because they had confirmed. None of those that stayed was without the message.
- **On poor it saves least,** since there most pages have not confirmed when the RTC leg ends.

## What it does not do

- **Delivery does not get faster.** No difference in delivery time was shown, neither better nor worse. The missing pages get the server's copy at the same moment as today.
- **It does not reach 99.9 % of the pairs within 3 s, and Today does not either.** On the good network Today brings 99.45 to 99.74 % in time.
- **It saves nothing on a stored topic or for a stored send,** and today's false `expired` stays there: 108 in 338 hand-overs at 7 pages.
- **It saves nothing for a message that RTC refuses at once.** At 7 pages these were 46 and 53 messages, beside 110 and 90 hand-overs after RTC.
- **A page that confirms and closes before its application had the message is not helped.** A page confirms when it admits a message
  ([limits](../../docs/rallar-alm-limits.md)). The whole-room copy does not help it either: the page reads it as a duplicate and only confirms again.

## On `main` of 2026-12-27

**The narrowed copy passes the marks set before the runs on today's code too.** This branch now holds that `main`. The runs of 7 and 15 pages were done again, 10 and 7 counted rounds. Today against Today, narrowed:

| Count                                             | 7 pages         | 15 pages        |
| ------------------------------------------------- | --------------- | --------------- |
| Server copies a message                           | 0.27 and 0.09   | 0.94 and 0.16   |
| Fall, p by round                                  | 68 %, 0.001     | 83 %, 0.008     |
| Told undelivered though all had it                | 67 and 0        | 78 and 0        |
| Told `acknowledged` though a counted pair missed  | 0 and 0         | 0 and 0         |
| Pairs missed                                      | 0 and 0         | 0 and 0         |
| Given twice                                       | 0 and 0         | 0 and 0         |
| Pairs later than 3 s, and the same later than 5 s | 109 and 108     | 177 and 198     |
| Counted pairs                                     | 25,229 / 25,243 | 44,085 / 44,167 |

More late pairs were not shown at either size (p = 0.51 and 0.13). Half of the leavers closed their tab and half crashed; the counts for each are in the appendix.

**A hand-over can now happen while a copy still waits for its link.** Since #1399 the sender's page keeps its own copy for a neighbour whose link is still opening, and asks again every 4 s. After three such refusals the message goes to the server. That is after about 4 s when
three or more neighbours are late, and after about 12 s with one, unless the RTC leg ends before. **The waiting copy then never leaves:** the page ends the RTC work before it gives the message to the server. If a copy had left already and
both arrive, the page that gets them drops the second, in either order, also when the server's copy names fewer pages. Tests show all of this. No browser run looked for this case.

## When connections drop and come back

**The narrowed copy is better here too, by the marks set before the runs.** 7 pages on a live topic. Every 17 s one page loses its connections for 4 to 13 s and comes back. 14 rounds, none void:

| Count                                                   | Today  | Today, narrowed | p by round |
| ------------------------------------------------------- | ------ | --------------- | ---------- |
| Server copies, all messages                             | 11,266 | 5,019           | 0.0001     |
| Messages handed over after RTC                          | 1,702  | 1,670           | not shown  |
| Of them: told undelivered though all had it             | 108    | 22              | 0.0001     |
| Of them: told `acknowledged` though a page never got it | 0      | 0               |            |
| Of them: pairs never delivered                          | 876    | 821             | not shown  |
| Of these pairs: the page itself was not cut off         | 2      | 1               | not shown  |
| Any message given twice                                 | 0      | 0               |            |

- **Server copies fall by 55 %,** and they fall in each of the 14 rounds.
- **The false `expired` falls from 108 to 22.** 82 of the 108 came from asking pages again that had confirmed already. With the narrowed copy that did not occur.
- **Neither way brings the lost pairs back.** About half of the messages handed over after RTC never reached the page that was cut off. In nine of ten such pairs that page had no open WebSocket at the hand-over, and a live topic stores nothing for
  later. The sender was told the truth: `expired`.

**Every page got messages again after every drop,** 140 of 140, after 0.5 to 5.5 s. The others listed it again within 4.7 s, and at the end it had the same room list and layout number as they. In the stored-topic trial a page never got a message again after 6 of 140 drops (2 under Today, 4 narrowed). That
**did not come up here, so there is no run of it to show, and its cause is not known.** Those runs kept no room lists, and their server was full much of the time, which this one was not. So this does not show that the fault is gone.

**One thing about today's way, in both arms:** when RTC refuses a message at once just as a page is cut off, the sender can be told `acknowledged` though that page never got it: 6 times under Today and 3 narrowed, in 349 and 366 such messages. In all nine
the server's receipt held five recipients, while the sender's room list still had six. The message itself names nobody: when RTC refuses it, the server gets it as it was before RTC fixed its list. The server then takes the pages that are in the room at that moment,
and the page that was cut off is already out. So `acknowledged` means that every page in the room at that moment confirmed. A message handed over after RTC carries its list, so there the page is reported as missing.
**[The limits](../../docs/rallar-alm-limits.md) state this already** (D1221, "A member that loses its API connection is out of the room until it is back"), but for `rtc` and `ws` and hop-ordered sends, and as "Not run on `rtc-with-ws-fallback`". These nine are that case, without
hop order. Nothing was changed for it.

## One overloaded page

A room of 10 pages in which one page runs 8 times slower for about 20 s, six rounds. **The pages other than the slow one lost messages in 5 of 6 rounds under Today, 16 to 268 pairs a round, and in none with the narrowed copy**
(p = 0.03 over six rounds; 0.06 over the five that started alike). No mark was set for this figure before the runs. The slow page itself lost 80 to 210 messages in every run, and nothing here helps it.
The figures fit messages that ran out of time in the server's queue. The dropped copies themselves were not counted. A server with its database in another process may stay clear of this; that was not run.

## Why stored topics keep the whole room

On a stored topic a narrowed copy can end `expired` where today's ends `acknowledged`. This happens when each missing page is noted as outside. Then nobody has confirmed to the server, and by rule such a
receipt stays open to its deadline. With the whole room named, the other pages confirm again and complete it. Tests with the server's own code show both ends.

A trial of narrowing there too gave this end in 149 of 3,702 hand-overs after RTC, against 5 of 4,160 under Today. It was mostly true: in 147 of the 149 a page never got the message. But it differs from what today tells the sender. So stored topics keep the whole room.

**Whether narrowing there would tell the truth more often is not shown.** Over all messages it did, 748 wrong ends against 1,041. But 222 of those 293 fewer are messages that RTC refused at once, which both ways send to the whole room. Of the messages handed over after RTC, 425 against 496 ended
wrong, which is within chance (p = 0.31). The test server was also full in nearly every round of Today, so the lost pairs of that trial (9,540 against 5,198) are **no evidence for either way**.

To narrow stored topics too, the server would have to know that others have confirmed. That changes a contract. The sender cannot repair it alone: the server's answer reaches it only after the message has ended.

## The one gap

**The sender's page reads the server's topic policy once, when it connects. If the server is restarted with a topic changed from live to stored, a page that stays open still takes it for live, also after its WebSocket reopens.**

- **What goes wrong:** the copy is narrowed on a topic that is now stored. If each missing page is then noted as outside, the sender is told `expired` where today it is told `acknowledged`.
- **What does not:** no message is lost or given twice by it.
- **When it ends:** when the page connects anew, for example by a reload.
- **How it is known:** from reading the code. A test shows the wrong end once the page's policy is out of date. No run changed the policy of a running server. Other checks of the page have the same gap today.

## What was not run

- **In a browser:** sends that the page stores, a page that dies in the middle of a hand-over, edge-ordered channels, a stored topic above 7 pages, connections that drop above 7 pages, more than 30 pages, and a server whose policy changes.
- **On other set-ups:** any hosted run, and a server with PostgreSQL beside it.
- **Suites:** the ALM conformance lane's `full` scope, the Bun suites and the PostgreSQL suites. On the merged code the bundle check, the direct-write check, the format check and the type checks passed, and of the unit suites of `shared` and `shared-web` 32,007 tests passed and 3 failed.
- **The three that fail** are of #1399 ("gives the neighbour one copy of a … message, however often it was tried again before"), and **they come from the one resend that this branch still carries, not from the narrowing.** They open the late link after 5 s. With one resend the RTC leg has ended at 4 s by then, so nothing
  goes over that link any more. With today's three resends the file passes. The measured arms here all had three. Whoever takes the narrowing alone does not meet this; one resend, though, would give up part of what #1399 gained.
- **On `main` of 2026-12-27:** rooms of 30 pages, the poor network, dropping connections, the overloaded page and stored topics. Their figures are from the code before it.
- **The style check over the changed range** did not finish. The style and format checks of the changed files passed.

## How it fits the plan

[The plan](alm-edge-reliable-rtc.md) asks for "the WebSocket fallback, for the missing recipients only" and wants the same hand-over in every candidate. This is that part, on today's receipts.

| Part                                | In the later design with a ledger at the two ends                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| The copy for the missing recipients | Stays. The ledger then says who confirmed                                                   |
| Joining both receipts               | Stays in some form for as long as the server keeps its own receipt                          |
| Whole room for hop-ordered messages | Goes, if hop order leaves RTC                                                               |
| Whole room for stored sends         | To be carried or solved: half of the plan's scope is `local-checkpoint`                     |
| Whole room for stored topics        | A limit of today's server receipt and no part of the design. It goes when that receipt does |

The [per-recipient fallback](alm-per-recipient-fallback.md) of 2026-12-08 has the same idea for `live` channels, which ask for no receipt. The code may be shared only in part: that plan narrows a room broadcast by the hops that RTC refused, and
must name the whole room when a refused hop passes messages on to others.

**Noted, not built:**

1. Let the server take RTC signalling before room messages. In the overloaded room it waited behind them. That concerns today's way, whatever becomes of the hand-over.
2. Tell the server that others have confirmed. Needed only to narrow stored topics too.
3. Make no hand-over when the only missing pages have left. At 7 and 15 pages 24 to 42 % of the hand-overs lacked nobody else, at 30 pages 46 to 83 %. Narrowed they cost no copy, but still one message to the server and an `expired` after 30 s.
4. Try the hand-over at the first missed deadline again, narrowed. It is the only setting tried so far that could bring the late pairs under 3 s.
5. Name one confirmed page beside the missing ones on a stored topic, so that the receipt can complete as today.

---

# Appendix

## Arms, settings and marks

| Arm             | Resends over RTC | The server's copy names           |
| --------------- | ---------------- | --------------------------------- |
| Today           | 3, so 8 s        | The whole room                    |
| Early           | 1, so 4 s        | The whole room                    |
| Today, narrowed | 3                | The pages that have not confirmed |
| Early, narrowed | 1                | The pages that have not confirmed |

Whether to use three resends or one is a separate question; the [earlier comparison](alm-edge-reliable-rtc-early-handover.md) is about that. All arms of a round use the same seed, 1000 and the round, in an order that turns from round to round. Marks,
seeds and rounds were committed before each counted run.

| Part                                      | Room and pace                                                                                           | Rounds                 | The rule in the narrowed arm                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------- |
| Main cells                                | 7 pages, 1 s; 15 pages, 2.5 s; 30 pages, 45 s; 7 pages on poor, 4 s; a page leaves or joins every 6.5 s | 610 to 645             | Without the exceptions for stored topics and sends   |
| One overloaded page                       | 10 pages, 1.5 s, nobody leaves                                                                          | 701 to 706             | The same                                             |
| Stored topic, pages leave                 | 7 pages, 1 s, a page leaves or joins every 6.5 s                                                        | 720 to 731             | The same                                             |
| Stored topic, connections drop            | 7 pages, 1 s                                                                                            | 770 to 783             | The exception for stored topics taken out on purpose |
| Live topic, connections drop              | 7 pages, 1.5 s                                                                                          | 790 to 803             | As built                                             |
| Main cells again, on `main` of 2026-12-27 | 7 pages, 1 s; 15 pages, 2.5 s; a page leaves or joins every 6.5 s                                       | 810 to 819, 820 to 827 | As built                                             |

The pace is one message a page in that time. Every run sends for 90 s and then waits 32 s. The later exceptions change nothing on a live topic without stored sends, which the first two parts use. On a stored topic the rule as built sends what Today sends: two rounds (740, 741) gave 158 and 165 server copies against 163 and 139.

A round is void when the machine was busier than 90 %. Only 627 was. In the last part it is void also when the server used more than 80 % of a processor.

**Marks of the main cells.** Server copies a message fall by at least 50 % at 7 pages, 60 % at 15 and 30, and 20 % on poor, at p ≤ 0.05 in the one-sided test by round. Against that nothing may be missed or given twice more often, no delivery may be slower beyond chance, and no sender may be told that a page
confirmed that never had the message.

**The maintainer's marks for the slower tail,** Early, narrowed against Today: a better 99th percentile on good was missed at 15 and 30 pages, and 99.9 % within 3 s was missed at every size, by Today as well.

| Good network               | 7 pages         | 15 pages        | 30 pages        |
| -------------------------- | --------------- | --------------- | --------------- |
| 99th percentile, ms        | 2,064 and 2,040 | 2,120 and 2,131 | 1,930 and 2,107 |
| Within 3 s, % of the pairs | 99.54 and 99.60 | 99.45 and 99.53 | 99.74 and 99.70 |

## The main cells in full

The ranges are what 95 % of redraws of the rounds give.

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

| The mark                                   | 7 pages     | 15 pages    | 30 pages    | Poor        |
| ------------------------------------------ | ----------- | ----------- | ----------- | ----------- |
| Copies fall by at least                    | 50 %        | 60 %        | 60 %        | 20 %        |
| Three resends: fall, p                     | 57 %, 0.016 | 81 %, 0.008 | 92 %, 0.016 | 26 %, 0.016 |
| One resend: fall, p                        | 63 %, 0.016 | 82 %, 0.008 | 93 %, 0.016 | 32 %, 0.016 |
| One resend narrowed against Today: fall, p | 58 %, 0.016 | 81 %, 0.008 | 91 %, 0.016 | 25 %, 0.016 |

**In every arm and room** no pair was missed, no message was given twice, and none ended `acknowledged` that a counted pair missed. In 0 to 15 cases an arm the record of a page lacks a message that it confirmed. All of those pages left within 0.4 s of the send, and their
record was read just before they closed.

Each arm's count for Today, Early, Today narrowed and Early narrowed, in that order:

| Room            | Hand-overs after RTC | All missing pages had left by then | The last missing page left within 1 s after it |
| --------------- | -------------------- | ---------------------------------- | ---------------------------------------------- |
| 7 pages         | 110, 116, 90, 114    | 45, 28, 36, 32                     | 0, 10, 0, 6                                    |
| 15 pages        | 252, 264, 242, 250   | 88, 111, 89, 83                    | 0, 2, 0, 2                                     |
| 30 pages        | 37, 46, 29, 52       | 21, 21, 24, 25                     | 0, 0, 0, 0                                     |
| 7 pages on poor | 612, 676, 635, 639   | 3, 2, 7, 6                         | 0, 0, 0, 0                                     |

## The overloaded room in full

| The other pages' pairs                     | Today                   | Early                 | Early again           | Today, narrowed       | Early, narrowed      |
| ------------------------------------------ | ----------------------- | --------------------- | --------------------- | --------------------- | -------------------- |
| Never delivered, by round 701 to 706       | 16, 90, 112, 268, 0, 29 | 13, 135, 130, 0, 7, 9 | 52, 2, 0, 8, 5, 18    | 0 in all six          | 0 in all six         |
| Later than 3 s after the freeing, %        | 75, 82, 71, 81, 97, 74  | 52, 50, 74, 3, 60, 32 | 53, 47, 0, 65, 61, 31 | 62, 87, 0, 68, 18, 79 | 58, 55, 0, 0, 22, 43 |
| Server's queue, longest wait of a batch, s | 15 to 21                | 24 to 26              | 24 to 29              | 3 to 18               | 1 to 17              |
| The same, 95th percentile, s               | 0.4 to 10.8             | 1.9 to 15.8           | 4.5 to 18.8           | 0.0 to 0.8            | 0.0 to 1.1           |

In round 702 the runs did not start alike: the slow page was on the way of a share of the pairs that differed by 0.17, and the limit was 0.15. The mark was the share of late pairs, and **no gain in it was shown**: the narrowed arms were late less often in three or four of the five rounds, but two runs of the same arm on one seed differ
by up to 74 points. The longest waits of the narrowed arms, 17.5 and 18.1 s, come close to the 22 s that a handed-over message has left. With more pages or a longer slow stretch they might lose messages too.

## Stored topics in full

| 7 pages, pages leave for good, 12 rounds | Today               | Today, narrowed     |
| ---------------------------------------- | ------------------- | ------------------- |
| Hand-overs after RTC                     | 338                 | 329                 |
| Told undelivered though all had it       | 108                 | 0                   |
| `expired` with each missing page outside | 0                   | 0                   |
| Missed, given twice                      | 0, 0                | 0, 0                |
| Server copies a message                  | 0.36 (0.29 to 0.42) | 0.15 (0.13 to 0.18) |

Connections that drop, 14 rounds, narrowed on the stored topic as well. **The lost pairs and the server copies of this table are no evidence:** the server was full (105 to 109 % of a processor) from 30 s on in nearly every round of Today.

| Count, by message                                | Today  | Narrowed everywhere | p by round |
| ------------------------------------------------ | ------ | ------------------- | ---------- |
| Handed over after RTC                            | 4,160  | 3,702               | 0.18       |
| `expired` or `failed`, each missing page outside | 5      | 149                 | 0.0001     |
| Of them: a page never got it                     | 1      | 147                 |            |
| Told wrong, either way                           | 496    | 425                 | 0.31       |
| Refused at once, the whole room in both          | 2,558  | 1,328               | 0.0002     |
| `expired` or `failed`, each missing page outside | 3      | 11                  |            |
| Told wrong, either way                           | 545    | 323                 | 0.002      |
| Pairs never delivered, all messages              | 9,540  | 5,198               | see above  |
| Server copies                                    | 26,415 | 13,956              | see above  |

## Connections that drop on the live topic, in full

| Drop     | RTC packets lost for | WebSocket closed for  | What it stands for                                                                        |
| -------- | -------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `fading` | 13 s                 | The last 4 s of these | A wireless network that fades, where UDP fails first, until the device changes to another |
| `short`  | 4 s                  | The same 4 s          | A change of network                                                                       |
| `long`   | 10 s                 | The same 10 s         | A lift or a tunnel                                                                        |

**Settings and marks, set before the counted runs.** Rounds 790 to 803, seeds 1790 to 1803. The arms are Today and Today narrowed, with the rule as built. 7 pages, one message a page
every 1.5 s for 90 s, then 32 s of waiting, good network, nobody joins or leaves. Every 17 s one page but the first loses its connections, in this order: fading, short, fading, long, fading. About two in three of them cut their page off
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
- **Beside the marks:** after each drop, whether the page gets a message again, and how it and the others list the room and its layout. In the stored-topic trial a page never got a message again after 2 of 70 drops under Today and 4 of 70 narrowed. It is a look, not a test.

**Load.** The server used 49 to 62 % of a processor under Today and 47 to 56 % narrowed while the room was sending, and at most 74 % in any 30 s. The machine was at most 55 % busy.

**All counts,** messages unless the row says otherwise. p is one-sided by round: that Today has more, and that it has fewer.

| Count                                              | Today | Today, narrowed | p, more / fewer |
| -------------------------------------------------- | ----- | --------------- | --------------- |
| **Handed over after RTC**                          | 1,702 | 1,670           | 0.33 / 0.68     |
| A missing page was in a fading drop                | 1,062 | 1,039           | 0.25 / 0.77     |
| A missing page was in another drop                 | 34    | 30              | 0.45 / 0.63     |
| The sender was cut off within a second of the send | 7     | 5               | 0.25 / 1        |
| `acknowledged`, a page never got it                | 0     | 0               |                 |
| Undelivered, all had it                            | 108   | 22              | 0.0001 / 1      |
| Of them: a page that had confirmed was asked again | 82    | 0               | 0.0001 / 1      |
| Pairs never delivered                              | 876   | 821             | 0.13 / 0.88     |
| Of them: the page itself was not cut off           | 2     | 1               | 0.50 / 0.75     |
| **Refused at once, the whole room in both**        | 349   | 366             | 0.84 / 0.19     |
| `acknowledged`, a page never got it                | 6     | 3               | 0.25 / 0.94     |
| Undelivered, all had it                            | 1     | 2               | 1 / 0.50        |
| Pairs never delivered                              | 15    | 7               | 0.047 / 0.99    |
| **Over RTC alone**                                 | 3,829 | 3,844           | 0.57 / 0.44     |
| Told wrong, or a page never got it                 | 0     | 0               |                 |
| The sender was cut off within a second of the send | 32    | 35              | 0.94 / 0.25     |
| **Server copies a message,** all messages          | 1.92  | 0.85            | 0.0001 / 1      |

- The lost pairs among the messages refused at once differ by 15 against 7. Both arms send these in the same way, so the rule cannot be the cause.
- Few senders were cut off just after a send whose message then had to be handed over: 7 and 5. None of these was told wrong, but that is too few to say more.
- **Where the lost pairs come from.** Counted by whether the missing page had an open WebSocket at the hand-over, looked at every half second: without one 786 of 817 pairs were lost under Today and 754 of 777 narrowed; with one 79 of 924 and 63 of 903. Most of the latter were still in their drop.

## On `main` of 2026-12-27, in full

**Settings and marks, set before the counted runs.** The code is this branch with `claude/awesome-curie-x5qofp` merged, which holds `main` of 2026-12-27. 7 pages at one message a page a second, 10 rounds (810 to 819), and 15 pages at one every 2.5 s, 8 rounds (820 to 827).
The seeds are 1000 and the round. The other settings are those of the main cells: a page leaves or joins every 6.5 s, every run sends for 90 s and waits 32 s, good network, live topic. The arms are Today and Today, narrowed. Round 809 is a pilot and is not counted.

**How pages leave.** By turns one closes its tab, as a user does, and the next one crashes. The seed says which comes first. A closed tab hears `pagehide`, a crashed one hears nothing; the server finds its socket closed either way. In the earlier cells the browser context was closed.
A message counts as near a leave when that leave is the nearest one within 6.5 s of its send.

- **Better:** server copies a message fall by at least 50 % at 7 pages and 60 % at 15, at p ≤ 0.05 in the one-sided test by round.
- **Worse:** more pairs missed, more pairs later than 3 s or 5 s, more messages told `acknowledged` though a page missed them, or more told undelivered though all had them, each at p ≤ 0.05. Any message given twice is worse too.
- A difference that chance can explain is called "not shown", and never "equal". A round is void for both arms when the machine was busier than 90 % in either, and is not replaced.
- **Beside the marks, and no test:** the counts near a closed tab and near a crash, and Today against Today before `main`. The latter are other seeds, another day and another way of leaving, so a difference there cannot be put down to `main` alone.

**Load.** One round of 15 pages, 826, is void: the machine was 90.3 % busy in the narrowed arm. In the counted ones it was 40 % busy at 7 pages in both arms, and 84 % under Today and 81 % narrowed at 15. The server used 40 and 39 % of a processor at 7 pages, 50 and 45 % at 15.

| 7 pages, 10 rounds                    | Today               | Today, narrowed     | p, more / fewer |
| ------------------------------------- | ------------------- | ------------------- | --------------- |
| Server copies a message               | 0.27 (0.23 to 0.30) | 0.09 (0.07 to 0.10) | 0.001 / 1       |
| Server's bytes received a message     | 505                 | 216                 | 0.001 / 1       |
| Later than 3 s, and later than 5 s    | 109                 | 108                 | 0.49 / 0.51     |
| 99th percentile, slowest, ms          | 2,056, 8,224        | 2,052, 8,263        |                 |
| Messages                              | 5,716               | 5,718               |                 |
| Handed over after RTC                 | 225                 | 214                 |                 |
| Refused at once                       | 71                  | 67                  |                 |
| Told undelivered though all had it    | 67                  | 0                   | 0.001 / 1       |
| Told confirmed, no record of the page | 12                  | 17                  | 0.83 / 0.20     |

| 15 pages, 7 rounds                    | Today               | Today, narrowed     | p, more / fewer |
| ------------------------------------- | ------------------- | ------------------- | --------------- |
| Server copies a message               | 0.94 (0.79 to 1.07) | 0.16 (0.13 to 0.19) | 0.008 / 1       |
| Server's bytes received a message     | 1,856               | 399                 | 0.008 / 1       |
| Later than 3 s, and later than 5 s    | 177                 | 198                 | 0.88 / 0.13     |
| 99th percentile, slowest, ms          | 2,077, 8,798        | 2,098, 8,563        |                 |
| Messages                              | 3,593               | 3,600               |                 |
| Handed over after RTC                 | 230                 | 239                 |                 |
| Refused at once                       | 29                  | 24                  |                 |
| Told undelivered though all had it    | 78                  | 0                   | 0.008 / 1       |
| Told confirmed, no record of the page | 6                   | 17                  | 0.98 / 0.03     |

p is one-sided by round: that Today has more, and that it has fewer.

**The last row looks worse at 15 pages, and had no mark.** It counts pages that the sender was told had confirmed, but whose record lacks the message. Every one of them left within 0.15 s of the send, and their record was read just before they closed. So the
page may have got the message after that, or confirmed it and closed before its application had it; the runs cannot tell which. **It is not that more pages lack the message.** Among the messages handed over after RTC, 9 such pages had confirmed over RTC under Today and 10 narrowed. Under Today the
server asks them again, they are gone, and the message does not end `acknowledged`. Narrowed, the confirmation over RTC stands. At 7 pages these are 2 and 4.

**By the way of leaving,** messages sent within 6.5 s of a leave. No test, Today and Today, narrowed:

| Count                              | 7, closed tab | 7, crash     | 15, closed tab | 15, crash    |
| ---------------------------------- | ------------- | ------------ | -------------- | ------------ |
| Leaves                             | 35 and 35     | 35 and 35    | 24 and 24      | 25 and 25    |
| Messages                           | 2,444, 2,445  | 2,446, 2,445 | 1,606, 1,602   | 1,635, 1,636 |
| Handed over                        | 145 and 141   | 142 and 133  | 132 and 109    | 124 and 152  |
| Pairs later than 3 s               | 50 and 56     | 59 and 52    | 94 and 61      | 83 and 137   |
| Told undelivered though all had it | 35 and 0      | 32 and 0     | 34 and 0       | 44 and 0     |
| Pairs missed                       | 0 and 0       | 0 and 0      | 0 and 0        | 0 and 0      |

At 15 pages the late pairs go opposite ways, fewer near a closed tab and more near a crash. No mark was set for either, and together no difference was shown.

**Today, before and on this `main`.** Other seeds, another day and another way of leaving, so a difference cannot be put down to `main` alone, and no test was made:

| Today                                               | 7 pages, before | 7 pages, now | 15 pages, before | 15 pages, now |
| --------------------------------------------------- | --------------- | ------------ | ---------------- | ------------- |
| Counted rounds                                      | 6               | 10           | 7                | 7             |
| Server copies a message                             | 0.24            | 0.27         | 1.03             | 0.94          |
| Handed over after RTC, of 100 messages              | 3.2             | 3.9          | 7.0              | 6.4           |
| Refused at once, of 100 messages                    | 1.3             | 1.2          | 0.9              | 0.8           |
| Later than 3 s, of 10,000 pairs                     | 46              | 43           | 55               | 40            |
| Told undelivered though all had it, of 100 messages | 1.5             | 1.2          | 2.5              | 2.2           |
| Pairs missed, given twice                           | 0, 0            | 0, 0         | 0, 0             | 0, 0          |

Hand-overs did not clearly become more frequent with #1399: slightly more at 7 pages, slightly fewer at 15.

**The ALM conformance lane.** The `smoke` scope on the in-memory API passed over all three carriers, on this branch and on `claude/awesome-curie-x5qofp` at `7f80ea38`: 3 families passed and 4 skipped for each carrier, since four families have no cells in this scope. It ran on Chromium
build 1243, not on the pinned 1254, which is not installed here. This branch's own code resends once and not three times, so the lane tested that together with the narrowing.

## Who checked what

- An agent that saw the arms as letters only recomputed the main cells and the overloaded room from the stored runs with scripts of its own, and found the same falls and losses. Nobody recomputed the later parts in that way.
- One agent reviewed the code after its last change and one the fit with the plan. The first found no lost message, no double one and no false end beyond the gap above. Its small findings are fixed, test first. The second corrected
  this page: above all, that the gain in true ends on stored topics does not come from narrowing.
