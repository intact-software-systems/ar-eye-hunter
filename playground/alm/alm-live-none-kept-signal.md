# Telling a sender that a player keeps none of its live values: rules

Written on 2026-12-26, before anything was built. The maintainer chose "A: Build and measure" (D1432). It follows the
live lifetime trial (D1383, `alm-live-lifetime-trial.md`), section 7. Nothing merges before the maintainer has seen the numbers.

**Sections 1 to 3 describe the first form, with one sender a report.** Section 8 replaced that: a report now names one channel and up to 256 of its senders, each with its own `lateByMs`, its `msgId` is its own, and the server hands each named sender a report that names it alone.
The points on turns, on what the NACK is about and on the 199 s of section 3 hold for the first form only. The rest stands.

**Four more rules of sections 1 to 3 went on 2026-12-28, after a review for simplicity.** The turns have no fixed order. The number of streams a page holds has no bound. A late second copy of a kept value, and a late value that a newer one had replaced, count as refused, while each kept value still ends the count.
A report that waits for its turn goes with the next refused copy and not by a timer. The measurements of sections 7 and 9 were taken before that and were not repeated in browsers; [the room simulation](../../packages/tests/shared/alm/inbound/none-kept/al-none-kept-streams.test.ts) was run again.

## 1. The rule

- A page judges each stream of `live` values by its sender and its channel (topic and type): when it last kept a value, and which copies it has refused as
  expired since.
- When it has kept nothing for 3 s and has refused at least three copies since the last kept one, it tells the sender. While that lasts it tells again after 30 s and a random part of 30 s more. A kept value ends it.
- It sends at most one such message a second, whatever it lost. One turn is for one channel of one sender. Those due wait their turn, in the order of their peer ids, beginning after the page's own, so that the pages of a room do not all begin at one sender.
- It holds figures for a bounded number of streams. When it is full, those whose copies stopped coming go first, and if all last, no new one is taken.
- Not counted as refused: a late second copy of a value that was kept and a value that a newer kept one had replaced, both as long as the page's store still holds the record, and an `rtc` copy whose origin's signature does not hold.
- A stream counts as told once the socket took the message. While the socket is closed it stays due.
- It speaks of `live` values that asked for no receipt, and of nothing else.

## 2. The message

- A NACK about the newest refused value, addressed to that value's origin, over `ws`, with a reason of its own: `none-kept`. The reason `expired` cannot be used: the server must still count
  an `expired` NACK in the receipt of a message it fanned out, and cannot tell the two apart.
- It names the room, the topic and the type of the refused value and says how far past its deadline that value came. A member of the room can state a false figure, about its own copies only. The server keeps nothing it could look them up in for a value it passed on live only.
- **Who may be reached.** The server hands it on only when a value of that origin on that topic in that room would reach the reporter now, by the authority that admits such a value: both in the room, and on a granted topic
  the reporter subscribed with `subscribe`. Each connection's reports have a rate limit, judged before the room is read. What is written to one connection has another: ten at once and ten a second after that. A refusal is not answered, so it does not show whether the origin exists or is connected.
- The server hands it to the origin's socket on the same instance and does nothing else with it. **No row is written.** Without such a socket it drops it. That a client's
  NACK takes another path today was measured: it is never passed on, and about a value that the server fanned out through its outbox it commits a write.
- The origin finds the channel by the topic and type it names, and keeps no record of the values it sent.

## 3. What the app sees

One optional callback in the definition of a `live` channel, as `onOrderGap` is one on an ordered channel:

`onNoneKept?: (loss: { peerId: string; lateByMs: number; }) => void`

It is called for each report: this player keeps none of this channel's values, because they come too late; the last one came this far past its deadline. **It tells of losses only and never of a recovery; silence means nothing.** A receiver that
lost 199 senders with one channel each needs about 199 s for one round, longer with more channels, and a report can be lost. No existing event fits: a value's handle has ended by then, and none of the callbacks speaks of a player. A channel without the callback behaves as before.

## 4. What counts as success

Raw times are of one machine clock. "Lost" is a pair of sender and receiver where the receiver keeps nothing for 3 s and refuses at least three copies.

| Question                 | Success                                                                                                                                                                                                                                                           |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Told, `ws`               | Each sender with a lost receiver hears of one within 5 s of the first refused copy, in each session. Each lost pair is told within 4 s and one more second for each sender that receiver has lost                                                                 |
| Told, `rtc` and fallback | Reported, not judged: the share of lost senders and pairs told, and which were not                                                                                                                                                                                |
| No false alarm           | No report at all on the good network and in the case with a stall of 1.5 s. Anywhere, no report about a sender of whom the receiver kept a value in the 3 s before                                                                                                |
| Full uplink              | Each report is true by the line above, and `lateByMs` is right: with a lifetime longer by that and 50 ms the same pairs keep values (checked in the case far, `ws`)                                                                                               |
| No cost while well       | No report, no frame more, and the values' share and age held not clearly worse than without it by section 2 of the trial: 5 points, 50 ms                                                                                                                         |
| The bound                | With everybody losing everybody no receiver sends more than one a second. With fake clocks for 5, 50 and 200 players; in browsers for five and eight                                                                                                              |
| What one sender gets     | Reported, not judged: with everybody losing everybody, the reports one sender gets a second, the mean and the most in any one second, for 5, 50 and 200 players over several runs                                                                                 |
| One sender, all lose it  | It gets at most ten at once and ten a second after that, so at most 20 in any one second, in a room of 5, 50 and 200                                                                                                                                              |
| Told, of all             | Reported, not judged: the pairs told against ALL pairs in which the receiver kept nothing, not only those in which it refused copies                                                                                                                              |
| An app that acts         | The share kept after it acts on the callback as documented against the share before. `ws` far: it must rise clearly, by 10 points. `rtc` and fallback far, and the full uplink: reported. Recorded with it: the lifetime reached, and the age of the values shown |
| Who may be reached       | No report about a stranger in the same application and workspace, a room the reporter left, or a granted topic it holds no `subscribe` on; none past the rate limit; no answer to a refusal                                                                       |
| No row                   | No write statement on PostgreSQL names a report, on a topic passed on live only and on one fanned out through the outbox                                                                                                                                          |
| Older versions           | An older server or page refuses the message and nothing else changes                                                                                                                                                                                              |

**A change to what was asked.** "Lost pairs told within 5 s" and "one message a second for each receiver" cannot both hold when everybody loses everybody: with five players the fourth sender is told 3 s after the first, at 6 s, and with eight the
last at 9 s. The bound was kept, and the 5 s hold for hearing of the first lost receiver.

**Added on 2026-12-26, before any browser run:** who may be reached (section 2), silence means nothing (section 3, which first said that a player not heard of again is well), and what one sender gets.

**Changed on 2026-12-26, before any browser run:** the turns first began at a random place. With a fake clock only 61% of rooms of five in which everybody loses everybody then met the 5 s, and 21% of
rooms of eight. Beginning after the page's own id, each sender hears of a lost receiver within 4.12 s in 507 simulated rooms of 5, 8, 50 and 200 players, and nothing is random.

**Changed after the first run of the built branch, before any session that counts:** the callback gave the value's age, and at 350 ms it said 762 to 857 ms, since the uncertainty of both clocks was in it. It now
gives how far past its deadline the copy came. The origin set that deadline and the receiver judged by it, so no other clock enters.

**Added on 2026-12-26, after two reviews of the built branch and before any session that counts:** one sender whom everybody loses, the pairs told against all pairs that kept nothing, an app that acts on the callback as documented, and
their runs in section 5. With them the points that the reviews changed in sections 1 to 3: which copies count, what happens when the page's bound is full, when a stream counts as told, the server's limit for each origin's connection, and
`lateByMs` in the message itself, so that the origin keeps no record of what it sent.

The limiter holds ten reports and refills ten a second. With fake clocks one sender that everybody loses got at most 4, 10 and 10 reports in any one second in rooms of 5, 50 and 200. With everybody losing everybody it was 3, 11 and 11, the
eleventh being a refill within the same second, and 0.98 to 1.00 a second in the mean.

**Changed after the repairs, before any session that counts:** the documented example first counted each time from 250 ms. A report counts from the lifetime its value had, so an app that had lengthened it once would then have stood still. It now
adds to the lifetime in use, up to the app's own limit.

**Added on 2026-12-26, after a third review and before any session that counts:**

- "An app that acts" also records the lifetime reached and the age of the values shown.
- A repeat comes after 30 s and a random part of 30 s more. Before, all receivers that lost one sender at once repeated in the same second, and the server handed on the same ten each time: with fake clocks 10 of 199 were heard in 100 s. Now all 49 and all 199
  are heard within 65 s, in 40 rooms each.
- With the repeats spread, the limiter fills up between them. In a room of 200 the one sender then got up to 18 reports in a window of one second, where it got 10 before; in rooms of 5 and 50 it is still 4 and 10. The limiter holds ten and refills ten a second, so
  it can pass at most 20 in any one second. **The line "at most 10 a second" is therefore not met for 200 players by the count in one second,** only by the limiter's own rate.
- Which copies count is read from the page's store and not from its plan, over `rtc` too.
- The documented example adds the reports of one second to the lifetime before the change and not to each other. Adding each to the lifetime in use drove 250 ms to 1,000 with seven players at 360 to 366 ms, where 416 was enough. Taking 5 s in place of one
  second was slower with fake clocks when distances differ: with eight players at 350 to 650 ms, all losing all, it took up to 90 s until all kept values, against 9 s.

**Corrected on 2026-12-26, before any session that counts:** the criterion for one sender read "at most 10 a second". That is not what the limiter promises: it holds ten and refills ten a second, so it passes up to 20 in one window of a second.
The simulation showed 18 with 200 players. The limiter is unchanged.

**Added on 2026-12-26, after an independent recomputation of the 55 sessions and before the runs it asks for:**

- "No cost while well" was not tested. In a segment called "off" the page still judged every copy and only dropped the finished report at its socket, and on these networks there was none, so both sides ran the same code. It is now measured against pages built from the commit
  that the branch starts from, which hold nothing of the signal, on the same server: pairs of sessions, one of each, the order changing from pair to pair. Good network, stall and eight players over all carriers five pairs each. Full uplink over `ws` ten pairs, since its
  shares differed by 7 points from pair to pair. The harm stays 5 points or 50 ms, clear by the 95% interval of the pairs' differences. Where that interval reaches past a harm, the result is "not shown" and not "met".
- The check of `lateByMs` with a fixed lifetime longer by the largest reported figure and 50 ms was not run. Five sessions, far, `ws`: 250 ms, then the longer one. Success is that each pair that was lost keeps values, in every session.

**Added on 2026-12-26, after those runs and before five more pairs of eight players:** two of these later sessions missed the health limit (98.97 and 98.99%) and were run again, as the rule asks. With the repeated one, eight players over `ws` give +3.0 ±8.5 points, which reaches past
a harm, so the result is "not shown"; with the session it replaced it was +0.3 ±3.4. Five more pairs of eight players are run, over all carriers. All ten pairs count, and there is no third look: what they give is the result.

**What ends it.** A false alarm, a row, or a broken bound that a correction at the right level does not remove. Then it is reported as failed.

## 5. The runs

First tests at the level that holds the rule, with a fake clock. Then browsers, five sessions a case, `ws`, `rtc` and the fallback, with and without the signal on the same pages in alternating order: five players
far (350 ms), some far, good, a stall of 1.5 s, a full uplink of 15 kB/s (`ws`) and 30 kB/s (`rtc`, fallback); eight players at 120 ms. `live` for 250 ms. Added after the reviews: an app that acts on the callback as documented, far over the three carriers and with
the full uplink; and one sender alone in a room of eight. Health and "clear" are those of the trial, with the health of
each page stated beside that of the session.

## 6. Holes that stay

Each is stated with what it would take, and none is built: a sender whose socket is on another server instance; a player behind a relay that drops the expired copy, 60 of the 100 lost pairs in the replay with 350 ms between players and
a lifetime of 250 ms; `rtc` with a lifetime of 1,000 ms, where the replay missed 16 of 29 pairs.

## 7. Results

Run on 2026-12-26 on one machine with a local API and PostgreSQL; the product code did not change between the runs. First 55 browser sessions, five a case, whose figures another agent recomputed from the raw files; it corrected several, and this section holds the corrected ones.
Then the runs that the recomputation asked for. All counted sessions are healthy by the trial's rule, which takes the pages of a session together: 99.0% at the least. Page by page, the worst that sends was at 99.2% in the first 55. In the 65 later ones 22 have a page below 99%, the worst at 97.4%. Three of the later sessions missed the rule (98.80 to 98.99%) and were run again, 15 to 33 minutes apart from their partners; with the first runs in their place no final verdict changes.

**When a sender first hears of a lost player, `ws`.** The rule is 5 s. It is met when everybody is far and missed when few are, the more the larger the room:

| Room                                | Measured in                | Half of the senders by | The last sender by  |
| ----------------------------------- | -------------------------- | ---------------------- | ------------------- |
| 5 or 8, everybody loses everybody   | browsers                   | about 4.3 s            | 4.6 s               |
| 8, one sender whom all lose         | browsers                   | one sender             | 3.4 to 3.6 s        |
| **5, two far**                      | browsers                   | 4.3 s                  | **5.3 s, missed**   |
| **5, one far**                      | simulation, 20 runs        | 4 s                    | **6 s, missed**     |
| **50, one far**                     | simulation, 20 runs        | 27 s                   | **51 s, missed**    |
| **200, one far**                    | simulation, 5 runs         | 102 s                  | **201 s, missed**   |
| 50, five far                        | simulation, 20 and 60 runs | 8 to 17 s              | 16 to 42 s, missed  |
| 200, five far                       | simulation, 5 and 25 runs  | 23 to 46 s             | 58 to 145 s, missed |
| 200, twenty far                     | simulation, 5 and 12 runs  | 9 to 13 s              | 26 to 51 s, missed  |
| 5 to 200, everybody loses everybody | simulation, 507 rooms      | about 4 s              | 4.1 s               |

A player that is far alone goes through all senders by itself, one a second. When all are far, each begins at another sender. The simulations use fake clocks and count until the page sends; in browsers the way to the sender adds about a third of a second at 350 ms.

| Question                      | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Told, `ws`: first heard       | **Not met.** With two of five far, 10 of 25 senders heard after 5.30 to 5.33 s, in all five sessions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Told, `ws`: each pair         | **One miss.** 554 of 555 lost pairs were told within their limit. The other had been told 3.5 s before its segment began, while the values of the warm-up were still being refused, so for the page it was one loss and its repeat was not due                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Told, `rtc` and fallback      | Of pairs that kept nothing. 350 ms: `rtc` 40 of 100 in both sets of sessions, fallback 48 and 70 of 100. Eight players at 120 ms: 87 of 181 and 99 of 193. Full uplink: 20 of 72 and 1 of 6. Of senders with such a player: 350 ms 25 of 25 on both; eight players 37 and 38 of 40; full uplink 15 of 25 and 1 of 2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| No false alarm                | Met. No report on the good network or after the stall. None of 2,864 reports was about a sender of whom a value was kept in the 3 s before. In 54 of them only one or two of the refused copies fell in the last 3.1 s: the page counts copies since the last kept value, not in the last 3 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Full uplink                   | Over `ws` at 15 kB/s nobody lost a sender for 3 s, so this tests nothing of the reports there. Over `rtc` and the fallback the reports were true by the line above                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `lateByMs`                    | Met. Five sessions at 350 ms, `ws`: all 100 pairs were lost with 250 ms, and all 100 kept values with a lifetime longer by the largest figure the sender was told and 50 ms (433 to 478 ms). The worst pair kept 90%                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| No cost while well            | Met against pages that hold nothing of the signal, 5 points and 50 ms being a harm, **except where the runs cannot show it.** Worst-off player's share, with less without: good network 0.0 ±3.0 points over `ws`, 0.0 on the others; stall -0.8 ±1.8, +0.1 ±0.4, -0.1 ±0.1; full uplink over `ws` +0.8 ±1.0 (ten pairs); eight players over `ws` +3.0 ±3.6 (ten pairs: the first five gave +3.0 ±8.5, not shown, and five more were then run as the last look, section 4). Age held -5 to +7 ms, no interval past 18. No report in any of these and the bytes sent not clearly different. Eight players over `rtc` and the fallback show nothing: the worst-off player keeps one sender of seven with and without it. Full uplink over `rtc` and the fallback was not compared. Both sides used the server of this branch, so what its new code costs while no report is sent was not compared either, nor the CPU and memory that the judging takes in the page |
| The bound                     | Met by the page's own clock, which the server corrects. By the machine's clock the shortest gap between two reports was 990 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| What one sender gets          | At most 7 reports in one second in a room of eight. With fake clocks and everybody losing everybody: at most 3, 11 and 11 for 5, 50 and 200 players, about one a second in the mean                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| One sender, all lose it       | Met with fake clocks: at most 4, 10 and 18 in one second for 5, 50 and 200 players, all heard within 65 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| An app that acts, `ws`        | Met. The worst-off player went from 0% to 99 to 100%, with lifetimes of 422 to 464 ms. The values shown are 452 to 456 ms old, where without it nothing is shown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| An app that acts, `rtc`       | Worst-off player from 0% to 8 to 33%. 23 of 25 lifetimes stood at the example's limit of 1,000 ms, and the values that player shows are 2 s old or older. **It helps little there**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| An app that acts, fallback    | Worst-off player from 0% to 58 to 86%, with values 456 to 736 ms old                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| An app that acts, full uplink | `rtc`: the worst-off player gains 0.7 ±0.5 points, all players in the mean 7.0 ±5.8, with values 0.7 to 0.9 s old when they arrive. Fallback: 9.2 ±6.9 for the worst-off player, 7.6 ±8.2 in the mean, which is not clear                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Who may be reached            | Met, by tests before these sessions: no stranger, no left room, no topic without a `subscribe`, none past the rate, no answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| No row                        | Met, by three statement logs on PostgreSQL before these sessions, one with a topic that goes through the outbox                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Older versions                | Met, by tests before these sessions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

All 1,897 reports that left a page in the 55 sessions reached the callback. The other 967 of the 2,864 the test itself held back at the page.

**What it costs the server.** CPU of the API process alone, PostgreSQL not included, in rooms of 3 and 8 players, six windows of 21 s of each kind. A live value with its fan-out cost 6.1 ±0.4 and 5.6 ±0.1 ms (with eight players 88% of the copies due were kept). A report cost 1.0 ±0.6 ms with eight players
and 1.3 ±1.7 ms with three, which cannot be told from zero; an earlier run gave 1.8 ±0.5 ms. The table is **extrapolated** from that, neither a lower nor an upper bound, for ten values a second from each player and everybody losing everybody:

| Players | The room's live values | Its reports        | Reports on top |
| ------- | ---------------------- | ------------------ | -------------- |
| 5       | about 0.3 of a core    | 0.5 to 0.9% of one | 2 to 3%        |
| 50      | about 2.8 cores        | 5 to 9% of one     | 2 to 3%        |
| 200     | about 11 cores         | 20 to 36% of one   | 2 to 3%        |

With one value a second from each player the reports would be up to ten times as large a part. A room where everybody loses everybody is also the room whose server is probably already short of CPU: the reports are small beside its values, but they come on top and can make it worse.

**The simplest bound for a whole room, named and not built:** the time between two reports of a player grows by one second for every 50 senders it has lost. The page knows that number. With fake clocks and everybody losing everybody, 200 players then send 47 reports a second and not 200. Each sender first hears after
7.0 s and not 4.0, and the last pair is told after 795 s and not 201. Up to 50 lost senders nothing changes. It would make the case of one far player among 200 four times slower. In my judgement that is the worse of the two faults, so it was not built.

**What would let a lone far player be heard sooner, named and not built:** one report that names several senders, with a cap on the names. By the encoder a report is about 1.2 to 1.3 kB, by the length of the room, topic and type names, and each further name with its own `lateByMs` adds about 66 bytes.

## 8. One report that names several senders: rules

Written on 2026-12-26 before it was built. Section 7 stays as measured with one sender a report (commit bc0e08e02). The orchestrating session asked for this as a local trial, to stand beside that form when the maintainer decides. It replaces the single report; nothing stands beside it.

**The change.**

- A turn is for one channel. The report names every sender of that channel in that room that is due, 256 at most, which is the limit that lists on the wire already have (`collectionEntries`). Each name has its own `lateByMs`. Those over the limit wait for the next turn, in the order of before.
- It names a channel and no single value, so its `msgId` is its own.
- All named in one report repeat at one time, 30 s and a random part of 30 s later.
- The server judges each named sender by the same authority as before, for its own values, and hands on to each that passes a report with its own name alone. One that is refused costs the others nothing and is not answered. A name twice, more than 256, or none is malformed.
- The room is read once a report, whatever the number of names. The rate limits stay: 2 reports a second and 4 at once from one connection, 10 a second and 10 at once to one connection.

**What counts as success.**

| Question                                  | Success                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First heard, `ws`                         | Each sender with a lost receiver hears of one within 5 s of the first refused copy: 5 players with one and with two far in five browser sessions each; 50 and 200 players with one, five and twenty far with fake clocks, 20 runs each, to which the 350 ms of the way are added |
| Each pair told, everybody loses everybody | Told by the receiver's page within 5 s. Heard after the server's limit: reported beside the single form for 5, 50 and 200                                                                                                                                                        |
| One sender, all lose it                   | No worse: at most 20 in any one second, and all heard within 65 s, for 5, 50 and 200                                                                                                                                                                                             |
| Who may be reached                        | Every refusal of section 4 holds for each name in a list, with permitted names beside it that are still reached. A handed-on report names nobody but its reader                                                                                                                  |
| Database                                  | The statements of one report with 1, 7 and more names, on a topic open to members and on a granted one. Not more than with one name. No row                                                                                                                                      |
| False alarm, one report a second          | As in section 4                                                                                                                                                                                                                                                                  |
| Server cost                               | Reported: reports a second and CPU beside the single form, for everybody losing everybody and one far, measured with 8 players and in a process of its own for 200 names                                                                                                         |
| Size                                      | Bytes of a report with 1, 50, 199 and 256 names                                                                                                                                                                                                                                  |

**What is known to get worse, before measuring.** When everybody loses everybody in a large room, all receivers name a sender at once and the server's limit of ten holds the others back until they repeat. The sender hears of its first ten at once, and of all within about 65 s. With 50 players the last was heard after 51 s before,
with 200 after 201 s. A list of 199 names is one frame of about 14 kB on the uplink of a player that may have little of it.

**What ends it.** A false alarm, a row, a name reached that was refused before, or a need for more than this one idea. If the 5 s are missed, that is the result, and the rule stays.

## 9. One report that names several senders: results

Measured on 2026-12-26 and 27, on the same machine as section 7, with the product code of commit 964705142: 40 browser sessions, five a case, all healthy (the worst page 99.0%). Two reviews by another agent came before them. The first found that the server computed the room's audience anew for each name, 15 to 18 s of work for 200 reports of 199 names at once on a granted topic; it is
computed once a report now (0.6 to 0.7 s), and the second review found nothing of weight.

**When a sender first hears of a lost player, `ws`.** The simulated times are until the page sends, over 20 runs each; the way adds about 0.35 s. The browser times are until the callback, the last sender of all sessions.

| Players | Far | Last sender, one name a report | Last sender, several names a report | The rule of 5 s |
| ------- | --- | ------------------------------ | ----------------------------------- | --------------- |
| 5       | 1   | simulated 6.0 to 6.1 s         | browsers 4.41 s, simulated 4.1 s    | met             |
| 5       | 2   | browsers 5.33 s                | browsers 4.43 s, simulated 4.1 s    | met             |
| 50      | 1   | simulated 51 s                 | simulated 4.0 s                     | met             |
| 50      | 5   | simulated 15 to 42 s           | simulated 4.0 s                     | met             |
| 50      | 20  | simulated 8 to 19 s            | simulated 4.0 s                     | met             |
| 200     | 1   | simulated 201 s                | simulated 4.0 s                     | met             |
| 200     | 5   | simulated 55 to 159 s          | simulated 4.0 s                     | met             |
| 200     | 20  | simulated 26 to 154 s          | simulated 4.0 s                     | met             |
| 5 or 8  | all | browsers 4.55 s                | browsers 4.44 s                     | met             |

No browser session had more than eight players. "Met" is for the first lost player a sender hears of, with one live channel and ten values a second.

**Where the 5 s are still missed,** simulated, one far player, the way of 0.35 s to be added:

| Case                                                 | One name a report                  | Several names a report |
| ---------------------------------------------------- | ---------------------------------- | ---------------------- |
| Two live channels, the second channel's own callback | 10 s with 5 players, 100 s with 50 | **5.0 s, so 5.3 s**    |
| Three live channels, the third's                     | not run                            | **6.0 s, so 6.3 s**    |
| One value a second                                   | up to 6.4 s with 5 players         | **up to 6.0 s**        |

Of the player itself a sender hears by the first channel, in time.

**When a pair is heard, not only the first.** An app that lengthens its lifetime needs the largest figure of all players. The server passes a sender ten reports at once; the others wait 30 to 60 s. So with more than ten far players many pairs are heard late. Simulated, from the first refused copy:

| Players | Far     | One name a report: mean, median, last; within 30 s | Several names: mean, median, last; within 30 s |
| ------- | ------- | -------------------------------------------------- | ---------------------------------------------- |
| 50      | 20      | 27 s, 27 s, 51 s; 55%                              | 24 to 28 s, 4 s, 59 to 63 s; 53%               |
| **50**  | **all** | 27 s, 27 s, 51 to 101 s; 55%                       | **37 to 41 s, 40 to 47 s, 63 to 64 s; 22%**    |
| 200     | 20      | 102 s, 102 s, 201 s; 14%                           | 24 to 28 s, 4 s, 58 to 64 s; 51%               |
| 200     | all     | 102 s, 102 s, 202 s; 14%                           | 46 to 47 s, 47 to 49 s, 64 s; **6%**           |

| Question                                                          | One name a report                                                                        | Several names a report                                                                                                                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Each pair told by the page, all lose all, simulated               | 6, 51 and 201 s for 5, 50 and 200 players                                                | 4.1 s for each                                                                                                                                                                           |
| Each pair heard after the server's limit, all lose all, simulated | 6 s; 51 to 103 s; 202 s and 27 to 49 pairs of 39,800 not within 260 s                    | 4.1 s; 62 to 64 s; 64 s                                                                                                                                                                  |
| Lost pairs told within the segment, `ws`, browsers                | 554 of 555                                                                               | 472 of 475 without the acting app. The three had been told 2.5 to 3.6 s before, while the warm-up's values were still refused                                                            |
| One sender, all lose it, simulated                                | at most 4, 10 and 18 in one second; 50 players heard within 63 s, 200 within 62 to 108 s | the same; 50 and 200 heard within 63 s                                                                                                                                                   |
| No false alarm                                                    | none in 2,864 reports                                                                    | none in 385 reports with 713 names; no report on the good network and after the stall                                                                                                    |
| Reports heard of those sent                                       | 1,897 of 1,897                                                                           | 713 of 713 names                                                                                                                                                                         |
| An app that acts, `ws`, 350 ms                                    | 0% to 99 to 100%, lifetimes 422 to 464 ms                                                | 0% to 92 to 99% for the worst-off player, lifetimes 423 to 472 ms, values 447 to 457 ms old                                                                                              |
| Pairs told of those that kept nothing, 350 ms                     | `rtc` 40 of 100, fallback 48 and 70                                                      | `rtc` 40 of 100, fallback 57                                                                                                                                                             |
| One report a second                                               | 990 ms at the shortest by the machine's clock                                            | 993 ms                                                                                                                                                                                   |
| Reads of the room                                                 | one a report                                                                             | one a report: 1.01 statements with one name, 1.00 with seven, counted on PostgreSQL for a topic open to members. For a granted topic counted in a test with 199 names, not on PostgreSQL |
| Rows written                                                      | none                                                                                     | none: no statement or parameter holds one of 1,936 report ids or the word `none-kept`                                                                                                    |
| Who may be reached                                                | section 4                                                                                | the same: 4,000 random rooms through both forms reached the same sessions, and no copy named another sender. In 524 of them somebody was reached                                         |
| Bytes                                                             | 1.3 kB                                                                                   | 1.4 kB with one name, 4.8 kB with 50, 15.4 kB with 199, 19.5 kB with 256                                                                                                                 |

**What it costs the server, everybody losing everybody.**

| Players                                                                   | One name a report                                                       | Several names a report                                                      |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 8, measured on the API                                                    | 2.2 ±2.3 ms of CPU a report in the same run; 1.0 ±0.6 in an earlier one | 2.0 ±0.8 ms a report of seven names. No difference is shown either way      |
| 200, reports a second, simulated                                          | 200, as long as it lasts                                                | 200 in one second, 4 s after the loss begins, then about 9                  |
| 200, names judged a second                                                | 200                                                                     | 39,600 in that one second, then about 880                                   |
| 200, messages written a second                                            | 200                                                                     | 2,400 to 3,200 in that one second, then about 880                           |
| 200, CPU, measured in a process of its own without sockets and PostgreSQL | 0.13 to 0.15 s for each second's 200 reports                            | 0.55 to 0.74 s for all 200 at once, 12 to 23 ms for one report of 199 names |

So the server is held for more than half a second at once, about 4 s after the loss begins. After that the two forms cost about the same in this process: 52 to 103 ms of CPU for a second's nine reports, 53 to 114 ms for the 200 of the first form. **That it is cheaper is not shown.** The sockets are not in these figures, and there it writes more: about 880 messages a second as long as the loss lasts, and not 200.

**What got worse.**

- With 50 players losing each other the typical pair is heard after 40 to 47 s and not 27, and 22% are heard within 30 s and not 55%. The last is heard after 62 to 64 s; with one name a report it was 51 s at best and 103 s at worst. With 200 all losing each other 6% are heard within 30 s and not 14%.
- As long as a loss of 200 by 200 lasts, a sender gets about 4.4 callbacks a second and not one, and the server writes about 880 messages a second and not 200.
- An app that acts, over `ws`: the worst-off player kept 92 to 99% and not 99 to 100%. The lifetimes are the same. Its slowest copies took 493 to 542 ms on the way and not 429 to 450, and the same case without an acting app was slower too. The two sets ran hours apart and not in pairs, so the cause is not known.
- That half second of work at once, in a room whose server is probably already short of CPU.
- One member can cause up to 256 messages with one report, two reports a second and four at once. Before, each report caused one.
- Five members that report falsely can use up the ten reports a second of every sender in the room, so that true reports are dropped and repeat after 30 to 60 s. Before, five could do that to one sender. This is calculated from the limits, not run.
- A lost report delays all names in it by 30 to 60 s, not one.
- 15 kB on the uplink of a player that lost 199 senders.

**Lines,** against the form with one name: product 326 added and 128 removed, tests 508 and 100. The whole signal in product code, against `main` without it: 1,230 added and 62 removed.

**Not covered.** Not run again with this form: a full uplink on any carrier, where a report of 15 kB is a whole second of an uplink of 15 kB/s; the acting app over `rtc` and the fallback; eight players at 120 ms; a few far players over `rtc` and the fallback. Rooms of 50 and 200 in browsers. Statements on PostgreSQL for a granted topic. A room with more than 257 players: the names over 256 wait one second more for each further 256, so beyond 257 lost senders the 5 s are missed by the way of 0.35 s. The cost while values arrive was not measured again; the page's judging of each copy did not change. The three other holes of section 6 stay.

## 10. The plainer alternative: the app sets a longer lifetime itself

By reading and by the measurements of the trial (`alm-live-lifetime-trial.md`), nothing run anew.

An app needs no signal to avoid the scenario over `ws`: it sets `ttlMs` to the greatest age at which a value is still worth showing. The default of 1,000 ms already is that for motion, and with 350 ms between players over `ws` it delivered everything where 250 ms delivered nothing. No app in this repository sets less for `live`. The measured price is that
older values are shown. An app that wants a shorter lifetime can measure each player today: it sends a player a request, takes the time until the reply (`handle.awaitReply`), and adds a margin to half of it. That half is wrong by half the difference between the two ways: 90 ms with 20 ms one way and 200 the other. Receipts of another purpose are less use for this: over `ws` the latency in
`readLinkEstimateDiagnostics()` is one figure for the connection, so one far player is lost in the mean, and that read is diagnostic and outside 1.0. The page's clock calibration covers only its own way to the server. **What such an app cannot see:** that a player keeps nothing, since a `live` handle reads `transport-accepted` either way, and I found no public read that tells the receiving app why it
shows nothing; a player who becomes far, or whose link fills up, between two measurements, or whose live values wait in a queue that a small request does not meet; and over `rtc` the way through relays that the live values take, since a reply travels over `ws`. There a longer lifetime helps little in any case: at 350 ms neither 1,000 ms nor the signal repairs it. And it helps only the app whose author
reads the limits page: one that sets 250 ms without knowing this still gets nothing and is not told. In a room of 200 it is also 199 requests and replies for each sender and round.
