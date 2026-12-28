# Several confirmations in one frame: a trial on today's way

An adjustment from the table of [the plan](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), first proposed by the Adaptive ALM research. The maintainer was asked "Shall I have bundled confirmations tried in our
simulation, for measurement only?" and answered "Try bundling" (2026-12-27). **Nothing here is approved to ship**, and no pull request belongs to it. The code is on `claude/alm-bundled-confirmations`.

The cells, rounds and marks were committed before the first counted run. The blocks headed "Added", "The browser check" and the last two parts of the results came later, each before its own runs.

## In short

- **It works and nothing was lost.** On the bench it takes away 42 to 67 % of the confirmation frames and 21 to 32 % of the RTC bytes, more in larger rooms.
- **In real browsers, at 7 and 15 pages only, it saves less:** 21 to 39 % of the frames and 10 to 21 % of the bytes.
- **At 15 pages in browsers it does not make messages late, as far as 12 rounds can show.** In them the bundled way had fewer pairs over 500 ms than today's (3.8 against 6.0 %), as many over 3 s, and told `acknowledged` as soon. A smaller harm than about 2.6 points or 19 % would not have shown. On the bench `acknowledged` comes 19 to 123 ms later.
- **A busy page keeps up with about 30 % more:** one relay page alone in Chromium keeps up with 278 confirmations a second today and with 361 bundled, in a room of 30. The next rates tried, 306 and 389, were too much.
- **The frames themselves cost little.** Three quarters of the page's time goes to checking and storing. Bundling saves it for each frame and not for each confirmation, so joining that work as well could pay further. This was not tried.
- **The frames still grow with the room**, only more slowly. The hope that they would not did not come true.
- **Open:** rooms of 200, browsers above 15 pages, phones.
- **It is an adjustment, not a new way.** It cuts traffic and work. It does not make delivery more certain, so by the plan's marks it wins nothing alone.

**For the maintainer to decide**, nothing chosen here: stop and keep this as a result; or make it a candidate of its own in the plan's search; or first try joining the checks and the storing too.

## The problem

When a page passes a message on, it also passes on the confirmation of every page behind it, each in a frame of its own, and all of them again for each repeat. In rooms of 50 and 100 pages these are about 600 and 1,700 frames for
one message, about 60 % of all bytes. With one sender, one of its neighbours is past the maintainer's limit of 94 kB a second at 100 pages, and in some rounds of [the earlier measurement](alm-edge-reliable-rtc-large-room-today.md) at 50.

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
  arrives (`packages/shared/al-contracts/al-ack-bundle.ts`). All between, admission, the rules on what is one statement (D596, D601, D606), signing and checking (D582), sees the same signed statements from the same neighbour as today. The rebuilt frames have new ids and keep no trace or deadline of the single ones. Refusals (NACKs) and the WebSocket are untouched.
- **The size limits:** a frame that would pass 64 KiB or 256 confirmations is split in halves.
- **The wait:** a relay's confirmation is due at the next 25 ms mark of the clock. The queue's due time carries it, so there is no new state and no new timer. A page with nobody below it sends its `delivered` at once.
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

**On the bench the five marks hold in every pair of runs on the good network, and no run was void.** Mark 4 names no network: on the poor one, measured for losses only, B checked 11 % more signatures in one pair, past its 10 %.

Each cell gives the lowest and the highest run, today → bundled, for one message. "Busiest page" is its upload in kB for one message, so in kB a second at one message a second; the limit is 94.

| Pages, who sends     | ACK frames                  | ACK bytes    | RTC bytes    | Busiest page, kB      | Median ms to `acknowledged` |
| -------------------- | --------------------------- | ------------ | ------------ | --------------------- | --------------------------- |
| 7, all               | 13 → 7 to 8                 | −34 to −36 % | −21 to −23 % | 10 to 12 → 7 to 9     | 21 to 22 → 41 to 48         |
| 15, all              | 48 → 23 to 26               | −37 to −43 % | −25 to −29 % | 20 to 23 → 15 to 16   | 37 to 40 → 80 to 89         |
| 30, all              | 273 to 289 → 121 to 136     | −41 to −44 % | −26 to −29 % | 30 to 31 → 21 to 22   | 37 to 40 → 88 to 93         |
| 30, all, link closed | 270 to 272 → 120 to 125     | −43 to −44 % | −29 %        | 30 to 31 → 21 to 22   | 38 to 42 → 95 to 105        |
| 50, all              | 605 to 648 → 250 to 256     | −46 to −47 % | −29 to −31 % | 45 to 50 → 28 to 30   | 54 to 57 → 128 to 136       |
| 50, one              | 627 to 649 → 253 to 260     | −46 %        | −29 to −31 % | 69 to 83 → 31 to 40   | 55 to 62 → 135 to 180       |
| 100, all             | 1,682 to 1,726 → 565 to 567 | −51 to −52 % | −31 to −32 % | 74 to 75 → 43 to 45   | 81 to 88 → 170 to 187       |
| 100, one             | 1,681 to 1,798 → 567 to 598 | −52 %        | −31 to −32 % | 106 to 184 → 65 to 66 | 84 to 89 → 172 to 191       |

- **Truth:** in the 20 pairs on the good network, and the 2 with the slower server, nothing was missed, given twice or wrongly told `acknowledged`, on either side.
- **Told `expired`: 126 messages on each side**, of about 4,200. In 110 (T) and 109 (B) a page had joined less than a second before and was counted though it could not confirm in time; in 16 and 17 a page had just left. In about 100 of them on each side every listed page did get the message. The count of wrong reports excuses all of these, because some listed page left within the 30 s, so "none told undelivered" is a weak mark here. It is alike on both sides.
- **The wait can lose a race against a relay that leaves.** 22 messages on the counted good runs were `acknowledged` on one side and `expired` on the other, 11 each way. One was traced (`p85-1`, round 21050): today a page's confirmation left by another neighbour after 5 ms, bundled it waited and went only to the relay that had left 37 ms before the message was sent. The message had arrived; the sender was told `expired`. Of the 30 messages of the counted runs sent just after a page had left, 16 were `acknowledged` today and 15 bundled, so no net loss shows, but the cost is real.
- **Late pairs:** 358 (T) and 349 (B) of about 77,400.
- **The limit of 94 kB:** on the bench, in two rounds and calculated from one message every 4 s, today's way is over it at 100 pages with one sender and bundled is under it. At 7 and 15 pages the busiest page saved as much in browsers as on the bench; at 100 nobody has compared them. At 200 pages nothing was run.
- **Growth with the room:** from 30 to 100 pages the frames grow about with the power of 1.2, today 1.5. They still grow because the confirmations of the pages behind a relay do not arrive together, and because of the pages' own single ones, below.
- **Data frames and signatures** made and checked are the same within about 1 % on the good network, as each confirmation is still checked alone.
- **The server's traffic** is the same or nearly so in 18 of the 22 pairs. In the others the confirmations sent to the server differ both ways: 3.8 → 4.3 and 9.8 → 10.8 a message, and 1.4 → 0.9 twice.
- **With a server twice as slow** (one pair at each 50-page cell): ACK frames 620 → 240 and 536 → 212, nothing missed, given twice or reported wrongly on either side.
- **The poor network, 30 pages, for losses only:** nothing missed or reported wrongly on either side in both pairs. ACK bytes fall by only 19 and 22 %.

**What bundling leaves:**

- **Repeats** (same page, neighbour, message, author and status) are as many as before: 3 to 11 % of the confirmations on the good network, 34 to 37 % on the poor one. The closed link adds none here: 7.0 to 7.1 % today, 6.2 to 6.9 % bundled, against 6 to 7 % in the same room without it.
- **The 16 confirmations a work round hands over** hardly matter: at 100 pages 3 to 4 % of the frames are full, and a larger number would save about 3 % of the frames at most. Joining everything of one link, message and 25 ms, across work rounds, would save 14 to 18 %, by calculation.
- **About 40 % of the frames** at 50 and 100 pages are a page's own single confirmation, which bundling hardly ever joins.

### In real browsers

Chromium against the API server in memory, 10 runs, the machine 44 to 49 % busy at 7 pages and 83 to 88 % at 15.

| Pages, round | ACK frames  | ACK bytes | RTC bytes | Busiest page, kB | Median ms to `acknowledged` | Busiest page's processor share |
| ------------ | ----------- | --------: | --------: | ---------------- | --------------------------- | ------------------------------ |
| 7, 21100     | 12.0 → 8.3  |     −24 % |     −15 % | 12.3 → 8.6       | 69 → 94                     | 31 → 28 %                      |
| 7, 21101     | 12.5 → 8.9  |     −23 % |     −14 % | 12.0 → 9.5       | 75 → 105                    | 32 → 30 %                      |
| 7, 21102     | 13.0 → 9.8  |     −19 % |     −12 % | 12.0 → 8.5       | 71 → 98                     | 29 → 30 %                      |
| 15, 21110    | 41.4 → 32.7 |     −15 % |     −10 % | 24.3 → 15.1      | 317 → 499                   | 75 → 71 %                      |
| 15, 21111    | 42.6 → 27.1 |     −30 % |     −19 % | 22.8 → 17.3      | 321 → 379                   | 76 → 69 %                      |

- **The marks set for the browsers hold:** nothing missed, given twice or reported wrongly on either side. Five pairs, two of them at 15 pages, cannot show a rare failure.
- **The delay had no mark here.** Round 21110 came 182 ms later and would have missed the 150 ms of the bench.
- **Browsers save about 55 to 65 % of the bytes the bench saves** at the same sizes. In a browser confirmations arrive more spread out, so fewer meet the same mark. And a round's tree differs from T to B there, as joining takes real time: in round 21110 more pages relayed in B, so 12 % more confirmations were sent. The savings at 50 and 100 pages come from the bench alone and may be too kind in the same way.
- **One hold-up in B's round 21110:** 290 pairs took more than 500 ms, against 89 in T. Most of the longest were messages of its first five seconds. In the other round B had 37 and T 93, so 327 and 182 over both. Fifteen pages were therefore repeated, below: today's way shows runs like it by itself.

### Fifteen pages again: is a message later with bundling?

The coordinating session asked for this repeat, because B's round 21110 made 290 pairs late against 89. **Set before the first run:**

- **12 rounds**, 21200 to 21211, each with three runs on one seed: today's way twice (T and T′) and B once. B comes first, second and third in turn. 15 pages, every 2.5 s, as before. T against T′ shows what chance alone gives.
- **A round is void** when the machine was more than 90 % busy in any of its runs. It is replaced by the next unused round, up to 21217.
- **Three measures of each run:** the share of pairs later than 500 ms, the share later than 3 s, and the median time to `acknowledged`.
- **The test:** if bundling changes nothing, B could be any of a round's three runs. So B's excess over the mean of T and T′, summed over the rounds, is compared with all 3^12 ways to choose one run in each round. The median is compared by its logarithm.
- **B is worse beyond chance** when the one-sided p of a measure is under 0.05 after Holm's correction for three measures. If none is, the page says how large a difference these rounds would have found in 8 of 10 cases.
- **A hold-up** is a run with more than 5 % of its pairs later than 500 ms. They are counted for each way and traced whatever the test says.
- Any lost message, one given twice or one wrongly told `acknowledged` is traced and reported at once.

**Result: bundling is not worse in any of the three.** 12 rounds count, 36 runs:

| Measure                                                       |  Today | Today again | Bundled | p for "bundled is worse" | Harm that 12 rounds find in 8 of 10 cases |
| ------------------------------------------------------------- | -----: | ----------: | ------: | -----------------------: | ----------------------------------------- |
| Pairs later than 500 ms                                       |  6.2 % |       5.9 % |   3.8 % |                    0.996 | 2.6 points more                           |
| Pairs later than 3 s                                          | 0.49 % |      0.34 % |  0.44 % |                     0.39 | 0.24 points more                          |
| Mean over the rounds of the run's median ms to `acknowledged` |    394 |         419 |     396 |                     0.75 | 19 % longer                               |

- **Fewer late pairs:** bundled was below both of today's runs in 8 of 12 rounds and above both in one. Whether it is better was not the question set, so this is a sign and not a proof.
- **Hold-ups are today's own:** 12 of today's 24 runs and 3 of the 12 bundled ones had more than 5 % of their pairs late. Round 21110's 7.0 % lies inside today's range, up to 12.5 %.
- **When they happen:** in the room's first 4 s (14 to 16 % of the pairs late today, 10 % bundled) and within 2.5 s of a page joining (10 to 11 %, 6 %), before or after. At all other times it is 2 to 3 %. In round 21110 it was the same: 38 % late in the first 4 s and 10 % near a join. The three bundled ones are rounds 21201 (5.4 %), 21203 (7.6 %) and 21215 (8.7 %, and there `acknowledged` came at 656 ms against 416 and 430); in each of the three a run of today's way was held up too. Nothing in the records points to bundling as the cause. The machine is nearly full at 15 browsers, and opening a page takes much of it.
- **The traffic** agrees with the first rounds: 27 to 39 % fewer ACK frames and 14 to 21 % fewer RTC bytes than the mean of today's two runs.
- **Nothing** was missed, given twice or wrongly told `acknowledged` in the 36 runs.
- **Six of 18 rounds are void**, a run being more than 90 % busy: 21202, 21205, 21206, 21211 to 21213. Three of them were at first taken as valid, as the script compared a rounded share, and their results had been seen by then. The written rule was applied and 21215 to 21217 took their place. In 21202 one of today's runs, at 98 %, missed 31 pairs, 30 of them to two pages that had joined late.

### How many confirmations a second does one page keep up with?

**Set before the counted runs, after trying both instruments out.** Two instruments, each with the page's real code:

1. **One page alone in Chromium**, with the replay of the Adaptive ALM research (`playground/alm/confirmation-capacity-replay/` on `claude/alm-shed-trial`): recorded frames of a relay with five neighbours in a room of 30, and of one in a room of 50, arrive at a chosen rate. Three ways: today (T), bundled with the arriving confirmations single (B1), and bundled with those of one child joined by up to 16 (B2). B1 and B2 were meant as the two ends between which a room of bundling pages lies.
2. **One page in a simulated room in Node** (`relay-load/`): the busiest relay's work takes the time it really takes this machine, all other pages answer at once and repeats happen.

- **Load:** 3 to 9 publishers of 3 messages a second for 30 pages and 2 to 6 for 50, 20 s, three runs of each way and rate, the ways in turn with their order rotated. Nothing else runs meanwhile.
- **A run keeps up** when the page sent at least 95 % of the confirmations due while messages still came, and half of the messages had their last one within 500 ms. A way keeps up with a rate when at least two of its three runs do.
- **Two answers for each way:** the highest rate it keeps up with below its first failure, and the confirmations a second it sends when overloaded (the median at the highest rate).
- **In Node** the same marks, with rates of 10 to 60 messages a second from five senders at 20 pages, two seeds. The first pair of runs, at 30 pages, showed that the tool did not count the work a page does as a frame arrives. That was mended, those runs do not count, and the room is 20 pages because a run at 30 takes ten minutes and more. Confirmations sent for the first time and repeats are counted apart.
- **Where the time goes** comes from sampled profiles of runs that give no rate: checking, storing, signatures, reading and writing frames, the rest.

**Added after the first runs in Chromium, set before its own:** the replay's relay put 3 to 4 confirmations in a frame at 30 pages. The busiest relays on the bench reach 1.9 to 3.1 there, and at 15 pages in browsers 1.4 to 2.0. So the replay joins too much, because all confirmations of a child arrive in one instant. A second set has them arrive one after another, 25 ms apart, and for bundling in twos, 50 ms apart; tried out, that gives 2.1 to 2.3 in a frame. T against B, 4 to 8 publishers at 30 pages, 4 and 6 at 50, three runs each, the same marks.

**Added after the recount, set before its own runs:** no rate between 285 and 417 a second had been tried, and arrivals in twos favour bundling. A third set, at 30 pages, has 8 publishers and raises their rate in six steps, from 278 to 417 confirmations due a second. Three ways: today; bundled with the arrivals exactly as today's, single and 25 ms apart; and bundled with arrivals in twos. Relays on the bench and in browsers lie between the last two. Three runs each, order rotated, the same marks. **The limit of a way** is the highest rate it keeps up with below its first failure.

Two faults of the replay were mended first. It recorded arriving confirmations as single only, hence B2. And it never started the page's queue engine, which every real page does, so work that waits for a mark could stay lying at the end of a run.

**Result: the limit of one page alone in Chromium, 30 pages.** Three runs each; the median confirmations a second sent, and the median ms from a message's arrival to its last confirmation:

| Due a second | Today         | Bundled, arrivals as today's | Bundled, arrivals in twos |
| ------------ | ------------- | ---------------------------- | ------------------------- |
| 278          | 276, 301 ms   | 277, 229 ms                  | 277, 225 ms               |
| 306          | behind, 1.0 s | 304, 243 ms                  | 304, 221 ms               |
| 334          | behind, 1.7 s | 332, 267 ms                  | 331, 237 ms               |
| 361          | behind, 2.9 s | 357, 319 ms                  | 355, 284 ms               |
| 389          | behind, 3.5 s | behind, 1.0 s                | behind, 0.7 s             |
| 417          | behind, 4.5 s | behind, 1.5 s                | behind, 1.5 s             |

- **The limit is 278 today and 361 bundled, 30 % more**, whichever way the confirmations arrive. That is about 16 and 21 messages a second through this relay. Every row is three runs of three.
- **The relay did not join more than a real one:** 1.8 to 1.9 confirmations in a frame with arrivals as today's, 2.2 to 2.4 in twos. Busy relays at 15 pages in browsers have 1.4 to 2.0.
- **At 278 a second** the page is 97 % busy today and 81 % bundled.

**The two earlier sets, with coarser steps.** Confirmations a second that the page sent, the median of three runs, every one of which sent all its confirmations in the end:

| Room, due a second | Arrivals | Today       | Bundled, arriving single | Bundled, arriving joined |
| ------------------ | -------- | ----------- | ------------------------ | ------------------------ |
| 30 pages, 285      | spread   | keeps up    |                          | keeps up                 |
| 30 pages, 417      | spread   | 292         |                          | **383** (+31 %)          |
| 50 pages, 240      | spread   | keeps up    |                          | keeps up                 |
| 50 pages, 522      | spread   | 289         |                          | **380** (+31 %)          |
| 30 pages, 285      | at once  | 253, behind | keeps up                 | keeps up                 |
| 30 pages, 537      | at once  | 253         | 305 (+21 %)              | 412 (+63 %)              |
| 50 pages, 240      | at once  | keeps up    | keeps up                 | keeps up                 |
| 50 pages, 522      | at once  | 248         | 301 (+21 %)              | 429 (+73 %)              |

- **The rows "spread" are the ones to use**, with arrivals in twos for bundling. The rows "at once" join 3 to 6.
- **At 50 pages** the page sends 31 % more when overloaded. Its limit was not looked for.

**Results, one page in a simulated room of 20 pages in Node.** Only 10, 20 and 30 messages a second were run, as both ways were full at 20:

| Messages a second, seed | First confirmations a second, today → bundled | Repeats a second | Work for one confirmation, ms | Median ms from sending to the page's last confirmation |
| ----------------------- | --------------------------------------------- | ---------------- | ----------------------------- | ------------------------------------------------------ |
| 10, 1                   | 103 → 91 (all that was due)                   | 10 → 4           | 7.0 → 6.3                     | 74 → 59                                                |
| 10, 2                   | 96 → 109 (all that was due)                   | 5 → 6            | 7.2 → 5.9                     | 61 → 67                                                |
| 20, 1                   | 131 → 155                                     | 1 → 2            | 7.6 → 6.2                     | 259 → 81                                               |
| 20, 2                   | 126 → 153                                     | 0 → 1            | 7.9 → 6.4                     | 778 → 114                                              |
| 30, 1                   | 100 → 115                                     | 6 → 8            | 9.4 → 8.2                     | 10,054 → 9,778                                         |
| 30, 2                   | 92 → 126                                      | 8 → 6            | 10.0 → 7.7                    | 12,857 → 7,500                                         |

- **It points the same way:** 10 to 23 % less work for one confirmation. The two ways differ in tree and relay here, so single rows are rough. The two ways ran side by side on the four cores, against the rule that nothing else runs; both had the same company. One confirmation takes twice the time it takes in Chromium, as all pages share one memory that has to be cleaned; the rates are not a browser's.
- **At 20 a second one of two seeds keeps up for each way**, by the marks. For bundled the other one missed by a hair, 94 % sent in time.
- **Far above what the page can do, messages ran out unconfirmed on both ways:** 238 of 600 today (seed 2) and 107 of 600 bundled (seed 1) were told `expired`. Whether those had arrived was not looked at. The tool did not yet say whether the page had caught up when these runs ended, so the last column may be too kind at 30 a second.
- **Repeats were few**, 0 to 9 % of the confirmations. The 35 to 58 % that the Adaptive ALM research recorded in dropouts do not arise when nobody leaves. What bundling does to a page in a dropout was not measured.

**Where the page's time goes in Chromium**, from sampled profiles of 20 s each, by the innermost module that names a purpose, so a rough split. All had the arrivals at once:

| Part                                           | Today      | Bundled    |
| ---------------------------------------------- | ---------- | ---------- |
| Storing and the work queue                     | 37 to 40 % | 33 to 38 % |
| Checking the form, sizes and stored values     | 35 to 41 % | 32 to 44 % |
| Signatures, without what runs on other threads | 7 to 8 %   | 8 to 9 %   |
| Reading, writing and handing over frames       | about 1 %  | about 1 %  |
| The rest: other code, memory cleaning          | 15 to 18 % | 14 to 20 % |

- **A frame less saves 0.7 to 1 ms, and a confirmation still costs 1.4 to 2 ms**, arriving and leaving together, by fits over the runs below the limit; the range is that of the fits tried. What a frame costs is not its reading and writing but its own checks and stored rows.
- **So joining work could pay more than joining frames.** Bundled confirmations are still admitted, checked and stored one by one, and that is about three quarters of what is left. How much of it one shared step could save was not measured.
- **What these runs lack:** a real connection's encryption and network work, a game beside it, a phone, IndexedDB, a dropout, rooms under 20 or above 50 pages. In Node 45 and 60 messages a second were not run.

The figures of every run are in [the folder beside this page](alm-edge-reliable-rtc-bundled-confirmations-runs/): `first-part.csv`, `browsers-15-pages.csv`, `one-page-in-chromium.csv` and `one-page-in-node.csv`. `chromium-replay.patch` is what was changed in the replay at `1ae6f3e3`; without the switches `SPREAD`, `BUNDLE_IN`, `BUNDLE_PAGE` and `RATE` it runs as before, except that the queue engine is started.

## What it adds, and what it could delete

- **Code:** 208 lines added in seven files of `packages/shared`, 112 of them in the new `al-ack-bundle.ts`. One wire type, one constant of 25 ms.
- **State, timers, database writes:** none.
- **It deletes nothing as built.** The WebSocket needs the single form. Over RTC a bundle of one could replace it, which was not tried.
- **Older pages:** one refuses the new frame silently. While old and new builds share a room, the confirmations sent through an older page in a bundle are lost: messages arrive, but the sender repeats, hands over to the server or reports them unconfirmed (read from the code, not run). Earlier breaks of this kind were accepted until the page reloads (`docs/rallar-alm-limits.md`); the maintainer would decide whether that is enough.

**With the other adjustments of the plan's table:**

- **Not passing on `subtree-complete`:** the savings do not add up, as one more confirmation in a bundle costs 327 bytes and not 1,323. What is left to save was not calculated.
- **A resend wait that follows the round trip:** the 25 ms a relay enter what it measures, so the two have to be tried together.
- **A shorter life for confirmations** (the Adaptive ALM research's patch) does not fit this form yet: the frame would have to carry the deadline.
- **The two ends** confirm in another form. Nothing here speaks about them.

## What the reviews found

Four sub-agents reviewed the bench, the code, the figures (counted again from the raw records) and the fit with the plan; their corrections are in this page. **No protection was found broken.** Known and left as they are in this trial:

1. When one control of a round fails, each confirmation of its bundle is sent again alone. Extra frames, no loss.
2. A confirmation made just before its row ends may not be sent, as its wait passes the end. Seen by reading, not in a run.
3. The wait counts against the 250 ms that a best-effort send allows for its confirmation, up to 25 ms a relay.
4. A refusal (NACK) can overtake another page's confirmation, as only confirmations wait.
5. A leaf that ends with `subtree-complete` waits too.
6. A frame of 62 KB with a message id of 40 KB took 322 ms to decode. The largest frame in any run was about 6 KB.
7. The test port that drops confirmations (its `ack` rule) does not match a bundle.

## What failed, and what was not run

- **Five existing tests fail with the trial and were left so:** two in `rtc-control-boundary-observation.test.ts` (a bundle writes no `rtc-ack-submission` record for each confirmation) and three in `al-inbound-acknowledgement-evidence.test.ts` (they expect a confirmation without the wait; all pass with a mark of 1 ms; which and how many fail changes from run to run, 2 to 6 were seen).
- **The changed-files style check gives five warnings:** two because the decoder file `al-control-value-codec.ts` passes its limits, three on `unknown` in test files.
- **Passed:** the type checks of `packages/shared` and of the tests (errors only in installed packages' own type files), the public API snapshots, the browser bundle boundaries, the direct-write check and the trial's own tests.
- **Not run:** the conformance lane, Bun and PostgreSQL suites, any hosted run, 200 pages, browsers above 15 pages, browsers with a poor network or a closed link, IndexedDB with bundles, a clock that jumps back, a full channel.
- **The bench** was compared with browsers up to 30 pages only. It is used here for traffic and losses on the same seeds, not for whether today's way itself loses messages on a real server. The bench's own count of tasks was 15 to 38 % higher for B on the good network and 22 to 28 % lower on the poor one, which says nothing sure about a page's work. Its server logged `RTC RTT endpoint peer expiry is invalid` four times on each side.

## Seen on the way, not built

- **`subtree-complete` after a passed-on `accepted`:** 43 to 55 % of today's ACK frames by the plan's table. The recount here found 12 to 15 % when both must have the same author. The two definitions should be compared before anybody builds on the figure.
- **Confirmations handed to a relay that has just left** were not sent again by another way in the one message traced (`p85-1`, bundled), so the sender heard `expired` for a message that had arrived. Whether today's way loses its 11 for the same reason was not traced.
- **A page that has just joined is counted at once**, and most messages told `expired` on the bench come from that.
