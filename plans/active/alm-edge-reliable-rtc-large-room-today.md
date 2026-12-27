# Does today's reliable room delivery hold in rooms of 50, 100 and 200?

The smaller step 2 of [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), ruled in
[D1380](../../docs/decisions/alm/d962-onwards.md#d1380). It measures **T** only, today's default (`today-fallback`): RTC, three resends 2 s apart, then
the server. It names no winner, and "today is fine there" is as good an answer as any other.

**Status: done, 2026-12-27.** The answer is under [Results](#results). Everything down to "Results" was committed before the first counted run.

## What the bench may say here

The runs use the [bench without a browser](alm-edge-reliable-rtc-large-room-bench.md), frozen at commit `0e00ac8b`. Only a script that prints was added, `summarize-room-traffic.ts`.

- **Used:** ACK frames, data frames and RTC bytes a message on the good network; why and by which path a pair is late there; losses, repeats and wrong reports there. On mobile-like and poor, bytes only roughly; a loss counts and no loss proves nothing.
- **Not used:** how often messages are late, percentiles, processor time, the server's copies (right to a factor of 2 at best). Where one is printed it says so.
- **Above 30 pages nothing was ever compared with a browser.** That holds for every figure at 50, 100 and 200 below.

**The code measured is from before two changes on `main` of 2026-12-26**, #1399 (a page keeps its own message until the link to a new neighbour opens, D1359) and #1421 (a held message is confirmed only when it is released, D1372). Both touch what is seen below at joins and in confirmations.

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

## The answer

**On the bench today's reliable delivery lost nothing in large rooms. It has a traffic problem when one page sends: shown at 100 and 200 pages, not at 50.** The problem is stated for one message a second, calculated from runs with one every 4 s. One of the sender's few
neighbours then passes on a large part of the room's confirmations, from about a third to all of them. When all pages send, the load spreads out and is heavy, without a problem shown at one message a second.

**A second fault, which the lines do not count:** some messages were told failed after 30 s because a page of their audience had left, although every page that stayed had them. It is there at every size ([below](#messages-told-failed-because-someone-left)).

No figure at 50, 100 or 200 pages was ever compared with a browser. The bench cannot show what an overloaded page does, and rooms of 15 have collapsed in browsers, so "nothing lost" here is no promise for a real large room.

Four words used below: in a **mesh** each page has links to at most 5 others, and a **relay** is a page that passes messages on to its neighbours. A relay confirms twice: `accepted` when it has the message itself, `subtree-complete` when the pages behind it have
it too. The **hand-over** is the sender giving the message to the server when RTC did not get every confirmation.

| Line, as set before the runs              | 50 pages                                              | 100 pages                           | 200 pages                                                   |
| ----------------------------------------- | ----------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------- |
| 1. Upload of the busiest page, one sender | Heavy, no problem shown: 68 to 105 kB a second        | **Problem**: 110 to 297 kB a second | **Problem**: 255 to 396 kB a second                         |
| 1. The same, all pages send               | Heavy: 39 to 48                                       | Heavy: 58 to 64                     | Heavy: 87 to 140                                            |
| 2. Full queues, one sender                | Heavy: 68 to 105 kB for one message                   | Heavy: 110 to 297                   | Heavy: 255 to 396; two of three rounds past the line of 328 |
| 2. The same, all pages send               | No problem                                            | No problem                          | Heavy: 87 to 140                                            |
| 4. Truth on the good network              | None of its faults in 1,160 messages (at most 0.26 %) | None in 878 (at most 0.34 %)        | None in 132 (at most 2.3 %)                                 |

- **Line 1 is the maintainer's choice since 2026-12-27** ("Use a quarter", passed on by the session that owns the plan): 94 kB a second is the limit, a quarter of an upload of 3 Mbit/s. It was Claude's proposal when the runs were made, and the figure has not changed. The other lines are still
  proposals.
- **Line 3, growth, is one figure for all sizes: heavy, no problem shown.** ACK frames a message grow with the room size to the power of 1.29 with all pages sending. The lines were 1.25 and 1.5. With one sender it is 1.26. All RTC bytes grow to the power
  of 1.47, because each data frame also gets longer.
- **Line 5, truth on the bad networks: cannot be said.** Nothing was missed, given twice or told wrongly in 26 runs, and on a bad network that proves nothing on this bench.
- **Line 2 is weak evidence for "no problem".** No message was refused for a full queue, but the bench gives a page no limit on its upload speed, so its queues empty faster than real ones.
- In all, 80 runs with 11,788 messages. "At most" is the bound that the number of messages allows, with 95 % certainty, for messages with anything wrong.

## What it means for a room

A room is to be judged at one such message a second or more in the whole room. The maintainer was asked during the runs who sends messages that everyone must confirm in a room of 200, a few senders or all pages, and answered "Both must work" (passed on by the session that owns the plan;
it changes no line and no verdict). **Above 30 pages none of this was ever compared with a browser.** **This table is arithmetic on the bytes of one message, not a run**: one message a second
was run with all pages at 50 and 100 only. One sender sent every 4 s, and at 200 pages the whole room sent one message every 4 to 9 s. The headers below the data channel add about 5 to 10 %.

| Pages | Who sends  | Busiest page's upload at 1 message a second |     At 5 a second | All pages together, at 1 a second | Rate at which the busiest page reaches a quarter of 3 Mbit/s, worst round |
| ----: | ---------- | ------------------------------------------: | ----------------: | --------------------------------: | ------------------------------------------------------------------------: |
|    50 | one page   |                           0.5 to 0.8 Mbit/s | 2.7 to 4.2 Mbit/s |                          9 Mbit/s |                                                              0.9 a second |
|    50 | every page |                                  0.3 to 0.4 |        1.6 to 1.9 |                                 9 |                                                                       1.9 |
|   100 | one page   |                                  0.9 to 2.4 |       4.4 to 11.9 |                                26 |                                                                       0.3 |
|   100 | every page |                                         0.5 |        2.3 to 2.4 |                                27 |                                                                       1.6 |
|   200 | one page   |                                  2.0 to 3.2 |          10 to 16 |                                71 |                                                                       0.2 |
|   200 | every page |                                  0.7 to 1.1 |        3.5 to 5.6 |                                73 |                                                                       0.7 |

At 5 messages a second the busiest page is past a quarter of 3 Mbit/s in every one of these rows, and with one sender at 100 pages or more it needs more than all of it.

## The figures

Ranges over the rounds; a message is one room message of 200 bytes. **From 50 pages on: never compared with a browser.** The published browser figures for T are 13.3 ACK frames and 27.6 kB at 7 pages, 44.7 and 89 kB at 15, and 298 and 601 kB at 30.

| Cell | Rounds | Messages |  ACK frames | ACK for each recipient | Data frames |      RTC kB | ACK share of bytes | Busiest page, kB | its frames | its ACK share |
| ---- | -----: | -------: | ----------: | ---------------------: | ----------: | ----------: | -----------------: | ---------------: | ---------: | ------------: |
| A7   |      6 |    3,475 |   12.9–14.8 |                2.4–2.7 |     5.4–5.5 |       27–30 |               64 % |             8–11 |        5–7 |          59 % |
| A15  |      4 |    2,076 |   46.7–54.4 |                3.5–4.0 |   13.4–13.5 |      92–102 |               68 % |            20–24 |      13–15 |          63 % |
| A30  |      6 |      359 |     258–280 |                9.1–9.8 |       67–74 |     537–582 |               63 % |            32–36 |      19–22 |          68 % |
| A50  |      6 |      594 |     525–561 |              10.8–11.6 |     121–131 | 1,140–1,225 |               61 % |            39–48 |      23–29 |          66 % |
| A100 |      4 |      393 | 1,333–1,389 |              13.5–14.1 |     269–287 | 3,259–3,432 |               54 % |            58–60 |      30–34 |          63 % |
| A200 |      4 |       66 | 3,023–3,060 |              15.6–15.7 |     559–570 | 9,060–9,186 |               44 % |           87–140 |      43–82 |          65 % |
| S30  |      3 |       68 |     255–293 |               9.0–10.3 |       69–73 |     538–600 |               64 % |            47–67 |      32–47 |          86 % |
| S50  |      3 |       68 |     492–552 |              10.2–11.4 |     125–130 | 1,115–1,204 |               59 % |           68–105 |      46–73 |          85 % |
| S100 |      4 |       91 | 1,163–1,527 |              11.8–15.5 |     279–287 | 3,078–3,593 |               52 % |          110–297 |     71–218 |          88 % |
| S200 |      3 |       66 | 2,746–3,089 |              14.1–15.8 |     557–570 | 8,655–9,227 |               43 % |          255–396 |    170–277 |          90 % |
| D50  |      3 |      299 |     563–603 |              11.6–12.4 |     130–132 | 1,224–1,285 |               62 % |            39–43 |      23–25 |          67 % |
| D100 |      2 |      197 | 1,394–1,460 |              14.1–14.8 |     260–283 | 3,285–3,506 |               56 % |            61–64 |      34–36 |          65 % |
| L30  |      2 |      118 |     264–267 |                9.3–9.4 |       67–71 |     544–560 |               64 % |            32–33 |         20 |          65 % |
| L50  |      2 |      199 |     514–547 |              10.6–11.3 |     119–127 | 1,119–1,196 |               61 % |            40–42 |      23–24 |          64 % |
| L100 |      2 |      197 | 1,327–1,389 |              13.5–14.1 |     274–280 | 3,276–3,394 |               54 % |            61–62 |      34–35 |          65 % |

**The bad networks, only roughly right, and from 50 pages on never compared with a browser.** Part of the traffic goes over the server there and is not in these RTC figures.

| Cell | Rounds | Messages | ACK frames  | RTC kB        |
| ---- | -----: | -------: | ----------- | ------------- |
| M7   |      3 |    1,693 | 13–14       | 29–32         |
| M30  |      3 |      176 | 273–307     | 557–628       |
| M50  |      3 |      294 | 653–727     | 1,306–1,453   |
| M100 |      2 |      197 | 1,721–1,892 | 3,719–4,006   |
| M200 |      2 |       33 | 4,269–4,309 | 10,662–10,816 |
| P7   |      3 |      424 | 12–14       | 30–35         |
| P30  |      3 |      172 | 296–350     | 664–773       |
| P50  |      3 |      297 | 349–367     | 907–972       |
| P100 |      2 |      197 | 652–741     | 1,956–2,256   |
| P200 |      2 |       39 | 2,075–2,512 | 6,365–7,860   |

Mobile-like needs roughly a quarter to two fifths more ACK frames than the good network from 50 pages on. Resends may be the cause. That is a hint only, since the bench's delays on this network failed its check.

**Where the traffic comes from**, on the good network and with the same warning above 30 pages.

- **Every page's confirmation is passed on towards the sender, and a relay's at least twice.** Its `accepted` goes out once, its `subtree-complete` about once for each copy of the data that it got, and both travel all the way. Counted by kind in three runs that only added counters (the counters are not in the repository; the run at 30 pages gave the same totals as its counted round):

  | ACK frames a message                     | 30 pages | 50 pages | 100 pages |
  | ---------------------------------------- | -------: | -------: | --------: |
  | All                                      |      258 |      574 |     1,623 |
  | `subtree-complete`, passed on            |      112 |      289 |       893 |
  | `accepted`, passed on                    |       46 |      101 |       349 |
  | `subtree-complete`, a page's own answer  |       64 |      125 |       283 |
  | A page's own `accepted`, and `delivered` |       37 |       59 |        98 |

  The runs at 50 and 100 are 5 messages each from one sender in a fresh room, so they lie above the table.
- **In a mesh each page gets the data more than once**, and each copy is answered: 2.6 to 2.9 data frames for each recipient from 50 pages on, against 1.0 at 7 and 15.
- **An ACK is 1.3 kB at every size. A data frame grows by about 36 bytes for each recipient**, since it names them all: 1.9 kB at 7 pages, 5.5 at 100, 9.0 at 200. The message itself is 200 bytes.
- **With one sender the busiest page is a neighbour of the sender, in all 13 runs.** Which neighbour gets how much depends on the layout, hence the wide range. The round with 297 kB had a sender with 3 neighbours in place of 5.

## Messages told failed because someone left

**On the good network 411 of 8,266 messages ended as `expired`, after their full 30 s, although every page that stayed had them.** Each had a page in its audience that had left. It is not counted under line 4, whose words were "all had it and stayed", and it is a fault of
its own: the sender hears of a failure that no present page suffered.

**These are counts from these runs, not rates to expect.** The bench shows too few cases of the long tail, which is behind half of them, it closes a page in a fixed 0.3 s, and pages leave at a set pace. Above 30 pages never compared with a browser.

| Pages | A join or leave every 6.5 s |      Every 1.5 s |
| ----: | --------------------------: | ---------------: |
|     7 |         82 of 3,475 (2.4 %) |                  |
|    15 |        105 of 2,076 (5.1 %) |                  |
|    30 |           25 of 545 (4.6 %) |                  |
|    50 |           46 of 861 (5.3 %) | 54 of 299 (18 %) |
|   100 |           36 of 681 (5.3 %) | 59 of 197 (30 %) |
|   200 |            4 of 132 (3.0 %) |                  |

Whether the room size matters cannot be said. At 200 pages nobody could join, so the second cause below was absent there.

They come about in three ways:

- **187: a page had left just before the send** and was still in the audience, up to 0.3 s after it closed.
- **204: the hand-over started the count again.** One page, mostly one that had just joined, got the message only from the server after 8 s. That hand-over goes to the whole room, and every page confirms anew. A page that had the message over RTC and left before the server's copy came cannot. The code says
  that the message goes to the server with its audience unchanged (`browser-message-fallback-controller.ts`), and each hand-over brought as many copies and as many confirmations as the room had other pages. The runs do not record whom a sender still waits for, so this last step is read from the code and fits all 204, but was not seen itself.
- **20: a page left without the message.**

## Late messages on the good network

**Every pair later than 5 s in a room of 30 or more has the same cause**, 114 of 179,247: the recipient had joined less than 3 s before the send, no resend reached it, and the server brought the message at the hand-over after 8 s. In 111 of them every resend ended
at pages that had the message already. This says why, not how often.

## Adjustments seen

None was built. Every figure above 30 pages was never compared with a browser.

| Adjustment                                                                     | New?                            | Evidence here                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do not pass on a page's `subtree-complete` when its `accepted` was passed on   | New                             | 43, 50 and 55 % of all ACK frames at 30, 50 and 100 pages; that is the most it can save. It is there on purpose: a relay checks no signature, so a forged word must not stop the true one, and the second word replaces a lost first one. A new rule must keep both                 |
| Combine confirmations on the way to the sender                                 | On the plan for the new design  | 81 to 96 % of the busiest page's bytes with one sender are ACKs. This is what the problem at 100 and 200 consists of                                                                                                                                                                |
| Name the audience in fewer bytes, for instance by a number for the room's list | New                             | At 200 pages about 7 of the 9.0 kB of a data frame are the list, for a message of 200 bytes. Data is 56 % of the RTC bytes there                                                                                                                                                    |
| Do not wait for a page that has left, and do not hand over for it              | Known; now with a second harm   | All 411 expired messages on the good network. In 203 only pages that had left lacked the message after 8 s, and in 80 more nobody did                                                                                                                                               |
| Hand over to the missing recipients only                                       | Known; now with a second reason | A hand-over goes to the whole room and all confirm again: 96 to 98 copies and as many confirmations for each hand-over at 100 pages; how many hand-overs there are is right only to a factor of 2 or worse. A page that had confirmed over RTC and then left makes the message fail |
| Let a resend pass a relay that has finished                                    | Known                           | 111 of the 114 pairs above                                                                                                                                                                                                                                                          |
| A wait before a resend that follows the round trip                             | Known                           | Nothing new that may count: resends on mobile-like were many, but the bench's delays there failed its check                                                                                                                                                                         |

## The calculated table for the new design, as a side note

The plan calculated 145, 354 and 845 ACK frames a message at 50, 100 and 200 pages for one confirmation from each recipient, on its shortest path. Today's runs gave 539, 1,354 and 3,047, about 3.6 to 3.8 times as many. One is a calculation and the other a run, so this
ranks nothing, and neither was compared with a browser at these sizes.

## Not run, and what the runs do not cover

- **All 25 cells and all 80 rounds were run.** Round 5221 (D100) was killed when the machine ran out of memory, because too many runs went side by side. By the rule it is void, and 5222 replaced it. Rounds 5083, 5103 and 5361 were cut off by a restart of the container or by me for memory, before any
  result, and were run again on the same seed.
- **No room of 200 with joins.** The trial page makes its room with 200 places and a page that closes keeps its place for a while. So each newcomer was refused with `group-full`, six in each run, and the room shrank from 200 to 193.
- **Few messages at 200 pages:** 10 to 22 in a run. The highest figure for its busiest page, 140 kB, comes from the round with 10. With "every page sends" only about one page in ten sent there.
- **No single sender at one message a second, no room of 200 at that rate, and 5 a second only at 7 and 15 pages.** The table for those rates is arithmetic. Whether queues fill then was not seen.
- **Two to five senders.** Every cell with few senders has one. Several senders with different neighbours may spread the load, so the problem at 100 and 200 pages is shown for one sender only.
- **One room in each run**, with 1 to 2 messages between two leaves at 200 pages.

## Checked by other readers

A second reader computed the figures again from the raw runs with code of its own, without being told what was found. Every main figure agrees. It corrected one of mine: a data frame grows by about 36 bytes for each recipient and not by 39. By mistake it saw the bench's own printout of one run (S50, first round)
before it wrote its code.

A third reader reviewed the page against the question, the plan and the raw runs. No verdict changed. The headline said "a few pages" where one had been run and "nearly all confirmations" where it is a third to all, and the messages told failed stood only further down. All three are put right above.

# Again on `main` of 2026-12-27

**Status: stopped, by the rule set before the last runs. At 7 and 30 pages `main` holds what is written above. What `main` does to traffic and losses at 50 and 100 pages is open.**

The bench was too slow there in one part and lost messages for it. The one change made for that missed one of its marks, by 1 %. So the runs at 50 and 100 pages were not repeated, and no further value was tried.
What this leaves of the figures above is in [the last section](#which-figures-above-still-hold-on-main).

Everything down to "What came out" was committed before the first counted run.

The runs above measured the code before #1399 and #1421, on the bench as it was at `0e00ac8b`. Both have changed. The bench was corrected: a page that closes vanishes after 68 ms and not 300 ms, a joiner and the server take the time that browsers were measured to take,
and the planner gets round trips. So a part of the runs is repeated on two versions of the code, with the same corrected bench and the same seeds:

| Name       | Code                                     | Commit     |
| ---------- | ---------------------------------------- | ---------- |
| **before** | The code measured above                  | `2f2dfb56` |
| **main**   | The same with `main` of 2026-12-27 in it | `7f80ea38` |

The bench's files, its settings and the packages are the same in both. Between the code measured above and "before" only the bench and tests differ. So "above" against "before" shows what the bench's correction did, and "before" against "main" what `main` did.

| Cell | Pages | Who sends, how often | Rounds on `main` | The same rounds before |
| ---- | ----: | -------------------- | ---------------- | ---------------------- |
| A7   |     7 | every page, 1 s      | 9100 to 9102     | yes                    |
| A30  |    30 | every page, 45 s     | 9120 to 9122     |                        |
| A50  |    50 | every page, 45 s     | 9140 to 9142     | yes                    |
| S50  |    50 | one page, 4 s        | 9160 to 9162     | yes                    |
| A100 |   100 | every page, 90 s     | 9180 to 9182     |                        |
| S100 |   100 | one page, 4 s        | 9200 to 9202     |                        |

- All on the good network, with a join or a leave every 6.5 s, and all other settings as above. 27 runs. No round of 9100 to 9202 was used before.
- **The lines are the ones above, unchanged.** Line 3, growth, was drawn through four sizes up to 200. Without 200 pages it is drawn through 30, 50 and 100 and compared with the same three sizes above, and gives no verdict of its own.
- **A difference between "before" and "main"** is given for each seed. With three pairs, "changed" is said only when all three go the same way and the ranges over the rounds do not overlap. Otherwise the answer is "no change shown".
- A void run is replaced once with the next unused round, on both versions where both are run.
- Two old rounds, 5000 at 7 pages and 5060 at 50, are run on both versions first, to show what changed. They are not counted.

## What came out

**Seen before the counted runs, in the two old rounds.** At 7 pages both versions give the same traffic. At 50 pages (round 5060) "main" missed 4 pairs and "before" none, and 46 of 101 messages against 9 ended as `expired`. On "main" the RTC signals waited up to 30 s in the server's queue, against 1 s, and 35 expired there, so links opened late.
The likely cause is #1423, which reads the room from the database for each signal, one after another. It is not proven yet, and the bench may exaggerate it: its database runs one statement at a time.

### The cause of the misses on "main", and the bench's part in it

**Shown in twelve uncounted runs**: rounds 5060 to 5062 at 50 pages, good network, the same bench.

| Code                                                     | Pairs missed | Messages ended `expired`, of about 100 | Signals expired in the server | Mean time to pass a signal on |
| -------------------------------------------------------- | -----------: | -------------------------------------: | ----------------------------: | ----------------------------: |
| before                                                   |      0, 0, 0 |                                9, 8, 9 |                             0 |                          0 ms |
| main                                                     |    4, 12, 53 |                             46, 74, 57 |                    35, 81, 66 |                   31 to 40 ms |
| main, only the room read of #1423 taken out (never kept) |      0, 0, 0 |                                9, 8, 8 |                             0 |                          0 ms |
| main, the bench's database taking no time                |      0, 0, 0 |                                6, 9, 1 |                             0 |                          0 ms |

Without that read, "main" gives the traffic of "before", to the rounding in two rounds of three. So the read is the cause, together with the time that the bench's database takes for it.
[D1256](../../docs/decisions/alm/d962-onwards.md) has the read's real cost, measured with PostgreSQL 16 when all members of a room come back at once: 241 to 301 signals a second at 50 members and none expired, so 3.3 to 4.1 ms each. The maintainer approved the read knowing that.
**The bench is about ten times slower**, since its database answers one statement at a time and takes 0.87 ms for each. So it exaggerates, and the counted runs on "main" at 50 and 100 pages are spoiled for losses, failures and traffic. They stay in the table below as such.

**The rule for another statement time, set before any was tried.** Rounds 5060 to 5062 on "main" are run with 0.71, 0.3, 0.2 and 0.1 ms. The rate is 1,000 divided by the mean time in ms to pass on a signal that had to wait. A setting fits the server when its rate over the three rounds lies in 241 to 301 a second;
when the range lies between two of the four, one more value between them is tried and no other. It fits the timing at 7 pages when it lies in 0.71 to 1.02 ms, the range that the browser runs measured. A setting that fits both is used to repeat A50, S50, A100 and S100. If none does, that is the result, and nothing more is tuned.
The two void rounds at 100 pages, where the room did not form, are not replaced on the spoiled setting.

### Statements side by side in the bench: the marks, set before the change

**The four statement times were not run to the end.** The reason: it is not the length of a statement that is wrong. Recorded for each signal on "main" in rounds 5060 to 5062 at 50 pages: of 39, 40 and 32 ms, its own statements took 0.96, 0.94 and 0.93 ms, and **97 to 98 % was the wait for the database**, which other
work held. D1256 measured 0.9 to 1.2 ms at the median for the read. So 0.87 ms for a statement stays, and the queue is what differs: the bench lets one transaction or statement at a time into the whole server.

**The change.** As many as five run side by side, the server's own default (`applicationPool.maxConnections` in `defaults-config.json`), each statement still 0.87 ms, those of one transaction one after another. A sixth waits. Only the bench is changed.
PGlite itself has one connection. So a transaction is carried out in it at once, and its caller gets the answer after the time of all its statements, holding one of the five for that long. Two things of a real server stay missing: transactions that wait for each other's rows, and the server's own work beside its database.

**It passes when all of this holds:**

1. **7 pages, T, code "before", 40 new rounds, 9300 to 9339**, with the bench's own marks, from [its last judgement](alm-edge-reliable-rtc-bench-lateness.md#set-before-its-runs-1). ACK frames 13.3 and bytes 27,619 within 15 %. Pairs later than 5 s between 0.285 and 1.14 %. Copies the server sends on between 0.14 and 0.56. For
   each, the whole range that holds 95 % of 4,000 redraws of the rounds lies inside. Of the pairs later than 5 s at least 80 % came from the server after 7.5 to 8.7 s, at least 60 % went to a page that joined less than 3 s before, and to at least 80 % no resend came. No pair missed, given twice or wrongly reported.
2. **The rate at which signals pass on "main"** lies within a factor of 2 of D1256: 120 to 602 a second at 50 pages (241 to 301 measured), and 126 to 544 at 100 (252 to 272). It is 1,000 divided by the mean time in ms for a signal that had to wait, over rounds 5060 to 5062 at 50 and 9180 to 9182 at 100. A factor of 2 is what the bench has as its mark for the server's load.
3. **The code "before" keeps its traffic** on rounds 9100 to 9102 (A7), 9140 to 9142 (A50) and 9160 to 9162 (S50): the mean ACK frames, data frames and bytes within 10 % of the runs with the old queue, and no pair missed.

**Where the bench's joining differs from D1256.** There all members lose their connection and come back at one instant, with ten links each. Here the pages of a new room join one after another, with at most five links each, and signals share the database with the joins. So fewer signals come here, and a low count a second would say nothing.
That is why the rate is taken from signals that had to wait only. If fewer than 100 signals waited at a size, that size gives no rate, and mark 2 is then undecided there and not failed.

**Foretold:** the rate may come out too high, above 602, since the bench gives the server's code no time and D1256's 3.3 to 4.1 ms contain it. That would be a failure like any other. If a mark fails, that is the result, and no other value is tried.

### The outcome: one mark missed, so the change does not count

All 55 runs were made, none failed or was void. The figures of the marks are from 40 runs at 7 pages, 6 on "main" and 9 on "before".

| Mark                                                            |            Asked |                             Came out | Result     |
| --------------------------------------------------------------- | ---------------: | -----------------------------------: | ---------- |
| 1. 7 pages: ACK frames a message, 95 % range                    |     11.3 to 15.3 |                  13.7 (13.5 to 14.0) | holds      |
| 1. RTC bytes a message                                          | 23,476 to 31,762 |            28,218 (27,863 to 28,560) | holds      |
| 1. Pairs later than 5 s                                         |  0.285 to 1.14 % |                0.47 % (0.38 to 0.56) | holds      |
| 1. Copies the server sends on                                   |     0.14 to 0.56 |                  0.21 (0.19 to 0.23) | holds      |
| 1. Of the late pairs: from the server / to a joiner / no resend |   80 / 60 / 80 % |                     100 / 65 / 100 % | holds      |
| 1. Missed, given twice or wrongly reported                      |                0 |                   0 of 102,074 pairs | holds      |
| **2. Signals a second at 50 pages**                             |       120 to 602 | **607**, from 1,966 that had to wait | **missed** |
| 2. Signals a second at 100 pages                                |       126 to 544 |          301, from 4,080 that waited | holds      |
| 3. "Before" keeps its traffic: ACK, data, bytes at A7, A50, S50 |      within 10 % |          -5.1 to +2.4 %; none missed | holds      |

**607 against 602 is a miss of 1 %, and it is a miss.** The direction was foretold: the bench gives the server's own code no time, so with five statements side by side it passes signals on about twice as fast as the 241 to 301 measured with PostgreSQL. A bench that is too fast there would show "main" in too good a light at 50 pages.
At 100 pages the mean lies near the 252 to 272 measured.

**The rate is a mean over two different parts of a run**, as the second reader found. While the room forms, a signal that had to wait takes 1.8 ms at 50 pages and 4.8 ms at 100. After the start of the messages it takes 1.3 and 1.2 ms, so about 800 a second at both sizes.
So the agreement at 100 pages comes from the forming, and during the messages the bench is about three times as fast as D1256 at either size. The marks were set on the mean over the whole run and are judged on it. A next mark should name the part. The log gives whole milliseconds only.

**What those runs show all the same. They are not counted, and no verdict rests on them.** Six runs on "main", 50 and 100 pages, every page sending:

| Rounds, pages     | Pairs missed, old queue | Pairs missed, five side by side | Messages ended `expired`, old queue | Five side by side | ACK frames, five side by side |      RTC kB | Busiest page, kB |
| ----------------- | ----------------------: | ------------------------------: | ----------------------------------: | ----------------: | ----------------------------: | ----------: | ---------------: |
| 5060 to 5062, 50  |               4, 12, 53 |                         0, 0, 0 |                          46, 74, 57 |          5, 12, 0 |                    590 to 640 | 1,223–1,278 |         42 to 52 |
| 9180 to 9182, 100 |      3,421, 1,625, void |                         0, 0, 0 |                        97, 97, void |           2, 4, 5 |                1,666 to 1,745 | 3,690–3,816 |         71 to 74 |

- The queue of the bench made those misses: only the queue differs between the columns. Whether "main" loses messages at the speed of a real server is not shown by this, since the bench was about three times as fast as one while the messages were sent.
- At 100 pages the ACK frames lie a quarter above the 1,333 to 1,389 of the section "The figures". With 30 pages from the old queue and these 50 and 100, growth fits to the power of 1.52, against 1.35 for the same three sizes above. The line for a problem is 1.5, but it is drawn through four sizes and this mixes two settings.
  **So it is no verdict, and the first thing to look at when these sizes are measured again.** "Before" was not run at 100 pages on the corrected bench, so nothing says whether `main` or the bench's correction does it.

## The counted runs

27 runs with the old queue, two of them void. **Spoiled** means: the bench's queue delayed the signals up to 30 s, so losses, failures and traffic there say nothing about "main". Three rounds each, in order. Above 30 pages never compared with a browser.

| Cell | Code   | Messages     | ACK frames       | Data frames      | RTC kB              | Busiest page, kB | Pairs missed | Ended `expired`, a page had left | May be used |
| ---- | ------ | ------------ | ---------------- | ---------------- | ------------------- | ---------------- | ------------ | -------------------------------- | ----------- |
| A7   | before | 1,723 in all | 13.8, 15.1, 14.8 | 5.5, 5.4, 5.5    | 28.4, 30.0, 29.7    | 10, 7, 10        | 0            | 22, 15, 14                       | yes         |
| A7   | main   | 1,723        | 13.8, 15.1, 14.9 | 5.4, 5.4, 5.5    | 28.4, 30.0, 29.9    | 10, 7, 10        | 0            | 21, 23, 15                       | yes         |
| A30  | main   | 179          | 277, 273, 270    | 63.5, 60.3, 63.2 | 554, 538, 544       | 32, 36, 32       | 0            | 3, 3, 2                          | yes         |
| A50  | before | 299          | 646, 616, 596    | 118, 115, 115    | 1,299, 1,247, 1,222 | 47, 54, 47       | 0            | 12, 14, 8                        | yes         |
| A50  | main   | 296          | 672, 742, 701    | 126, 125, 129    | 1,362, 1,449, 1,415 | 42, 52, 49       | 0, 1, 0      | 15, 40, 28                       | **spoiled** |
| S50  | before | 66           | 639, 630, 620    | 122, 116, 117    | 1,310, 1,275, 1,264 | 67, 71, 120      | 0            | 1, 0, 2                          | yes         |
| S50  | main   | 66           | 753, 747, 725    | 134, 130, 127    | 1,506, 1,482, 1,442 | 120, 67, 152     | 0            | 5, 6, 8                          | **spoiled** |
| A100 | main   | 97, 97, void | 346, 1,273       | 51, 129          | 734, 2,395          | 41, 94           | 3,421, 1,625 | not split: all 97 of each        | **spoiled** |
| S100 | main   | void, 22, 22 | 1,360, 1,957     | 171, 233         | 2,754, 3,908        | 493, 302         | 112, 0       | not split: all 22 of each        | **spoiled** |

- **By the rule for "changed": no change shown between "before" and "main" at 7 pages.** ACK frames and bytes differ by less than 1 % in each pair. At 50 pages the traffic went up in all pairs and the ranges do not overlap. That is the spoiled queue's figure and is not put on `main`.
- **At 30 pages** the signals waited up to 3 s too, but none expired, nothing was missed, and the traffic is that of the section above.
- **Late pairs, by cause.** At 30 pages all 5 later than 5 s went to a page that had joined less than 3 s before and came from the server, as above. At 7 pages on "main" 29 of 40 were such joiners, and 11 went to pages already there, as in "before" (26 of 37). On "main" at 50 and 100 pages most went to pages already there,
  mostly in the first 40 s at 50 pages, while their links still waited for signals: the queue's doing.
- **Messages told failed because a page had left** are there on `main` too: 59 of 1,723 at 7 pages against 51 before, and 8 of 179 at 30. `main` did not mend it. With five statements side by side the first of its three ways, "a page had left just before the send", went from 38 of 88 cases to none of 43 in the same nine rounds on "before".
  So a part of that way comes from the bench's queue as well, and its share above is too high. The other two ways stay.

## Which figures above still hold on `main`

| Published figure                                                     | On `main` of 2026-12-27                                                                                                                        |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Everything at 7 pages with every page sending                        | **Holds.** ACK frames up to 15.1 and not 14.8, the same on both versions, so from the bench's correction                                       |
| Traffic and "nothing lost" at 30 pages, every page sending           | **Holds**, but data frames are 60 to 64 and not 67 to 74. Which of the two changes did that was not run                                        |
| 50 pages: 525 to 561 ACK frames and 1,140 to 1,225 kB, all sending   | **No longer, already without `main`:** the corrected bench gives 596 to 646 and 1,222 to 1,299 on the code before. For `main`: open            |
| 50 pages: 492 to 552 ACK frames and 1,115 to 1,204 kB, one sender    | **No longer, already without `main`:** 620 to 639 and 1,264 to 1,310. For `main`: open                                                         |
| 50 pages: verdict "heavy, no problem shown" on line 1                | Stays on the code before: 47 to 54 with all sending, 67 to 120 with one sender, where one round of three passes 94. For `main`: open           |
| 50 and 100 pages: nothing lost on the good network                   | Stays on the code before at 50. For `main`: **open**, neither the product's fault nor the bench's until a bench that fits its marks has run it |
| 100 pages: all figures, and the problem with one sender              | Measured on the code before with the old bench only. For `main`: open. Nothing seen speaks for less traffic there                              |
| 187 of 411 messages told failed since a page left just before a send | The share is too high, see above. That the fault exists holds                                                                                  |
| 200 pages, 15 pages, D and L cells, bad networks                     | Not run again                                                                                                                                  |

## Seen beside it: two different commands under one id

The server refused a group change 35 times with 409, `group-mutation-idempotency-conflict`, in 11 runs at 50 and 100 pages with the old queue: 34 times on "main" and **once on the code before** (S50, round 9161). It never came in the 55 runs with five statements side by side, nor at 7 or 30 pages. Both requests carry the same id, `activation-status:v1:evidence`
with the same layout and the same evidence, but the hash of the command differs. The log names no field, so what differed is not known. Not traced further, and passed over as unexplained.

| Run                    | Refusals | Time of the evidence, s from the start of the bench's clock | Version of the layout / of the evidence, same order |
| ---------------------- | -------: | ----------------------------------------------------------- | --------------------------------------------------- |
| before, S50, 9161      |        1 | 38.8                                                        | 12/17                                               |
| main, check round 5060 |        2 | 29.0, 69.0                                                  | 12/7, 26/23                                         |
| main, A50, 9141        |        3 | 49.1, 49.1, 60.3                                            | 20/16, 21/16, 25/21                                 |
| main, S50, 9160        |        1 | 37.9                                                        | 13/15                                               |
| main, S50, 9161        |        2 | 43.0, 43.0                                                  | 13/11, 15/13                                        |
| main, A100, 9180       |        5 | 48.2, 48.2, 101.6, 128.0, 143.0                             | 18/17, 19/17, 26/30, 31/41, 33/48                   |
| main, A100, 9181       |        7 | 57.6, 80.6, 197.8, 206.0 four times                         | 26/33, 27/38, 45/97, 46/99 four times               |
| main, A100, 9182, void |        3 | 91.6, 115.1 twice                                           | 22/29, 26/35 twice                                  |
| main, S100, 9200, void |        2 | 39.1, 49.0                                                  | 13/12, 14/21                                        |
| main, S100, 9201       |        7 | 34.8, 44.2, 90.3, 152.0 twice, 177.0, 182.0                 | 13/8, 14/13, 25/31, 33/57 twice, 34/62, 35/63       |
| main, S100, 9202       |        2 | 65.1, 208.7                                                 | 18/17, 47/61                                        |

**A second error, on both versions.** The server also refused a page's report of its round trip now and then: "RTC RTT endpoint peer expiry is invalid". It came in 7 of the 55 runs of the marks, 6 of them on "before", and in 9 of the 27 counted ones, all on "main". No loss was tied to it. Not traced.

## Checked by another reader, second part

A reader who had not seen this page computed the figures again from the raw runs with code of its own: 83 runs. **Every main figure agrees**, the missed mark too: 606.6 a second. It found the two parts of the rate, and the second error above. It also notes that with the old queue the rooms at 50 pages took about 45 s
to form and with five statements side by side about 15 s. So the two sides of mark 3 share the seed and not the exact course of the run.

## Not run in this part

- The repeat of A50, S50, A100 and S100 on "main" and of A50 and S50 on "before", since a mark was missed. For the same reason nobody else has read the change to the bench as a reviewer.
- "Before" at 30 and 100 pages, 200 pages, the bad networks, and anything in a browser or on a hosted runner.
