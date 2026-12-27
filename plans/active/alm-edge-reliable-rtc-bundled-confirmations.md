# Several confirmations in one frame: a trial on today's way

An adjustment from the table of [the plan](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), first proposed by the Adaptive ALM research. The maintainer was asked "Shall I have bundled confirmations tried in our
simulation, for measurement only?" and answered "Try bundling" (2026-12-27). **Nothing here is approved to ship**, and no pull request belongs to it. The code is on `claude/alm-bundled-confirmations`.

Everything from "The marks" up to "Results" was committed before the first counted run.

## The problem

When a page passes a message on, it also passes on the confirmation of every page behind it, each in a frame of its own, and all of them again for each repeat. In rooms of 50 and 100 pages these are about 600 and 1,700 frames for
one message, about 60 % of all bytes. With one sender, one of its neighbours is past the maintainer's limit of 94 kB a second from 100 pages up.

## Step 1: what could be saved

A recorder (`--confirmations`) noted each confirmation frame of today's way. The savings are calculated from those frames: those of one message to one neighbour go together, at most 16 in a frame, as a work round hands over at most 16.
One run for each row, none of them counted later. A frame with one confirmation has 1,323 bytes; one with several has about 1,016 and 327 more for each, signature included.

| Pages, who sends | Frames a message today | No wait: frames, ACK bytes saved | 25 ms marks | 50 ms | 100 ms | 250 ms |
| ---------------- | ---------------------: | -------------------------------: | ----------: | ----: | -----: | -----: |
| 7, all           |                     15 |                         11, 18 % |     7, 40 % |  44 % |   46 % |   46 % |
| 15, all          |                     47 |                         32, 23 % |    17, 48 % |  51 % |   52 % |   53 % |
| 30, all          |                    280 |                        175, 28 % |    89, 51 % |  53 % |   55 % |   55 % |
| 50, all          |                    584 |                        339, 31 % |   167, 54 % |  56 % |   57 % |   58 % |
| 50, one          |                    590 |                        348, 31 % |   174, 53 % |  53 % |   58 % |   58 % |

- **Joining confirmations of different messages gives almost nothing more** at 50 pages with one sender (less than one point), so a frame speaks of one message.
- **A wait beyond 25 ms gives 5 points more at most**, and each relay on the way adds its wait.
- **100 pages:** the recordings were still running when the marks were set. The counted runs decide there.

## The form

- **On the wire:** one new frame type, `al.control.ack.bundle.v1`: the message and its sender once, then for each confirmation its author, status, time and signature. It is made just before the hand-over to the RTC carrier and taken apart where it
  arrives (`packages/shared/al-contracts/al-ack-bundle.ts`). All between, admission, the rules on what is one statement (D596, D601, D606), signing and checking (D582), sees the same single confirmations as today. Refusals (NACKs) and the WebSocket are untouched.
- **The size limits:** a frame that would pass 64 KiB or 256 confirmations is split in halves.
- **The wait:** a relay's confirmation is due at the next 25 ms mark of the clock. The queue's due time carries it, so there is no new state and no new timer. A page with nobody below it confirms at once.
- **No database write is added.**

**Two forms were compared in pilots**, on one seed for each size, not counted:

| ACK frames a message                       | 7 pages, 30 s | 30 pages, 45 s | Median time to `acknowledged` at 7 and 30 |
| ------------------------------------------ | ------------: | -------------: | ----------------------------------------: |
| Today                                      |          14.9 |            270 |                                 24, 39 ms |
| Bundled, no wait                           |          11.7 |            256 |                                 22, 39 ms |
| Bundled, 25 ms marks, every page waits     |           9.8 |            129 |                                 67, 98 ms |
| **Bundled, 25 ms marks, only relays wait** |           7.4 |            129 |                                 48, 95 ms |

- **Without a wait it fails in practice**, though the calculation gave it 28 %: the first confirmation to arrive starts a work round and leaves alone.
- **When every page waits**, a leaf's confirmation comes to its relay after the relay's own has left. So a leaf does not wait.

## The marks, set before the counted runs

**T** is today (`bf930d7`), **B** is bundled with the 25 ms marks (`1119c17`). Both use the bench whose server runs five statements side by side. An independent reviewer found that bench fit for this one use, comparing traffic and losses on the same seeds, with these limits: no claim that a way loses nothing on
a real server, no delays on bad networks, and small differences in losses are traced before they count. Above 30 pages nothing was ever compared with a browser.

| Cell | Pages | Network, who sends, how often                        | Rounds         |
| ---- | ----: | ---------------------------------------------------- | -------------- |
| A7   |     7 | good, every page, 1 s                                | 21000 to 21002 |
| A15  |    15 | good, every page, 2.5 s                              | 21010 to 21012 |
| A30  |    30 | good, every page, 45 s                               | 21020 to 21022 |
| A50  |    50 | good, every page, 45 s                               | 21030 to 21031 |
| S50  |    50 | good, one page, 4 s                                  | 21040 to 21042 |
| A100 |   100 | good, every page, 90 s                               | 21050 to 21051 |
| S100 |   100 | good, one page, 4 s                                  | 21060 to 21061 |
| L30  |    30 | good, every page, 45 s, busiest link closed for 60 s | 21070 to 21071 |
| P30  |    30 | poor, every page, 45 s, for losses only              | 21080 to 21081 |

90 s of sending, 32 s after it, a join or leave every 6.5 s. 44 runs, T and B on the same seeds. A run that stops with an error or whose room does not form is void on both sides and replaced once with the next unused round.

B passes when all of this holds:

1. **Truth.** On the good network, in every run where T has none: no pair missed, none given twice, no message told `acknowledged` that a page missed, none told undelivered that all had and stayed for. Any case is traced.
2. **Confirmations.** At 50 and 100 pages, in every pair of runs, B's ACK bytes are at least a quarter below T's.
3. **All traffic.** In every pair on the good network B's RTC bytes are below T's, and its data frames within 10 % of T's.
4. **Signatures.** Made and checked for each message, within 10 % of T's.
5. **The sender's news.** The median time to `acknowledged` on the good network is at most 150 ms later than T's: six relays, 25 ms each.

**Added after 40 of the 44 runs, before these ran:** in no good-network run so far did T or B lose, repeat or misreport anything, and the reviewer had warned that the bench's server is fast, so that nothing against nothing says little.
One more pair at each 50-page cell gets a server twice as slow (`--server-statement-ms 1.74` in place of 0.87): rounds 21032 (every page) and 21043 (one page). Mark 1 applies; the rest is only reported.

**The browser check, set before its first counted run:** Chromium pages against the real API server in memory, T and B in turn on the same seeds, nothing else running on the machine. 7 pages, every page once a second for 60 s, rounds 21100 to 21102; 15 pages, every 2.5 s, rounds 21110 to 21111.
A run in which the machine was more than 90 % busy is void. Marks 1, 3 and 4 apply, and ACK bytes must be below T's in every pair. The processor share of the pages is reported.

Reported without a mark: the busiest page's upload at one message a second against 94 kB, late pairs, messages told failed because a page had left, and everything on the poor network but its losses.
