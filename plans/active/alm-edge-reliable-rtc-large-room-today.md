# Does today's reliable room delivery hold in rooms of 50, 100 and 200?

The smaller step 2 of [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), ruled in
[D1380](../../docs/decisions/alm/d962-onwards.md#d1380). It measures **T** only, today's default (`today-fallback`): RTC, three resends 2 s apart, then
the server. It names no winner, and "today is fine there" is as good an answer as any other.

**Status: running.** Everything down to "Results" was committed before the first counted run.

## What the bench may say here

The runs use the [bench without a browser](alm-edge-reliable-rtc-large-room-bench.md), frozen at commit `0e00ac8b`. Only a script that prints was added, `summarize-room-traffic.ts`.

- **Used:** ACK frames, data frames and RTC bytes a message on the good network; why and by which path a pair is late there; losses, repeats and wrong reports there. On mobile-like and poor, bytes only roughly; a loss counts and no loss proves nothing.
- **Not used:** how often messages are late, percentiles, processor time, the server's copies (right to a factor of 2 at best). Where one is printed it says so.
- **Above 30 pages nothing was ever compared with a browser.** That holds for every figure at 50, 100 and 200 below.

**Limit added during the runs (it changes no run and no line).** The bench's code takes no time, so it cannot show what an overloaded page or server does. In browsers, rooms of 15 pages can collapse, today's delivery included, and at 30 pages today's delivery itself missed 18 and 50 pairs in two rounds that were void because the machine was 98 % busy (`alm-edge-reliable-rtc-early-handover.md` on branch `claude/edge-rtc-early-handover`, commit 0f2db06). Those counts do not rank the ways of delivery. So "no problem on the bench" does not rule out a collapse that starts with a busy page.

## The settings, set before the runs

90 s of sending, 32 s of drain, a join or a leave every 6.5 s, messages of 200 bytes, at most 5 links a page, a mesh from 16 pages, as in the [hand-over comparison](alm-edge-reliable-rtc-early-handover.md). A pair counts when both
stayed 9 s on the good network and 31 s on the bad ones. The rates at 7, 15 and 30 pages are the published ones. From 30 pages on the interval grows with the room, so the room sends about one message a second or less at every size, and at 200
one page in ten sends one message in a run.

| Cell | Network     | Pages | Who sends, how often                               | A join or leave every | Rounds       |
| ---- | ----------- | ----: | -------------------------------------------------- | --------------------: | ------------ |
| A7   | good        |     7 | every page, 1 s                                    |                 6.5 s | 5000 to 5005 |
| A15  | good        |    15 | every page, 2.5 s                                  |                 6.5 s | 5020 to 5023 |
| A30  | good        |    30 | every page, 45 s                                   |                 6.5 s | 5040 to 5045 |
| A50  | good        |    50 | every page, 45 s                                   |                 6.5 s | 5060 to 5065 |
| A100 | good        |   100 | every page, 90 s                                   |                 6.5 s | 5080 to 5083 |
| A200 | good        |   200 | every page, 900 s                                  |                 6.5 s | 5100 to 5103 |
| S30  | good        |    30 | one page, 4 s                                      |                 6.5 s | 5120 to 5122 |
| S50  | good        |    50 | one page, 4 s                                      |                 6.5 s | 5140 to 5142 |
| S100 | good        |   100 | one page, 4 s                                      |                 6.5 s | 5160 to 5163 |
| S200 | good        |   200 | one page, 4 s                                      |                 6.5 s | 5180 to 5182 |
| D50  | good        |    50 | every page, 45 s                                   |                 1.5 s | 5200 to 5202 |
| D100 | good        |   100 | every page, 90 s                                   |                 1.5 s | 5220 to 5221 |
| L30  | good        |    30 | every page, 45 s, the busiest link closed for 60 s |                 6.5 s | 5240 to 5241 |
| L50  | good        |    50 | every page, 45 s, the busiest link closed for 60 s |                 6.5 s | 5260 to 5261 |
| L100 | good        |   100 | every page, 90 s, the busiest link closed for 60 s |                 6.5 s | 5280 to 5281 |
| M7   | mobile-like |     7 | every page, 1 s                                    |                 6.5 s | 5300 to 5302 |
| M30  | mobile-like |    30 | every page, 45 s                                   |                 6.5 s | 5320 to 5322 |
| M50  | mobile-like |    50 | every page, 45 s                                   |                 6.5 s | 5340 to 5342 |
| M100 | mobile-like |   100 | every page, 90 s                                   |                 6.5 s | 5360 to 5361 |
| M200 | mobile-like |   200 | every page, 900 s                                  |                 6.5 s | 5380 to 5381 |
| P7   | poor        |     7 | every page, 4 s                                    |                 6.5 s | 5400 to 5402 |
| P30  | poor        |    30 | every page, 45 s                                   |                 6.5 s | 5420 to 5422 |
| P50  | poor        |    50 | every page, 45 s                                   |                 6.5 s | 5440 to 5442 |
| P100 | poor        |   100 | every page, 90 s                                   |                 6.5 s | 5460 to 5461 |
| P200 | poor        |   200 | every page, 900 s                                  |                 6.5 s | 5480 to 5481 |

- **Seeds:** a round r has the seed r + 1000. No earlier run used rounds 5000 to 5999. The pilots took 9000 to 9004, are not counted, and were read for time, memory and the number of messages only.
- **Rounds:** 80 runs. Their number is set by time and not by a wanted precision: one run took 9 minutes at 50 pages in the pilot, and an estimated 40 to 60 at 100 and 200, on four cores. The first round of every cell runs first, then the second of every cell, so that a stop part-way leaves every cell with something. Every figure is given as a range over the rounds.
- **Joins and leaves for each message.** At 7 pages 45 messages pass between two of them. At 50 and 100 pages it is about 7, at 200 between 1 and 2, so a large room has more of them for each message, not fewer. Cells D50 and D100 have one every 1.5 s.
- **Void:** a run in which the room does not form, or that stops with an error. It is replaced once with the next unused round. A refusal for a full queue on the good network voids a browser run; here it is what the question asks for, and counts.

## What would count as a problem, set before the runs

**These lines are a proposal by Claude.** The marks agreed with the maintainer compare ways with each other and do not say when today's traffic is too much. The lines rest on limits in the code and on one stated upload, not on
a pilot figure. They are not changed afterwards.

| Line           | A problem                                                                                                                                         | No problem                                                                                  | Why there                                                                                                                                                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Upload      | At one message a second in the whole room, the busiest page puts at least 94 kB a second on its links: a quarter of an upload of 3 Mbit/s         | At most 37 kB a second, a tenth                                                             | 3 Mbit/s up was the least that the American regulator called broadband from 2015 to 2024. A quarter leaves room for the game's own traffic and calls. One message a second in the room is a twentieth of what the platform lets **one** page send (20 a second, `toRateLimiter`) |
| 2. Full queues | A message is refused because its links are full; or one message makes one page send 328 kB or more, which fills all five of its queues of 64 KiB  | No refusal, and at most 64 KiB for one message, which cannot fill even one                  | `highWatermarkBytes` is 64 KiB (`qrtc-data-channel.ts`). From there on a frame waits, 50 ms at a time                                                                                                                                                                            |
| 3. Growth      | From 30 to 200 pages the ACK frames a message grow at least as the room size to the power of 1.5                                                  | At most to the power of 1.25                                                                | One confirmation from each page that crosses a path growing with the logarithm of the room gives about 1.2 to 1.3. Two would mean that every page passes on every page's confirmation                                                                                            |
| 4. Truth, good | One pair missed, one message given twice, one told `acknowledged` that a page missed, or one told undelivered that all had and stayed for. Traced | None. The bound that the number of messages allows is stated beside it (3 / messages, 95 %) | Today manages none of these in any counted browser round up to 30 pages                                                                                                                                                                                                          |
| 5. Truth, bad  | The same                                                                                                                                          | Cannot be said                                                                              | On the bad networks no loss on the bench proves nothing                                                                                                                                                                                                                          |

- **Between a problem and no problem** the answer is "heavy, no problem shown".
- A size has a problem on lines 1 and 2 when the figure is past the line in **every** round of the cell on the good network, and none when it is under it in every round. Line 3 is one figure for all sizes, a straight fit on logarithms through
  the means at 30, 50, 100 and 200, with every page sending.
- **The busiest page** is the one with the most data and ACK bytes for each message sent while it was in the room, among pages that were there for at least half of the messages. Lines 1 and 2 use its mean bytes a message, so line 1 is
  that figure times one a second. With one sender it is about the same few pages each time, with all pages sending the load moves about, so both are shown.
- **Not in the bytes:** the headers of the network below the data channel, about 5 to 10 % more, and all the other traffic of the page.
- **What share is confirmations** has no line of its own. At 7 pages it is about two thirds already, so a line would say nothing about large rooms.
- **A loss is traced** from page to page before it counts, and it is asked whether the bench itself could have made it.

# Results

**Interim: the table is of the first 26 of 80 runs, the notes under it of the first 45 to 64. Not a conclusion.** everything at 50, 100 and 200 pages was never compared with a browser. The full table follows when the rounds are in.

| Cell | Rounds | ACK frames a message | Data frames | RTC kB a message | Busiest page, kB a message | Missed, twice, wrong |
| ---- | -----: | -------------------: | ----------: | ---------------: | -------------------------: | -------------------: |
| A7   |      5 |            12.9–14.8 |     5.4–5.5 |            27–30 |                     7.5–11 |                    0 |
| A15  |      2 |                47–54 |          13 |           92–102 |                      21–23 |                    0 |
| A30  |      2 |              258–269 |       67–71 |          537–563 |                      32–33 |                    0 |
| A50  |      1 |                  525 |         121 |            1,140 |                         48 |                    0 |
| A100 |      1 |                1,337 |         269 |            3,259 |                         60 |                    0 |
| A200 |      1 |                3,045 |         559 |            9,061 |                        103 |                    0 |
| S30  |      2 |              255–267 |          69 |          538–555 |                      47–67 |                    0 |
| S50  |      1 |                  522 |         130 |            1,168 |                         68 |                    0 |
| S100 |      1 |                1,283 |         287 |            3,293 |                        179 |                    0 |
| S200 |      1 |                3,089 |         570 |            9,227 |                        380 |                    0 |

**The 200-page room only shrinks.** The trial page creates its room with 200 places (`edge-trial-page.ts`). A page that closes keeps its place for a while, so the newcomer that follows it is refused with `group-full`: six refused joins in each run, and the room goes from 200 to 193. The refusal is the server's rule for a full room, not a delivery fault, and it leaves the traffic figures standing. It does mean that no join was tried at 200 pages.

**Interim notes, to be counted again over all runs.**

- No pair missed, no message given twice and no wrong report in the first 64 runs.
- With one sender the busiest page is a direct neighbour of the sender: the room's confirmations run together there (59 to 91 % of its bytes).
- **A message ends as `expired` after 30 s because a page of its audience has left.** All of them had a leaver in the audience, and no page that stayed lacked the message. At 50 pages on the good network 8 of 200 messages with a leaver every 6.5 s, 39 of 199 with one every 1.5 s.
- A data frame grows by 39 bytes for each recipient, because it names them all: about 1.9 kB at 7 pages, 5.5 kB at 100.
- The code measured is from before #1399 and #1421, both merged to `main` on 2026-12-26.
