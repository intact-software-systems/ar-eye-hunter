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
| 100, all         |                  1,712 |                        852, 38 % |   406, 57 % |  59 % |   60 % |   61 % |

- **Joining confirmations of different messages gives almost nothing more** at 50 pages with one sender (less than one point), so a frame speaks of one message.
- **A wait beyond 25 ms gives 5 points more at most**, and each relay on the way adds its wait.
- **The row of 100 pages** came in after the marks were set. 100 pages with one sender were not recorded apart; the counted runs cover them.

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

## Results

**All five marks hold, in every pair of runs. No run was void.** Bundling with a 25 ms wait takes away half to two thirds of the confirmation frames and a quarter to a third of all RTC bytes, and the sender is told `acknowledged` 20 to 120 ms later.

Each cell gives the lowest and the highest run, today → bundled, for one message. "Busiest page" is its upload in kB for one message, so in kB a second at one message a second; the limit is 94.

| Pages, who sends     | ACK frames                  | ACK bytes    | RTC bytes    | Busiest page, kB          | Median ms to `acknowledged` |
| -------------------- | --------------------------- | ------------ | ------------ | ------------------------- | --------------------------- |
| 7, all               | 13 → 7 to 8                 | −34 to −36 % | −21 to −23 % | 10 to 12 → 7 to 9         | 21 to 22 → 41 to 48         |
| 15, all              | 48 → 23 to 26               | −37 to −43 % | −25 to −29 % | 20 to 23 → 15 to 16       | 37 to 40 → 80 to 89         |
| 30, all              | 273 to 289 → 121 to 136     | −41 to −44 % | −26 to −29 % | 30 to 31 → 21 to 22       | 37 to 40 → 88 to 93         |
| 30, all, link closed | 270 to 272 → 120 to 125     | −43 to −44 % | −29 %        | 30 to 31 → 21 to 22       | 38 to 42 → 96 to 105        |
| 50, all              | 605 to 648 → 250 to 256     | −46 to −47 % | −29 to −31 % | 45 to 50 → 28 to 30       | 54 to 57 → 128 to 136       |
| 50, one              | 627 to 649 → 253 to 260     | −46 %        | −29 to −31 % | 69 to 83 → 31 to 40       | 55 to 62 → 135 to 180       |
| 100, all             | 1,682 to 1,726 → 566        | −51 to −52 % | −31 to −32 % | 74 to 75 → 43 to 45       | 81 to 88 → 170 to 187       |
| 100, one             | 1,681 to 1,798 → 567 to 598 | −52 %        | −31 to −32 % | **106 to 184 → 65 to 66** | 84 to 89 → 179 to 191       |

- **Truth:** in the 20 pairs of runs on the good network nothing was missed, given twice or reported wrongly, on either side. Each message that was not `acknowledged` had a page or its sender leave around it: 126 `expired` and 13 with a sender who left, on each side, the slower-server pairs included.
- **The limit of 94 kB:** with one sender at 100 pages today's way is over it, bundled is under it in both runs. At 200 pages nothing was run.
- **Data frames and signatures** made and checked are the same within 1 %. So bundling lifts the limit of bytes, not that of the processor work on signatures.
- **The server's traffic** is the same both ways on the good network, within half a confirmation frame a message.
- **With a server twice as slow** (one pair at each 50-page cell): ACK frames 620 → 240 and 536 → 212, nothing missed, given twice or reported wrongly on either side.
- **The poor network, 30 pages, for losses only:** nothing missed or reported wrongly on either side in both pairs. ACK bytes fall by only 19 and 22 %.

**What bundling leaves:**

- **Repeats** (same page, neighbour, message, author and status) are as many as before: 3 to 11 % of the confirmations on the good network, 34 to 37 % on the poor one. The closed link adds none here: 7.0 to 7.1 % today, 6.2 to 6.9 % bundled, against 6 to 7 % in the same room without it.
- **The 16 confirmations a work round hands over:** at 100 pages 3 to 4 % of the frames are full. Joining all of one link, message and 25 ms would save 14 to 18 % of the ACK frames more, by calculation and at most.
- **About 40 % of the frames** at 50 and 100 pages are a page's own single confirmation, which no bundling joins.

### In real browsers

Chromium against the API server in memory, 10 runs, the machine 44 to 49 % busy at 7 pages and 83 to 88 % at 15.

| Pages, round | ACK frames  | ACK bytes | RTC bytes | Busiest page, kB | Median ms to `acknowledged` | Busiest page's processor share |
| ------------ | ----------- | --------: | --------: | ---------------- | --------------------------- | ------------------------------ |
| 7, 21100     | 12.0 → 8.3  |     −24 % |     −15 % | 12.3 → 8.6       | 69 → 94                     | 31 → 28 %                      |
| 7, 21101     | 12.5 → 8.9  |     −23 % |     −14 % | 12.0 → 9.5       | 75 → 105                    | 32 → 30 %                      |
| 7, 21102     | 13.0 → 9.8  |     −19 % |     −12 % | 12.0 → 8.5       | 71 → 98                     | 29 → 30 %                      |
| 15, 21110    | 41.4 → 32.7 |     −15 % |     −10 % | 24.3 → 15.1      | 317 → 499                   | 75 → 71 %                      |
| 15, 21111    | 42.6 → 27.1 |     −30 % |     −19 % | 22.8 → 17.3      | 321 → 379                   | 76 → 69 %                      |

- **The marks for the browsers hold:** nothing missed, given twice or reported wrongly on either side.
- **Browsers save about half of what the bench says** at the same sizes. In a browser confirmations arrive more spread out, so fewer meet the same mark. And a round's tree differs from T to B there, as joining takes real time: in round 21110 more pages relayed in B, so 12 % more confirmations were sent. The savings at 50 and 100 pages come from the bench alone and may be too kind in the same way.
- **One hold-up in B's round 21110:** 290 pairs took more than 500 ms, against 89 in T. Most of the longest were messages of its first five seconds. In the other round B had 37 and T 93. The cause was not found.

### The processor

The Adaptive ALM research's replay script is not on its branch, so its measurement was not repeated. The pages' processor share in the browser runs shows no clear difference: a mean of 18 to 19 % today and 17 to 19 % bundled at 7 pages, 34 to 35 % and 33 to 36 % at 15.

## What it adds, and what it could delete

- **Code:** 208 lines added in seven files of `packages/shared`, 112 of them in the new `al-ack-bundle.ts`. One wire type, one constant of 25 ms.
- **State, timers, database writes:** none.
- **It deletes nothing.** The single form stays for the WebSocket, for single confirmations and for older pages.
- **Before it could ship:** an older page does not know the new frame and refuses it, so its sender would hear nothing. Pages would have to state that they understand it, or all be updated first. This is not built.

## What the reviews found

Two sub-agents reviewed the bench and the code. **No protection was found broken**; signing, checking and the rules of what is one statement see the same single confirmations. Known and left as they are in this trial:

1. When one control of a round fails, each confirmation of its bundle is sent again alone. Extra frames, no loss.
2. A confirmation made just before its row ends may not be sent, as its wait passes the end. Seen by reading, not in a run.
3. The wait counts against the 250 ms that a best-effort send allows for its confirmation, up to 25 ms a relay.
4. A refusal (NACK) can overtake another page's confirmation, as only confirmations wait.
5. A leaf that ends with `subtree-complete` waits too.
6. A frame of 62 KB with a message id of 40 KB took 322 ms to decode. The largest frame in any run was about 6 KB.
7. The test port that drops confirmations (its `ack` rule) does not match a bundle.

## What failed, and what was not run

- **Five existing tests fail with the trial and were left so:** two in `rtc-control-boundary-observation.test.ts` (a bundle writes no `rtc-ack-submission` record for each confirmation) and three in `al-inbound-acknowledgement-evidence.test.ts` (they expect a confirmation without the wait; all pass with a mark of 1 ms).
- **Not run:** the conformance lane, Bun and PostgreSQL suites, any hosted run, 200 pages, browsers above 15 pages, browsers with a poor network or a closed link, IndexedDB with bundles, a clock that jumps back, a full channel.
- **The bench** was compared with browsers up to 30 pages only. It is used here for traffic and losses on the same seeds, not for whether today's way itself loses messages on a real server. Its simulated runs of B took 19 to 41 % more tasks, which is the bench's own count and not a page's work.

## Seen on the way, not built

- **`subtree-complete` after a passed-on `accepted`:** 43 to 55 % of today's ACK frames, already in the plan's table.
- **A larger page than 16** for a work round's confirmations: 14 to 18 % of the ACK frames left at 100 pages, at most.
