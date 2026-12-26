# Does the relay cache pay on a real-world network?

A check for [reliable RTC delivery owned by the two ends](alm-edge-reliable-rtc.md), ruled in
[D1373](../../docs/decisions/alm/d962-onwards.md#d1373). It compares three arms in the trial's browser rooms:

- **F**, Rallar's default: RTC with the WebSocket as its fallback (`today-fallback`).
- **B**, the two ends alone (`ends-only`).
- **C**, the same with the relay cache (`ends-and-cache`).

**Status: cells 1 to 7 have run, the replacements in cell 4 and cell 8 have not.** Everything down to "Results", but for
"Added during the runs", was written and committed before the first run. The runs named as calibration are not counted.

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
- F does not fit on this machine at 15 pages and 2.5 s, so cell 4 leaves it out. Cell 4 is the one that should favour the cache:
  long paths and a short interval.
- A round is void, all its arms, when a run had a rate refusal, a machine more than 90 % busy, traffic beside the relays, or on the good
  network a congestion refusal. On a bad network a full channel is part of what is measured. A void round is replaced once, with the
  next unused seed of its cell.

### Added during the runs

Four of cell 4's five rounds (seeds 341 to 344) were void: the machine was 90.4 to 93.2 % busy. They are replaced once, with seeds
345 to 348. Because the replacements may be void for the same reason, **cell 8** was added: cell 4 with a message every
3.5 s in place of 2.5 s, 5 rounds, seeds 350 to 354, the same timers, limit and criteria. This was written and committed before
the replacements and cell 8 ran, but after the other cells had been read.

## What would count as an answer

"Late" is the share of all counted pairs that took longer than the cell's limit, a missed pair among them. The limit is the resend
timer, so a late pair is one that had to wait for the sender. The test is the exact one-sided sign-flip test by round.

For C against B, in each cell:

- **The cache pays** when C misses no more pairs than B, its share of late pairs is at least 30 % lower with p at most 0.05,
  its 99th percentile is not higher, and its busiest page's upload and CPU are at most 1.25 times B's.
- **It does not pay** when its share of late pairs is less than 10 % lower than B's or higher, or it costs more than those 1.25 times.
- **Undecided** is everything else. Cell 5 has too few rounds for the test and can only give a hint.

For B against F, in cells 1, 2, 3 and 5: B holds when it misses no more pairs, has no more false failures with everyone
still there, and its 95th and 99th percentile and slowest delivery are no higher. Each is stated by itself.

Also stated: the 50th percentile, repairs by who made them and by hops from the sender, bytes, and why requests to the cache found
nothing. Seven comparisons are made, so one p just below 0.05 is weak evidence by itself.
