# Why a server holds one sender's messages while it delivers others'

Asked by the coordinating session on 2027-01-01, for the edge-reliable RTC plan: in the joint trial's room with one slowed page the server had taken in the messages of all 533 lost pairs and did not get the copies out in time, while newer messages of other senders went out within seconds. **Evidence only.** No product code is changed and nothing here is approved to ship.

## In short

**The server's memory store hands out its waiting messages in key order, and the key begins with the sender's session id.** When more comes in than goes out, senders whose ids sort first go ahead, and those whose ids sort last wait. Nothing is locked, and no failure or retry starts it.

- **Shown small:** [`ws-queue-box-server-inbound-order.test.ts`](../../packages/tests/shared/services/ws-queue-box-server-inbound-order.test.ts) fails on it, marked `it.fails`. Up to 120 newer messages pass an older one.
- **It depends on the pub/sub setting, not on the database.** Servers with `RALLAR_DB_PUBSUB=postgres`, as `prod` and `prod-hardened` have it, read oldest first and do not do this.
- **It decides who loses, and was not shown to decide how much is lost.** With the order changed at the server alone nobody is passed any more, but an overloaded server lost about as many pairs, spread over all senders.

**Corrected on 2027-01-01, after a second series.** This page first said that the order was a part of the losses, 691 pairs against 39. In that series the changed order had also reached the browser pages, which are built from the same checkout. With the server alone changed it was 691 against 574.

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

**In the trial's room**, way T at c9bb3445f, ten pages, one slowed. One or two processor cores of four were kept busy, to reach the trial's load every time. Three forms ran: as it is; with the memory store read oldest first at the server alone; and the same at the server and in the pages, which share the code.

"Never begun" are room messages that the server had taken in and whose row it never ran. "Passed" means that three or more messages came at least 1 s later and were begun at least 1 s earlier. The wait ends when the batch takes the row, and up to 15 others can still go before it.

| Cores kept busy, round | Order                      | Never begun | Passed by 3 or more newer | Longest wait, s | Lost pairs without the slowed page | Lost pairs with it | Wrongly `acknowledged` |
| ---------------------- | -------------------------- | ----------: | ------------------------: | --------------: | ---------------------------------: | -----------------: | ---------------------: |
| 1, 65302               | As it is                   |           0 |                        26 |             9.0 |                                  0 |                 90 |                      0 |
| 1, 65302               | In order, server           |           0 |                         0 |             8.3 |                                 22 |                116 |                      0 |
| 1, 65302               | In order, server and pages |           0 |                         0 |             4.6 |                                  0 |                 70 |                      3 |
| 1, 65303               | As it is                   |           0 |                        17 |             9.6 |                                  0 |                  0 |                      0 |
| 1, 65303               | In order, server           |           0 |                         0 |             9.4 |                                  4 |                197 |                      2 |
| 1, 65303               | In order, server and pages |           0 |                         0 |             4.9 |                                  0 |                148 |                      6 |
| 1, 65304               | As it is                   |           1 |                       107 |            19.8 |                                  8 |                  0 |                      0 |
| 1, 65304               | In order, server           |           0 |                         0 |             9.8 |                                  0 |                 88 |                      0 |
| 1, 65304               | In order, server and pages |           0 |                         0 |             5.5 |                                  0 |                 78 |                      3 |
| 2, 65302               | As it is                   |          72 |                        62 |            17.9 |                                431 |                123 |                      0 |
| 2, 65302               | In order, server           |          20 |                         0 |            14.9 |                                119 |                181 |                      9 |
| 2, 65302               | In order, server and pages |           1 |                         0 |            15.8 |                                 10 |                197 |                      0 |
| 2, 65304               | As it is                   |          82 |                       105 |            19.5 |                                260 |                184 |                      0 |
| 2, 65304               | In order, server           |          18 |                         0 |            16.1 |                                455 |                281 |                      1 |
| 2, 65304               | In order, server and pages |           0 |                         0 |            18.0 |                                 29 |                215 |                      2 |

A sixteenth room, 65303 as it is with no core kept busy, had no wait over 3 s and lost nothing.

- **Nobody is passed once the server reads in order,** in all ten rooms, with or without the margin of 1 s. As it is, 80 to 163 messages of each loaded room were passed without that margin, and 16 to 53 by a newer one of their own sender.
- **Who is never begun changes:** as it is, all 82 in 65304 are of the last seven of eleven senders by id, and all 72 in 65302 of the last nine. In order at the server the 20 and 18 are spread over the whole list.
- **The losses do not go with it.** With two cores busy 691 pairs as it is, 574 with the server alone in order, 39 with the pages in order as well.

**In the trial's own six records** ([the extract](https://github.com/intact-software-systems/ar-eye-hunter/tree/claude/alm-resend-wait-trial/plans/active/alm-edge-reliable-rtc-joint-trial/held-messages)): of 454 messages that three or more newer ones passed, **377 are of the half of the senders whose ids sort last**, 77 of the other half. Over 62 senders, place in the alphabet and share of held messages go together (counted with the same margin; rank correlation 0.77; none of 20,000 shuffles reached it). In O-65304 the traced sender p6 has the last id of eleven, and p8, p10 and p11, which went out at once, have the first three.

## Can it happen with PostgreSQL and a server of its own?

- **Not with several servers, or one set up as such** (pub/sub `postgres`), by reading and by the small test. There room messages take the shared store, which reads `order by created_ts`. The small test had a growing backlog in it, and nobody was passed. Such a server was not run with browsers.
- **Yes with one server and pub/sub `disabled`, on PostgreSQL too.** It uses the same memory store. That is read from the code; such a server was not run.
- **It needs a backlog of more than 16 messages.** A server with processors to itself reaches that later. When, is not measured.

## What was ruled out

- **Failures, conflicts and waits for a retry:** no row was put back, in the eleven rooms of the first series. Three rows were begun twice there, 12.5 to 18.9 s apart, since their first claim of 10 s had run out. That is a result of the load, and three rows do not explain the picture.
- **The outbound queue:** room copies of this trial never enter it.
- **Order numbers:** the trial's messages have none, and every message of the traced sender reached the server.
- **A lock on a sender, room or recipient:** the same rows in another order do not wait.
- **One slow recipient:** it makes the backlog, by more hand-overs. It does not choose who waits.

## What speaks against it, and what stays open

- **The lost pairs cannot be compared run by run.** The ids differ in every run, and with them the slowed page. The load moves too: the machine was 91 to 93 % busy in the single-core rooms of the second series, 88 to 91 % in the first.
- **Why the two rooms with the pages in order lost so few is not known.** It is two rooms. The pages read their inbound work in key order as well, so it may be a finding about the pages, or chance. It was not looked at.
- **Oldest first does not save an overloaded server.** When it is 30 s behind, messages end while they wait, whoever sent them. The first load probe showed that on PGlite for the outbound queue: 768 of 4,700 copies were not sent, in order.
- **A second way to lose messages is not touched by the order.** With two cores busy a batch could outlast its claim or the messages' lifetime. 20 to 38 rows a room were begun and never ended, in all three forms.
- **With the order changed the slowed page's pairs bring wrong `acknowledged`, and as it is they brought none.** 14 messages in four of five rooms with the server and the pages in order, 12 in three of five with the server alone, none in six rooms as it is. So it does not come from the pages. The trial had that fault of `main` under T in 11 of 20 rounds, so it is not new. Whether the order makes it more frequent is not known. **A repair would have to look at it.**
- **Browser pages read their inbound work the same way,** in memory and in IndexedDB both by key. That is read only. A page rarely has a backlog, and what it means there was not looked at.
- The extra load is made by idle loops, not by browsers. All of it is one machine.

## Do the browser pages do the same, and does it matter? What is run

Asked by the coordinating session on 2027-01-01, as pages run in production and the server's memory store does not. **Written and committed before the first of these rooms.**

- **Rooms:** way T at c9bb3445f, ten pages, one slowed, two of four processor cores kept busy, as in the rows with two cores above. Five as it is and five with the memory store of the **pages alone** read oldest first, in turn, on rounds 65302 to 65306.
- **What decides:** the lost pairs without the slowed page, room by room. The ids differ in every run, so the rooms are not compared in pairs. **The order in the pages matters** when the five rooms with it lost less by a one-sided rank test at 5 %, and half or less in the mean. Else it is not shown.
- **Told beside it:** lost pairs with the slowed page, wrong `acknowledged`, pairs later than 3 and 8 s, and how long the pages' own rows waited.
- The rooms above are not counted again.

## What a repair would be, as advice

Read the inbound worker's pages in the order the rows come due, as D671 ruled for the outbound queue. **D671's own `due` page cannot simply be put in.** It gives only the earliest rows and takes no cursor, while the inbound worker needs one to get past rows that wait for an earlier message or a consumer. Sixteen such rows would hide everything behind them. What ran here is due order with a cursor, in the memory store alone. **It would make the server fair. That it would lose less was not shown.** Browser pages use the same worker, so their stores would have to be looked at too, and the point above about the slowed page. It adds no database write. **The maintainer has not been asked.**

## How to repeat it

The test runs with the unit tests. The rooms are the joint trial's own (`claude/alm-resend-wait-trial`, room `slowed`, way T), with a line written by the work queue's port at each claim and release, which is scratch and not kept. [`alm-server-held-messages-order.patch`](alm-server-held-messages-order.patch) is the order at the server alone, **for measurement only**: `git apply` it at the root. It fits c9bb3445f and `main` at 3393a5016. It sorts all waiting rows on every read, and two tests in `queuebox-work-page.test.ts` that pin key order fail with it. [The figures of the sixteen rooms](alm-server-held-messages.csv) are beside this page.
