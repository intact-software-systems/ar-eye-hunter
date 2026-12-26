# May a bench without a browser stand in for the browser runs?

Step 1 of [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed). The bench loads the
trial's own page once for each player, and the real API server, into one Node process. The network, the clock and the
browser are simulated, and nothing of ALM.

Two ways are compared, by the names of the plan's table: **T**, today's default (`today-fallback`), and **E**, the new
design without the cache (`ends-only`, confirming after 50 ms).

**Status: done.** Four judgements were made, each on seeds of its own. The marks were committed before the first and never changed.

## The answer

**The bench may be used for some things and not for others.** What it shows about _why_ a message is late or lost, and about traffic, comes out as in the browser. How _often_ that
happens, and how long things take on a bad network, does not come out well enough.

| Question to the bench                                                                      | May it be used? | Why                                                                                         |
| ------------------------------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------- |
| Does a way lose a pair, repeat one or tell a wrong outcome, on good and mobile-like        | Yes             | Held in all four judgements                                                                 |
| What makes a pair late, by which path and after which wait it arrives, on the good network | Yes             | The known facts came out by themselves in all four                                          |
| ACK frames and RTC bytes a message                                                         | Yes             | Within 11 % on the good network at 7, 15 and 30 pages, 18 % on the bad ones                 |
| Copies the server sends on                                                                 | Roughly         | Within a factor of 2, no better                                                             |
| How often today's long tail occurs                                                         | **No**          | Failed. 0.24 to 0.36 % of the pairs at 7 pages against 0.57 %. The bench **flatters today** |
| Percentiles on a bad network, and how many pairs the new design misses on poor             | **No**          | Failed in three judgements of four                                                          |
| Anything that comes from a busy processor                                                  | **Never**       | The code takes no time in the bench                                                         |

**The largest rooms are practical** ([time and memory](#time-and-memory-at-50-100-and-200)): 100 pages that all send, and 200 with one sender.

### What this means for the marks of step 2

| Mark                                                 | Can the bench judge it?                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 99.9 % within 3 s, good network                      | **Only a fail.** The bench shows too few late pairs, so a way that misses the mark there misses it in the browser too. A pass proves nothing near the limit: at 30 pages the bench has 0.05 to 0.17 % of today's pairs later than 3 s, the browser 0.44 %, most of them from a full machine                    |
| 99th percentile and slowest                          | **No.** On the good network the 99th percentile only says whether more than 1 % of the pairs needed a repair, and leaves out all time of the processor. On a bad one the family failed. The wait behind the slowest pair is right (8.0 s and 2.0 s against 8.5 and 2.2), what a full machine adds is not there |
| Traffic within a quarter of today's: bytes a message | **Yes, on the good network.** The new design's share of today's bytes at 7, 15 and 30 pages is 0.94, 0.98 and 0.61, against 0.95, 0.98 and 0.58. On mobile-like and poor it is 0.78 and 0.68 against 0.90 and 0.78, so not to a quarter                                                                        |
| The busiest page                                     | **Not shown.** No mark was set for it. Its bytes under the new design are 0.97, 1.05 and 0.61 of today's, against 0.77, 1.06 and 0.42 in the few browser runs at hand                                                                                                                                          |
| The server's copies                                  | **Not within a quarter**, since a factor of 2 is all that held. That a way uses the server not at all is certain                                                                                                                                                                                               |
| The poor network                                     | **No figure.** Only the direction: today missed none in 42 rounds, the new design some in every set                                                                                                                                                                                                            |

Above 30 pages nothing was compared with a browser. That the bench holds at 7, 15 and 30 makes it likely, and does not prove it.

## What is real and what is simulated

**Real:** the trial's page, bundled as for the browser and loaded once a player, with all of Rallar's client, its receipts, relays and resends, the trial's own ledger, every signature made and checked, and its
IndexedDB rows; the API server with its planner, queues and SQL, on PGlite as in the browser trial; the churn, the conditions, their stalls, seeds and losses, and the judge, all shared with the trial. No production code was
changed, and none needs to be.

**Simulated:**

| Part             | How                                                                                                                                                        | What it hides                                                                                                             |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Time             | One virtual clock. Code runs in no time                                                                                                                    | All CPU: queues on a busy page, a late ledger, and the bursts of a full machine that the browser runs showed at 15 and 30 |
| Data channels    | Ordered and reliable over lossy datagrams, with the window, timers and answers of Chromium's SCTP, checked against single hops in Chromium                 | Everything else of WebRTC: ICE paths, relays (TURN), key exchange, bandwidth estimates                                    |
| Peer connections | Offers, answers, glare, states, and how each end hears of a close, measured in Chromium. 300 ms are added before a link opens, for the work of a real page | How that time varies                                                                                                      |
| WebSocket, HTTP  | Delayed and stalled by the trial's own rules. They lose nothing, as in the trial                                                                           | Compression, connection set-up                                                                                            |
| Bun's listener   | Requests and sockets reach the server's handlers directly                                                                                                  | The server's own load and its limits for slow sockets                                                                     |
| A closing tab    | The page hears `pagehide` and ends its links; the server hears of it 300 ms later                                                                          |                                                                                                                           |

A link that never opens, or that a test closes on purpose, can be simulated but no command for it exists yet. One sender or all pages can send. A new way needs an entry in the trial's page and nothing in the bench.

## Why the bench shows too little of today's tail

The question of the plan's session was whether a busy machine makes a joiner's layout and links come later in the browser, so that more sends fall into the gap. **That is true, and it does not explain the difference.**

"The gap" runs from the first message that names a joiner to the first room frame that reaches it. T, good, 7 pages:

|                                                        | Browser, 4 runs | Bench, 10 runs of the last check |
| ------------------------------------------------------ | --------------: | -------------------------------: |
| Length of the gap, median                              |     about 1.0 s |                           0.85 s |
| Messages sent in it, for each join                     |             6.8 |                              5.3 |
| Of the pairs sent in it, the share later than 5 s      |        **42 %** |                         **30 %** |
| Pairs later than 5 s a run: in the gap, after a leaver |       12.0, 4.0 |                         6.1, 3.1 |

- **Tested on three tuning rounds, by making the bench slower.** With links that open 200 ms later the gap grew to 0.90 s, and with a server path 80 ms slower to 1.08 s, longer than in the browser. More messages fell into it, 6.3 and 7.3 a join. The number that ended in
  the tail did not grow: 18 as it is, 16 and 18. So a longer gap alone gives no more long tails.
- **What is left is that a message sent in the gap goes wrong more often in the browser.** The likely place is the order in which the pages of a room take the new layout, which spreads more when each of them is busy. **The records cannot tell:** they do not
  hold when a page accepted a layout. A browser run that notes it would.
- The browser's four runs include two that shared the machine with other work. Without them its share is 48 %.

## Time and memory at 50, 100 and 200

One run each, good network, joins and leaves as in the browser runs, on a machine with four cores with two to four runs beside each other. **These runs show that it works. Their figures are no findings and no comparison**, and they were made before the
faults of the review were repaired.

| Pages | Who sends, messages | Forming the room | Running it, T / E | Peak memory, T / E |
| ----: | ------------------- | ---------------: | ----------------: | -----------------: |
|    50 | all, 48             |            1 min |         5 / 3 min |       2.2 / 1.8 GB |
|   100 | all, 101            |            4 min |       29 / 17 min |       5.2 / 3.5 GB |
|   200 | one page, 4         |           14 min |         6 / 5 min |       4.0 / 3.8 GB |

All messages arrived once. At 200 the run sent 4 messages, too few for any figure. A run at 200 pages where all send was not made; with 100 pages a message costs 10 to 18 s of real time. A mark of 99.9 % needs some 10,000 pairs for ten late ones, which is 100
messages at 100 pages. Pairs of one message are not independent, so it needs several rounds.

## Adjustments seen

For the list in the plan. None was built.

| Adjustment                                                                    | Where        | Evidence                                                                                                                                                                              | How to test it                                                                                  |
| ----------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Do not hand a message to the server when all it still waits for have left     | Today        | In two browser rounds at 7 pages 45 of 92 messages sent to the server, at 15 pages 19 of 37, had only a leaver missing. In the bench 178 of 300 and 95 of 213                         | On the bench: server copies a message, and that no page which stayed misses one                 |
| Let a resend pass a relay that has finished (known, option A of D1215)        | Today        | All 62, 196 and 8 pairs of the long tail at 7, 15 and 30 pages had every resend end at pages that had the message                                                                     | On the bench, at 7 to 30 pages                                                                  |
| Send again when a route or a link opens, and not only when the timer runs out | The two ends | All late pairs of the good network came at about 2 s, the timer, with some 50 refusals for a missing route a run. In 274 of 590 a page of the pair had just joined                    | On the bench: the share later than 1 s                                                          |
| Send room state in smaller pieces                                             | The server   | Forming a room of 200 and running it brought each page 3.7 MB over its WebSocket before compression, beside the messages, 730 MB for the room. 0.9 MB at 50. The same under both ways | Count it by type at 50, 100 and 200 on the bench. It says nothing yet about the compressed size |

## Limits, and what was not checked

- **Four judgements, not one.** Three found faults of the bench, which were repaired from measurements and not toward a figure. Still, a bench that is repaired until it agrees earns less trust than one that agrees at once.
- **Only failures were searched for causes.** A fault that moves no judged figure may still be there.
- **The new design's misses on poor come in lumps.** Over the 24 rounds of the last two sets it missed 0.9 % of the pairs, near the browser's 0.7 %, but a set of 12 rounds can show anything from about 0.2 to 1.9 %. More rounds could make this family usable. That was not tried.
- The published browser runs are not stored, so they were compared by their tables. My own browser runs are 2 rounds at each bad network and at 7 pages, and 1 at 15 and at 30.
- Not run: a link closed on purpose, the ends with a cache, plain `rtc`, more than 5 links a page, other message sizes, one sender below 200 pages.
- WebRTC's settings were read in a public copy of its source, not at the origin.

## How to run it

`npx tsx tests/playwright/alm/edge-reliable-rtc/room-bench/main.ts --arm today-fallback --pages 7 --round 0` makes one run in one process, with the options of the browser runs. `summarize-runs.ts <directory>...` beside it prints the figures of
stored runs, of the bench or the browser, and each load as a multiple of today's. The stored runs are not in the repository.

# How the bench was judged

## Written before the comparison

### Which runs tune the bench, and which judge it

| Use   | Cells                                                                                 | Seeds                                                                                                                                                                        |
| ----- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tune  | good, mobile-like and poor at 7 pages; good at 15 and 30                              | Rounds 2000 to 2099, my own browser runs (a round r has the seed r + 1000). **Only** the time a link takes to open and to close, and the delay of a single hop, may be tuned |
| Judge | The five cells of the [hand-over comparison](alm-edge-reliable-rtc-early-handover.md) | The seeds of its counted rounds: 1400 to 1409; 1420 to 1422, 1424 to 1426; 1441 to 1444; 1450 to 1455; 1460 to 1465                                                          |

A bench round with a seed has the network plan and the order of leavers of the browser round with that seed. No setting is
changed after the first judged run. If one has to be, the judged cells are run again on new seeds, and this page says so.

### The known facts, which must come out by themselves

If one of these fails, the bench is not to be used until the reason is found.

1. **Today's long tail.** Good, 7 pages, T: of the pairs later than 5 s at least 80 % were brought by the server 7.5 to 8.7 s
   after the send, at least 60 % went to a page that had joined less than 3 s before the send, and in at least 80 % no copy of a
   resend reached that page.
2. **The new design's repair.** Good, 7 pages, E: at least 80 % of the pairs later than 0.5 s arrive 1.9 to 2.3 s after the send.
3. **ACK frames a message.** 13.3 and 9.6 at 7 pages within 15 %; 44.7 and 33.4 at 15 within 20 %; 297.9 and 85.9 at 30 within 25 %.
4. **The poor network.** T misses no pair. E misses some: 0.2 to 2.5 % of the pairs (0.7 and 0.8 % in the browser).

### The figures, by family

A family is trusted only when it holds in every cell named. One that fails is not to be used, and the others may be.

| Family                 | Holds when                                                                                                                                                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loss and truth         | No pair missed, none given twice, no message told `acknowledged` that a page missed, in every cell but E on poor                                                                                                                                     |
| Tail, good network     | At 7 and 15 pages: T's share of pairs later than 5 s within a factor of 2 of the browser's (7: 0.57 %. 15: 0.4 % without the burst of round 1422). E has no pair later than 3 s, and at 7 its share later than 0.5 s is within a factor of 2 (3.4 %) |
| Delay on a bad network | mobile-like and poor, T and E each: median, 95th and 99th percentile within a factor of 1.5. On poor, E's 95th percentile is at least 1.5 times T's                                                                                                  |
| RTC load               | ACK frames as above. RTC bytes a message within 15 % at 7, 20 % at 15, 25 % at 30, on the good network, and within 25 % on the bad ones                                                                                                              |
| Server load, T         | Copies of data the server sent on a message within a factor of 2 in every cell (0.28, 1.59, 2.37, 0.94, 4.17). At 15 the burst round counts in the browser's figure                                                                                  |

### What is left out on purpose

- **Every time that comes from a busy processor.** The bench's code runs in no time at all. So the median and the 95th percentile on the
  good network, the pairs later than 0.5 s at 15 and 30 pages, and the time until `acknowledged` there are not judged.
- CPU, signatures' cost, and how late the ledger runs on a page's engine.

## The first judgement: two families failed

64 runs at commit `5889024b`, the settings frozen before. All four known facts held. Three families held: loss and truth, the tail on the good network, and
the RTC load. Two failed, by the letter of the marks above:

| Family                 | What failed                                                                                                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server load, T         | At 15 pages 0.61 copies a message against 1.59. The other four cells held (0.17, 1.34, 1.14 and 3.96)                                                                                                     |
| Delay on a bad network | One figure of twelve: E's 99th percentile on poor is a missed pair, against 27.9 s, because the bench missed 1.6 % of the pairs there and the browser 0.7 %. The other eleven were within a factor of 1.4 |

**The server load had a fault of the bench behind it.** In the browser runs a page stops answering when it is noted as gone, and the server hears of it only some
200 to 350 ms later. Until then the other players name it in their messages, which nobody can confirm, and T hands those to the server. The bench told the
server at once. This was found on the tuning rounds, by the messages themselves. A first correction, which let the page answer until the end, changed nothing. The
second gives 37 messages handed over on round 2020, where the browser had 37, and 0.93 copies a message against 0.94.

**No fault was found behind the poor network's misses**, and nothing was changed for them. In the 6 rounds they were 0, 4, 14, 16, 10 and 1, and in the browser 13 of 21 came from one round.

## Written before the second judgement

- One setting is new: the server hears of a closed tab 300 ms after it. Everything else is as it was.
- New rounds, used by nothing before: good at 7 pages 3400 to 3409, at 15 pages 3420 to 3425, at 30 pages 3440 to 3443; mobile-like 3450 to 3455; poor 3460 to 3471.
  Poor gets 12 rounds in place of 6, since its misses come in lumps.
- The marks stay word for word as they are above. This is a second try, so a family that only just holds has earned less trust than its mark says.

## The second judgement: failed too

76 runs at commit `8fa35a19`. The known facts, loss and truth, the RTC load and the server load held, the last one only just at 15 pages (0.81 against 1.59).

- **Delay on a bad network failed again**, by the same figure: on poor E missed 98 of 5,274 pairs, 1.9 %, where the browser runs missed about 0.7 %. Seen twice, that is no chance.
- **The tail on the good network stood on the edge**: T had 0.284 % of its pairs later than 5 s at 7 pages, against 0.57 %. By the figure as written, half of it is 0.285 %, so it is counted as failed.

**The cause was one more fault of the bench, a dead link that pages went on to use.** It was found by comparing what the pages recorded of their links on the tuning rounds: 11
to 20 connections a run went silent in the bench, against 0 to 3 in the browser. Two facts were missing from the simulated browser, both now measured in Chromium with the trial's own page:

1. A closing tab hears `pagehide`, and the real page's code then ends its links, so the others hear of it within about 10 ms. The bench let the page vanish.
2. After such an end the platform reads `sctp.state`, since the connection itself goes on to say `connected`. The bench had no `sctp`, so a page kept the dead link for up to 16 s.

The threshold for a silent link is now the 6.0 to 7.6 s that the closed-link check measured, in place of 5 s. On the tuning rounds the records then agree far beyond the judged figures. Good network, E, bench against browser: 44
and 49 refusals for a missing route a run, 85 and 91 resends, 14 and 16 messages told `failed`, no silent connection in either.

## Written before the third judgement

- New rounds: good at 7 pages 3500 to 3509, at 15 pages 3520 to 3525, at 30 pages 3540 to 3543; mobile-like 3550 to 3555; poor 3560 to 3571. The marks stay word for word.
- It is the last one of this step. Whatever fails now is reported as not to be trusted.

## The third judgement: one family failed

76 runs at commit `4f243490`, all four known facts held, and four of the five families. A reviewer who was not told this recomputed every figure from the raw runs with code of its own and came to the
same verdicts.

| Known fact                                         | Bench                                                                                                        | Holds |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----- |
| 1. Today's long tail, good, 7 pages, 62 pairs      | 98 % by the server at 7.5 to 8.7 s; 74 % to a page that had just joined; no resend reached the page in 100 % | Yes   |
| 2. The new design's repair                         | 590 of 590 at 1.9 to 2.3 s                                                                                   | Yes   |
| 3. ACK frames a message, T / E, at 7, 15, 30 pages | 13.3 / 10.0, 47.8 / 35.0, 279 / 78, against 13.3 / 9.6, 44.7 / 33.4, 298 / 86                                | Yes   |
| 4. The poor network                                | T missed none, E 17 of 5,728 (0.3 %)                                                                         | Yes   |

| Family                 | Result                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loss and truth         | Holds                                                                                                                                                                                                         |
| Tail, good network     | **Fails**: T has 0.24 % of its pairs later than 5 s at 7 pages, against 0.57 %. The rest of the family holds: 0.51 % against 0.4 % at 15 pages, E none later than 3 s, and 2.3 against 3.4 % later than 0.5 s |
| Delay on a bad network | Holds, all twelve percentiles. The nearest to the limit is T's 99th on mobile-like, 8.2 s against 5.6 s, of which one round has 141 of the 174 pairs later than 5 s                                           |
| RTC load               | Holds. Bytes a message within 5 % on the good network and 14 % on the bad ones                                                                                                                                |
| Server load, T         | Holds: 0.27, 0.89, 1.46, 1.13 and 4.14 copies a message, against 0.28, 1.59, 2.37, 0.94 and 4.17                                                                                                              |

Two things to read beside it:

- Each repair of the bench moved T's tail at 7 pages further **away** from the browser: 0.32, 0.28 and 0.24 %. So the first pass of that family rested on faults repaired later.
- The time that the server takes to hear of a closed tab is not on the list of what may be tuned. It was measured, not fitted, but the rule was changed for it.

## Written before the check after the review

The reviewer proved seven more faults in the simulated browser, among them a close notice that is repeated for ever and messages lost with their sender's close. They are repaired test-first. Then every judged
cell runs once more on new rounds: good at 7 pages 3600 to 3609, at 15 pages 3620 to 3625, at 30 pages 3640 to 3643; mobile-like 3650 to 3655; poor 3660 to 3671.

It can only take trust away. A family that fails there is not to be used, and the tail on the good network stays failed whatever it shows.

## The check after the review: a second family failed

76 runs at commit `1af9fa8f`, with the reviewer's faults repaired. The four known facts held. So did loss and truth, the RTC load, and the server load, the last only just at 30 pages (1.20 copies against 2.37).

- **Delay on a bad network failed**, by two figures of twelve: E's 99th percentile on poor is a missed pair (86 of 5,448 missed, 1.6 %), and its 95th on mobile-like is 2.2 s against 3.6 s, more than a factor of 1.5.
- The tail on the good network would have held this time, with 0.36 % at 7 pages and 0.72 % at 15. It stays failed, as written before.

One run of the 76 was killed when I started too many processes beside it. It was made again from the same code and seed.
