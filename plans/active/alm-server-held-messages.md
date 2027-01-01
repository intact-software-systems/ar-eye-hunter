# Why a server holds one sender's messages while it delivers others'

Asked by the coordinating session on 2027-01-01, for the edge-reliable RTC plan: in the joint trial's room with one slowed page the server had taken in the messages of all 533 lost pairs and did not get the copies out in time, while newer messages of other senders went out within seconds. **Evidence only.** No product code is changed and nothing here is approved to ship.

## In short

**The server's memory store hands out its waiting messages in key order, and the key begins with the sender's session id.** When more comes in than goes out, senders whose ids sort first go ahead, and those whose ids sort last wait. Nothing is locked, and no failure or retry starts it.

- **Shown small:** [`ws-queue-box-server-inbound-order.test.ts`](../../packages/tests/shared/services/ws-queue-box-server-inbound-order.test.ts) fails on it, marked `it.fails`. Up to 120 newer messages pass an older one.
- **It depends on the pub/sub setting, not on the database.** Servers with `RALLAR_DB_PUBSUB=postgres`, as `prod` and `prod-hardened` have it, read oldest first and do not do this.
- **Under the heaviest load the server never got to 154 messages that it had taken in, and with the order changed to 1.** An overloaded server still loses messages when it reads in order, so this is a part of the losses and not all.

## How the server works a room message off

Read on `main` at e6f0b5ef9.

1. The message is admitted and becomes one row of inbound work, `dispatch:<sender>:<message>`. Here the sender gets "taken in".
2. One worker runs these rows, at most 16 in a batch and one after another. (Messages that ask to be kept, `local-inbox`, have a worker and the database store of their own.) For a room topic that is not kept in the outbox, **running the row is what sends the copies.** There is no second queue behind it.
3. The worker finds its rows page by page: 16 new ones, then the next 16, and after the last page the rows that wait for a retry. Every second read starts again at the first page when new work has come in.
4. "First" is the store's own order, which the queue's contract leaves to each store (`order: 'key'`):

| Store                 | Order of a page         | Used when                                                                         |
| --------------------- | ----------------------- | --------------------------------------------------------------------------------- |
| In memory             | By key, so by sender id | Pub/sub is `local` or `disabled`: every PGlite server, and one server on its own  |
| PostgreSQL and PGlite | Oldest first            | Pub/sub is `postgres`. Else only for messages that ask to be kept (`local-inbox`) |

The key is cut to 35 characters: a few of the sender's id, then a hash. So messages of one sender stay together and are **not in order among themselves** either.

So the fresh reads always favour the front of the alphabet, and a sender at its end waits until the walk comes round. `create-api-v1-runtime.ts` chooses the store; `in-memory-queue-work-index.ts` orders it.

**A failed or waiting first row does not block the ones behind it.** A row that fails waits for its own retry: five short waits, then 1, 2, 4, 8 and 16 s. Rows of the same sender, room or recipient pass it. But rows that wait for a retry are read only after all new ones, so a backlog can hold them longer than their own wait. That was read and not measured: no inbound row was put back for a retry in the rooms run here.

**The rulings.** D671 and D672 found this fault in the outbound queue, and the maintainer ruled that work is read in the order it comes due, in every store, in place of paging in key order. The inbound worker's pages were left as they were, and key order was kept on purpose for cleaning up and for rows in work. D1454 (pauses only when the server fails), D1476 and D1481 (both inside a page) and D1506 in #1624 (which release rules a page downloads) do not touch this order.

## What was measured

**Small, without load or chance.** Twelve senders, 24 rounds, 12 messages in and 8 out in each. How many newer messages passed an older one, at most:

| Store         | Sender `a` | The worst sender |
| ------------- | ---------: | ---------------: |
| In memory     |          7 |              120 |
| PGlite        |          0 |                0 |
| PostgreSQL 16 |          0 |                0 |

**In the trial's room**, way T at c9bb3445f, ten pages, one slowed. One or two processor cores of four were kept busy, to reach the trial's load every time. "In order" is the same code in a scratch copy with only the memory store's page order changed to oldest first. "Never begun" are room messages that the server had taken in and whose row it never ran. "Passed" means that three or more messages came at least 1 s later and were begun at least 1 s earlier. The wait ends when the batch takes the row, and up to 15 others can still go before it.

| Cores kept busy, round | Server   | Never begun | Messages passed by 3 or more newer | Longest wait, s | Lost pairs without the slowed page | Lost pairs with it |
| ---------------------- | -------- | ----------: | ---------------------------------: | --------------: | ---------------------------------: | -----------------: |
| 1, 65302               | As it is |           0 |                                 26 |             9.0 |                                  0 |                 90 |
| 1, 65302               | In order |           0 |                                  0 |             4.6 |                                  0 |                 70 |
| 1, 65303               | As it is |           0 |                                 17 |             9.6 |                                  0 |                  0 |
| 1, 65303               | In order |           0 |                                  0 |             4.9 |                                  0 |                148 |
| 1, 65304               | As it is |           1 |                                107 |            19.8 |                                  8 |                  0 |
| 1, 65304               | In order |           0 |                                  0 |             5.5 |                                  0 |                 78 |
| 2, 65302               | As it is |          72 |                                 62 |            17.9 |                                431 |                123 |
| 2, 65302               | In order |           1 |                                  0 |            15.8 |                                 10 |                197 |
| 2, 65304               | As it is |          82 |                                105 |            19.5 |                                260 |                184 |
| 2, 65304               | In order |           0 |                                  0 |            18.0 |                                 29 |                215 |

An eleventh room, 65303 with no core kept busy, had no wait over 3 s and lost nothing.

- **All 82 never begun in 65304 are of the last seven of eleven senders by id,** and all 72 in 65302 of the last nine.
- **Without the margin of 1 s** 80 to 163 messages of each loaded room as it is were passed, and none in order.
- **Also by their own sender's newer ones:** 16 to 53 messages in each loaded room as it is, none in order.

**In the trial's own six records** ([the extract](https://github.com/intact-software-systems/ar-eye-hunter/tree/claude/alm-resend-wait-trial/plans/active/alm-edge-reliable-rtc-joint-trial/held-messages)): of 454 messages that three or more newer ones passed, **377 are of the half of the senders whose ids sort last**, 77 of the other half. Over 62 senders, place in the alphabet and share of held messages go together (counted with the same margin; rank correlation 0.77; none of 20,000 shuffles reached it). In O-65304 the traced sender p6 has the last id of eleven, and p8, p10 and p11, which went out at once, have the first three.

## Can it happen with PostgreSQL and a server of its own?

- **Not with several servers, or one set up as such** (pub/sub `postgres`), by reading and by the small test. There room messages take the shared store, which reads `order by created_ts`. The small test had a growing backlog in it, and nobody was passed. Such a server was not run with browsers.
- **Yes with one server and pub/sub `disabled`, on PostgreSQL too.** It uses the same memory store. That is read from the code; such a server was not run.
- **It needs a backlog of more than 16 messages.** A server with processors to itself reaches that later. When, is not measured.

## What was ruled out

- **Failures, conflicts and waits for a retry:** no row was put back, in all eleven rooms. Three rows were begun twice, 12.5 to 18.9 s apart, since their first claim of 10 s had run out. That is a result of the load, and three rows do not explain the picture.
- **The outbound queue:** room copies of this trial never enter it.
- **Order numbers:** the trial's messages have none, and every message of the traced sender reached the server.
- **A lock on a sender, room or recipient:** the same rows in another order do not wait.
- **One slow recipient:** it makes the backlog, by more hand-overs. It does not choose who waits.

## What speaks against it, and what stays open

- **The lost pairs cannot be compared run by run.** The ids differ in every run, and with them the slowed page. In two of the five rooms as it is the slowed page had the last id, and in three of the five in order one of the first two. With two cores busy 691 pairs were lost as it is and 39 in order, in two rounds each. That is a strong hint and no proof of size.
- **Oldest first does not save an overloaded server.** When it is 30 s behind, messages end while they wait, whoever sent them. The first load probe showed that on PGlite for the outbound queue: 768 of 4,700 copies were not sent, in order.
- **A second way to lose messages is not touched by the order.** With two cores busy a batch could outlast its claim or the messages' lifetime. 20 to 28 rows a room were begun and never ended, in both orders.
- **Pairs with the slowed page were lost in all five rooms in order, and in three of five as it is.** In four of the five in order, and in none of the others, 14 messages in all were told `acknowledged` though the slowed page's pair had missed them. The trial had that fault of `main` under T in 11 of 20 rounds. Whether the order has a part in it is not known. **A repair would have to look at it.**
- **Browser pages read their inbound work the same way,** in memory and in IndexedDB both by key. That is read only. A page rarely has a backlog, and what it means there was not looked at.
- The extra load is made by idle loops, not by browsers. All of it is one machine.

## What a repair would be, as advice

Read the inbound worker's pages in the order the rows come due, as D671 ruled for the outbound queue. **D671's own `due` page cannot simply be put in.** It gives only the earliest rows and takes no cursor, while the inbound worker needs one to get past rows that wait for an earlier message or a consumer. Sixteen such rows would hide everything behind them. What ran here is due order with a cursor, in the memory store alone. Browser pages use the same worker, so their stores would have to be looked at too, and the point above about the slowed page. It adds no database write. **The maintainer has not been asked.**

## How to repeat it

The test runs with the unit tests. The rooms are the joint trial's own (`claude/alm-resend-wait-trial`, room `slowed`, way T), with a line written by the work queue's port at each claim and release; that patch and the changed order were scratch and are not kept. [The figures of the eleven rooms](alm-server-held-messages.csv) are beside this page.
