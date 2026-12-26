# Does the relay cache pay on a real-world network?

A check for [reliable RTC delivery owned by the two ends](alm-edge-reliable-rtc.md), ruled in
[D1373](../../docs/decisions/alm/d962-onwards.md#d1373). It compares three arms in the trial's browser rooms:

- **F**, Rallar's default: RTC with the WebSocket as its fallback (`today-fallback`).
- **B**, the two ends alone (`ends-only`).
- **C**, the same with the relay cache (`ends-and-cache`).

**Status: done.** 105 measuring runs. Everything between "How the network is made bad" and "Results" was committed
before the first of them, but for "Added during the runs". The runs named as calibration are not counted.

## The answer

1. **The cache is not shown to pay in any of eight settings.** By the criteria set beforehand it "pays" in none, "does
   not pay" in four and is undecided in four. No difference in its favour is beyond chance. The firm negative is the
   poor network. For the deep room, which should favour it most, the honest answer is "not known": one of its cells
   overloaded the machine, and the other hangs on one round.
2. **It does what it was built to do, but on too few pairs.** The deeper the recipient, the more it repairs: in the deep
   room 0.1 % of the pairs one hop away and 3.2 % of those five or more hops away. Where it repairs, it is faster than
   the sender: about 5.1 s against 7.8 s there. But many late pairs still waited for the sender, or for a full link,
   which no cache shortens, and rounds differ far more than the cache changes.
3. **Delivery owned by the two ends does not beat Rallar's default on a bad network.** On the good network it does, on
   every measure set beforehand, though more pairs took over a second. On mobile-like it loses nothing either, but its
   slowest deliveries are slower. On the poor network it missed 27 of 3,279 pairs and the default none, whose slowest
   delivery took 14 s. The default can go round a clogged link over the server; the ends alone cannot. The trial treats
   that server path kindly.
4. **The sender's timer decides more than the cache does.** With 2 s in place of 4 s on mobile-like, the same seeds gave
   three rounds of five with over 20 % late pairs, and 34 missed pairs in place of none: the resends fill links that are
   already slow.

So nothing here is a reason to build the cache. What a bad network asks for first is a resend timer that follows the
measured round trip, and a second path when a link is clogged.

## How the network is made bad

The trial's pages reach each other and the API through the two relays of the ALM lane (D1322), under the conditions of
the severe-environment profile. The room forms on a good network. The condition starts with the first message and holds
until the pages are read, so joins and leaves happen on the bad network.

| Condition   | Delay each way | Stalls                       | Datagrams lost |
| ----------- | -------------- | ---------------------------- | -------------- |
| good        | none           | none                         | none           |
| mobile-like | 40 to 150 ms   | 0.5 to 2 s, about every 30 s | 2 %            |
| poor        | 100 to 400 ms  | 1 to 5 s, about every 15 s   | 5 %            |

**F is treated kindly.** The server's connections go through a relay that carries TCP. It delays and stalls them, but it
cannot lose a packet. A real network would slow F's server path more.

**Each run proves its network.** It records the round trips of each peer connection and of a small request to the API, the
datagrams offered, lost and dropped in stalls, and every host a page contacted. A run in which any traffic went beside the
relays is void. This caught a real fault: in the first runs the relay's page script did not start, and the pages
connected directly.

## What calibration showed

Arm B with its resends switched off, one run each, seeds 290 and 291:

| Setting                              | One hop: median, 95th, 99th | Confirmed by all: median, 95th | Frames lost in an open channel |
| ------------------------------------ | --------------------------- | ------------------------------ | -----------------------------: |
| good, 7 pages, 1 s                   | 1, 8, 15 ms                 | 0.30, 0.37 s                   |                     0 of 1,248 |
| mobile-like, 7 pages, 1 s, two seeds | 0.14 to 0.15, 0.56 to 1.5 s | 1.2 to 1.4, 2.7 to 5.6 s       |                     0 of 2,080 |
| mobile-like, 15 pages, 2.5 to 4 s    | 0.15 to 0.19, 0.6 to 0.8 s  | 2.3 to 3.0, 5.4 to 8.6 s       |                     6 of 8,970 |
| poor, 7 pages, 1 s                   | 2.0, 9.4, 12.3 s            | 11.6, 29.5 s                   |                     6 of 1,422 |
| poor, 7 pages, 4 s, two seeds        | 0.8 to 1.1, 6.3 to 6.4 s    | 7.8 to 11.0, 20.1 to 24.7 s    |                       0 of 945 |

- **Lost packets arrive as delay.** The channel is ordered and repairs itself, so almost no frame that it took was lost.
- **`poor` cannot carry one message a second from each of 7 pages.** It is measured at one every 4 s.
- **Today's 2 s resend is shorter than a healthy confirmation takes** on both bad networks.

## What was changed in the trial first

- **The cache lent frames that were still under way.** A page that saw a gap was sent every frame it had not listed,
  those just forwarded to it on the same ordered link among them. In one mobile-like run 63 of 82 repairs by the cache were
  such frames, one page lent 463 frames, and a hop took 336 ms at the median. A page now gets only what lies below the
  last position it has. On the same two seeds the cache lent 243 frames, before it 899.
- **A request to the cache lived 2 s**, less than one slow hop on `poor`. It now lives as long as the sender's resend timer.
- **A confirmation lived 5 s**, also less than one slow hop. It now lives 30 s, in B and C alike.

Not changed, but counted: a page that just joined asks for positions sent before it was there. Its neighbour holds
them, but their audience does not name it.

## The timers

B and C always have the same sender timers. The first resend waits for the 95th percentile of the time until all
confirmed, from the calibration, in whole seconds and at least 1 s. On `poor` that is 20 to 25 s, too long for any resend
within the message's 30 s, so half of the 30 s is used. The number of resends sets when the sender gives up.

| Setting               | First resend and step | Resends | Given up after |
| --------------------- | --------------------: | ------: | -------------: |
| good, 7 pages         |                   1 s |       7 |            8 s |
| mobile-like, 7 pages  |                   4 s |       3 |           16 s |
| mobile-like, 15 pages |                   7 s |       3 |           28 s |
| poor                  |                  15 s |       1 |           30 s |

The cache is asked 300 ms after a gap shows, which is after the next message of the same sender. So it can answer first
only when the message interval, 300 ms and a round trip over one hop are together shorter than the resend timer.

**One more setting each**, to show what depends on the timer: 2 s with 7 resends on mobile-like, 8 s with 3 resends on
poor. The time to give up stays the same.

## The runs to be made

90 s of sending, 32 s of drain, a join or a leave about every 6.5 s, messages of 200 bytes. A pair counts only when both
stayed 31 s after the send, since F may still deliver until 30 s. The arms of a round share a seed and rotate.

| Cell | Condition, pages                       | A message a page every | Arms    | Rounds | Seeds      | "Late" is over |
| ---- | -------------------------------------- | ---------------------: | ------- | -----: | ---------- | -------------: |
| 1    | good, 7                                |                    1 s | F, B, C |      5 | 300 to 304 |            1 s |
| 2    | mobile-like, 7                         |                    1 s | F, B, C |      6 | 310 to 315 |            4 s |
| 3    | poor, 7                                |                    4 s | F, B, C |      6 | 320 to 325 |           15 s |
| 4    | mobile-like, 15 in a deep tree         |                  2.5 s | B, C    |      5 | 340 to 344 |            7 s |
| 5    | mobile-like, 15 in a deep tree         |                    6 s | F, B, C |      3 | 330 to 332 |            7 s |
| 6    | mobile-like, 7, first resend after 2 s |                    1 s | B, C    |      5 | 310 to 314 |            4 s |
| 7    | poor, 7, first resend after 8 s        |                    4 s | B, C    |      5 | 320 to 324 |           15 s |

- The deep tree is the server's own with at most 3 links a page in place of 5. In calibration it had up to 8 hops.
- F does not fit on this machine at 15 pages and 2.5 s, so cell 4 leaves it out. Cell 4 is the one that should favour
  the cache: long paths and a short interval.
- A round is void, all its arms, when a run had a rate refusal, a machine more than 90 % busy, traffic beside the
  relays, or on the good network a congestion refusal. On a bad network a full channel is part of what is measured. A
  void round is replaced once, with the next unused seed of its cell.

### Added during the runs

Four of cell 4's five rounds (seeds 341 to 344) were void: the machine was 90.4 to 93.2 % busy. They are replaced once,
with seeds 345 to 348. Because the replacements may be void for the same reason, **cell 8** was added: cell 4 with a
message every 3.5 s in place of 2.5 s, 5 rounds, seeds 350 to 354, the same timers, limit and criteria. This was written
and committed before the replacements and cell 8 ran, but after the other cells had been read.

## What would count as an answer

"Late" is the share of all counted pairs that took longer than the cell's limit, a missed pair among them. The limit is
the resend timer, so a late pair is one that had to wait for the sender. The test is the exact one-sided sign-flip test
by round.

For C against B, in each cell:

- **The cache pays** when C misses no more pairs than B, its share of late pairs is at least 30 % lower with p at most
  0.05, its 99th percentile is not higher, and its busiest page's upload and CPU are at most 1.25 times B's.
- **It does not pay** when its share of late pairs is less than 10 % lower than B's or higher, or it costs more than
  those 1.25 times.
- **Undecided** is everything else. Cell 5 has too few rounds for the test and can only give a hint.

For B against F, in cells 1, 2, 3 and 5: B holds when it misses no more pairs, has no more false failures with everyone
still there, and its 95th and 99th percentile and slowest delivery are no higher. Each is stated by itself.

Also stated: the 50th percentile, repairs by who made them and by hops from the sender, bytes, and why requests to the
cache found nothing. Seven comparisons are made, so one p just below 0.05 is weak evidence by itself.

## Results

### The cache (C) against the ends alone (B)

"Late" is over the cell's limit, missed pairs among them. p is the one-sided test that C has fewer late pairs.

| Cell                           | Rounds | Late, B | Late, C | Change |    p | C lower in | Missed B, C | 95th, B / C   | 99th, B / C   | By the criteria |
| ------------------------------ | -----: | ------: | ------: | -----: | ---: | ---------: | ----------: | ------------- | ------------- | --------------- |
| 1 good, 7                      |      5 |  3.14 % |  2.48 % |  -21 % | 0.06 |     4 of 5 |        0, 0 | 0.06 / 0.06 s | 1.04 / 1.03 s | undecided       |
| 2 mobile-like, 7, 4 s timer    |      6 |  5.07 % |  3.65 % |  -28 % | 0.14 |     4 of 6 |        0, 2 | 4.1 / 3.3 s   | 5.1 / 5.2 s   | undecided       |
| 6 the same, 2 s timer          |      5 | 16.29 % |  7.65 % |  -53 % | 0.19 |     3 of 5 |      34, 16 | 9.0 / 5.3 s   | 17.3 / 11.6 s | undecided       |
| 3 poor, 7, 15 s timer          |      6 | 10.03 % | 17.94 % |  +79 % | 0.97 |     1 of 6 |     27, 159 | 18.2 / 29.8 s | 27.8 / missed | does not pay    |
| 7 the same, 8 s timer          |      5 | 19.52 % | 21.67 % |  +11 % | 0.75 |     2 of 5 |    136, 138 | 29.9 / missed | missed, both  | does not pay    |
| 4 mobile-like, 15 deep, 2.5 s  |      4 | 11.39 % | 13.38 % |  +17 % | 0.81 |     2 of 4 |    138, 112 | 10.9 / 12.1 s | 25.4 / 24.3 s | does not pay    |
| 8 the same, a message in 3.5 s |      5 |  1.78 % |  3.14 % |  +76 % | 0.56 |     3 of 5 |        0, 8 | 3.8 / 5.4 s   | 7.7 / 9.6 s   | does not pay    |
| 5 the same, a message in 6 s   |      3 |  1.45 % |  1.01 % |  -31 % | 0.38 |     2 of 3 |        0, 0 | 2.6 / 3.0 s   | 7.4 / 7.1 s   | a hint for it   |

The cache's missed pairs in cells 3 and 4 include 6 and 3 that it delivered after the message's 30 s had ended (see Limits).

**Single rounds make the large differences.** Late pairs by round, B / C in %:

- Cell 3: 10.9/13.4, 18.4/32.3, 9.6/17.3, 2.5/15.1, 9.7/23.8, 7.5/2.7. This is the only cell where the cache looks
  harmful: tested the other way p is 0.047, which is weak for the eight cells compared. It is not proven.
- Cell 6: 2.3/2.4, 27.8/4.2, 21.7/4.0, 21.5/27.0, 3.6/0.3.
- Cell 8: 2.0/1.8, 0.7/0.1, 1.2/1.3, **2.4/10.5**, 2.7/1.6. Without the fourth round the cache would be ahead. "Does not
  pay" follows the rule there, but the honest reading is "not known".

Extra bytes for the cache were small: up to 5 % of the RTC bytes. Its upload stayed within the 1.25 times (at most
1.18). The CPU of the busiest page did not on cell 3 (0.24 against 0.15).

**Cell 4 measured the machine as much as the cache.** In three of its four rounds a page's ledger ran 9 to 25 s after it
was due, longer than its resend timer of 7 s. In the one round without that (seed 340) the cache was ahead, 0.8 % late
against 2.8 %. In the 7-page cells that delay was at most 0.24 s, and 1.2 s in cell 6. In cell 8 it was 4.2 s in the one
round that decides it.

### The ends alone (B) against the default (F)

| Cell              | Missed F, B | False failures F, B | 95th, F / B   | 99th, F / B   | Slowest, F / B  | Holds                        |
| ----------------- | ----------: | ------------------: | ------------- | ------------- | --------------- | ---------------------------- |
| 1 good, 7         |        0, 0 |                0, 0 | 0.08 / 0.06 s | 2.07 / 1.04 s | 8.6 / 2.1 s     | all                          |
| 2 mobile-like, 7  |        0, 0 |                0, 0 | 3.2 / 4.1 s   | 5.2 / 5.1 s   | 9.0 / 9.9 s     | missed, false failures, 99th |
| 5 mobile-like, 15 |        0, 0 |                0, 0 | 2.59 / 2.62 s | 5.0 / 7.4 s   | 8.5 / 12.7 s    | missed, false failures       |
| 3 poor, 7         |       0, 27 |               0, 15 | 9.5 / 18.2 s  | 12.3 / 27.8 s | 14.0 s / missed | none                         |

- **B had more pairs over the cell's limit than F in all four cells**, on the good network too: 3.1 against 1.9 %.
- **On poor F had no pair later than 15 s, in six rounds.** B had 10 %, and was worse in every round (p = 0.016).
- B still costs less: 13 to 26 % fewer RTC bytes, 38 to 53 % fewer ACK frames, and nothing of the data over the server.
- The slower tail is largely the timer: a message that needs a resend waits the whole 4, 7 or 15 s.
- No arm ever told a sender "acknowledged" for a message that a page missed, and none gave a message to the application
  twice.

### What the traces show

In B, most first copies that needed a repair had stopped before the link into the recipient, or never left the sender.
Few were lost on that last link, but for the poor network. Refusals were `no-route` (a link not there yet, or gone) and,
on the bad networks, `congested` (a full channel). Against the reasoning to be tested:

- **"The gain grows with depth": true for the repairs, not for the outcome.** Pairs repaired by the cache in cell 8, by
  hops from the sender: 0.1, 0.8, 1.4, 2.4 and 3.2 % at one, two, three, four, and five or more. By a resend: 1.1 to 1.4
  % at every depth.
- **"The gain grows with delay": true for the repairs up to mobile-like, false on poor.** Median time to a repair, cache
  against resend in C: 0.55 / 1.03 s on good, 2.6 / 4.4 s on mobile-like, 5.1 / 8.4 s in the deep room, 10.8 / 18.3 s on
  poor. But on poor the cache made only 62 of 296 repairs, since the gap shows only with the sender's next message, 4 s
  later, on the same slow links.
- **"The ordered channel turns loss into delay": true.** Open channels lost at most 4 frames a cell on mobile-like. On
  poor they lost more, up to 68 of 5,152 (B, cell 7).
- **"So the cache helps only with frames refused, lost in a relay or lost with a link": not quite.** A fifth to a
  quarter of its repairs in the deep rooms overtook a first copy that was still under way on another, slower link.
- **What it cannot help with.** On poor, a third of B's late pairs were first copies that arrived by themselves, only
  late. No cache shortens a full link. In the cells with a short timer or an overload, the late share of a run followed
  its number of refusals for a full link. In the deep room missed pairs came mostly from one or two senders a run. Every
  page that missed a message received other traffic within the 30 s.

An example of a repair in the deep room (cell 8, seed 350, times after the send): p9's message reached p5 after 235 ms,
which did not pass it on to p10. p10's request to p5 brought it after 3.3 s, and p13 below p10 had it at 3.8 s. The
sender's resend would have left after 7 s.

**Requests that found nothing.** About half of 5,400 requests found nothing to lend. **Why is not known well enough to
state**: the counter took frames still under way for frames "held for others", the largest of its reasons. The counter
is repaired, but the stored runs cannot be counted again. Of the frames lent, 15 to 70 % were ones the borrower already
had by then.

### What depends on the timers

- **On mobile-like, 2 s in place of 4 s made B much worse**: late pairs by round 2.3, 27.8, 21.7, 21.5, 3.6 % against
  10.4, 6.3, 2.9, 2.3, 7.4 %, on the same seeds. It sent 7,646 resends; 64 % of the recipients they named had the
  message already.
- **On poor, 8 s in place of 15 s**: 136 missed pairs in five rounds, against 23 in the same five.
- **The cache's best figure (-53 %, p = 0.19) is with the too short timer.** There it mostly undoes harm that the timer
  does. A better timer does more than the cache does.
- That F beats B depends on the timers too. A sender that measures its round trip, as TCP does, was not tried.

## Limits, and what was not checked

- **Too few rounds.** 3 to 6 a cell. A gain of a fifth or a quarter could be there and not show. The rounds differ too
  much for that, by up to ten times in one arm.
- **Void rounds.** At 15 pages and 2.5 s the machine was over 90 % busy in five rounds. Cell 4 has four rounds left,
  just under that limit. Counting the void ones too changes nothing for the cache: 19.2 % late in B, 22.0 % in C.
- **Cells 4 and 5 could not have passed.** With 3 or 4 rounds the lowest possible p is 0.125 or 0.063.
- **One round was voided by mistake.** The check that packets went through the relay looked at the last stretch between
  two stalls only, and in seed 346 that had just begun. The check now covers the whole run, with a test; that was
  changed after the round had been seen. The stored run keeps the old mark, so the judge still leaves it out; the table
  counts it. Without it cell 4 has 8.3 % late in B, 12.3 % in C.
- **The trial's cache could deliver too late.** What it lent had a lifetime of its own, so 9 pairs (6 in cell 3, 3 in
  cell 4) came after the message's 30 s and were first counted as delivered. They count as missed here. The cache now
  drops such a frame, with a test; the runs were made before that.
- **Some missed pairs in B and C were never sent**: in cell 7, 26 of B's 136 and 62 of C's 138 were of messages that no
  page ever put on a link. The judge's row "Never sent" shows 0 for these arms, since the ledger does not end such a
  message at once.
- **F's own refusals cannot be seen**, since it falls back to the server.
- **F's server path is treated kindly**: it is delayed and stalled, but loses no packet.
- **One machine, one browser build.** All pages share four cores. No hosted run, no real mobile network.
- **The seed fixes the network's plan, not the run.** Which page leaves, the layouts and the packets that are lost
  differ between the arms of a round.
- **Not measured:** the poor and the good network at 15 pages; F at 15 pages and 2.5 or 3.5 s; the mesh above 15 pages;
  larger messages; a cache that is asked sooner than 300 ms after a gap, or that tells a neighbour what it holds; a
  network with a bandwidth limit.
- The trial's cache wraps lent frames in a message of the lender. A product cache would send the sender's own signed
  frame, with other bytes and CPU.

## Independent check

A reviewer who was not told any result recomputed the figures from the raw records with code of its own. All delivery
figures, repairs and p values came out the same, and so did the verdicts. It also confirmed for each run that the
network was as bad as asked. Its review of the trial led to these repairs, each with a test that failed first: the
reason of an empty cache request, the late delivery by the cache, the upload rate (it left the drain out of the time;
the cost ratios are given after the repair), a label in the trace that blamed the wrong link, and a check that no page
reached the API past its relay. The table now also shows how late the ledger ran. No verdict changed.

## How to see it again

`run/main.ts` makes the runs (`--condition`, `--ack-timeout`, `--resends`, `--degree`), `run/judge-edge-trial.ts --late
<ms>` judges them, and `run/trace-edge-trial-repairs.ts <run.json>` prints who repaired what, hop by hop. The stored
runs are not in the repository.
