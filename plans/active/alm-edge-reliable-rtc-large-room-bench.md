# May a bench without a browser stand in for the browser runs?

Step 1 of [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed). The bench loads the trial's own page once for each player, and the real API server, into one Node process. The network, the
clock and the browser are simulated, and nothing of ALM.

Two ways are compared, by the names of the plan's table: **T**, today's default (`today-fallback`), and **E**, the new design without the cache (`ends-only`, confirming after 50 ms).

**Changed since.** [Why the bench shows too few late messages](alm-edge-reliable-rtc-bench-lateness.md) corrected the bench and judged it two more times, by the same marks. The share of late pairs on the good network may now be used at 7 and 15 pages, within a factor of 2. Delays on bad networks may still not, and neither may the copies that the server sends on at 15 pages and more.
What this page says of lateness, of a closing tab, of the 300 ms before a link opens, of round trips and of code that takes no time describes the bench before that. In a mesh of 30 pages the changed bench sends 8 % fewer data frames.
Rounds 4000 to 4099 are used for tuning. For judging: 5000 to 5019, 5100 to 5107, 5200 to 5203, 5300 to 5311, 5400 to 5423, 8000 to 8039, 8100 to 8119 and 8200 to 8207. For checks: 7000 to 7031.

**Status: done.** Four judgements were made, each on seeds of its own. Their marks were committed before the first one and never changed.

## The answer

**The bench may be used for some things and not for others.** It shows rightly _why_ a message is late, and how much traffic a way makes. It does not show well enough _how often_ messages are late, or how long they take on a
bad network.

| Question to the bench                                              | May it be used?                                                 | What was found                                                                                                          |
| ------------------------------------------------------------------ | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Why a pair is late on the good network, and by which path it comes | Yes                                                             | The known facts came out by themselves in all four judgements                                                           |
| ACK frames and RTC bytes a message                                 | Yes                                                             | Within about 12 % on the good network at 7, 15 and 30 pages, and 18 % on the bad ones                                   |
| Are pairs lost, repeated or wrongly reported?                      | Good network: yes. Bad ones: a loss counts, no loss is no proof | On mobile-like the bench lost none in 24 judged runs of E. One browser round of the 14 with the 4 s timer lost 10 pairs |
| Copies the server sends on                                         | Roughly                                                         | Within a factor of 2, no better                                                                                         |
| How often pairs are late on the good network                       | **No**                                                          | Today's long tail: 0.24 to 0.36 % of the pairs at 7 pages, against 0.57 %                                               |
| How long pairs take on a bad network                               | **No**                                                          | Failed in three judgements of four                                                                                      |
| Anything that comes from a busy processor                          | **Never**                                                       | Code takes no time on the bench                                                                                         |

**Its errors do not all point one way:**

- At 7 pages on the good network it shows too few late pairs of **both** ways, and more so for today. At 15 pages today's tail is about right.
- On mobile-like and poor it makes **the new design look better** than the browser does. On mobile-like the browser has today ahead at the 95th percentile, 3.3 s against 3.6 s. The last three judgements have it the other way
  round, the last with 4.3 against 2.2 s.
- The path to the server is delayed and stalled, but loses nothing, as in the browser trial. That favours every way that uses the server, today's first.

Rooms of 100 pages that all send, and of 200 with one sender, [run on one machine](#time-and-memory-at-50-100-and-200). Above 30 pages nothing could be compared with a browser: that the bench holds at 7, 15 and 30 makes it
likely there, and proves nothing.

### What this means for the marks of step 2

The marks are those that the maintainer agreed on 2026-12-26, in the plan and D1380.

| Mark                                          | Can the bench judge it?                                                                                                                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 99.9 % within 3 s on the good network         | **Hardly.** A pass is no evidence. A fail counts only when the whole range over the rounds lies beyond the mark, and is then confirmed in a browser where the size allows                                       |
| 99th percentile and slowest                   | **No.** On the good network they leave out the work of the processor, and on the bad ones they failed. Only the wait behind the slowest pair is right: 8.0 s for T and 2.0 s for E, against 8.5 and 2.2         |
| Traffic within a quarter: bytes a message     | **Yes on the good network.** E's share of T's bytes at 7, 15 and 30 pages is 0.94, 0.98 and 0.61, against 0.95, 0.98 and 0.58. On the bad ones only when the result is more than about 20 % away from the limit |
| Traffic within a quarter: the busiest page    | **A hint.** No mark was set for it before. E's share of T's bytes is 0.97, 1.05 and 0.61, against 0.77, 1.06 and 0.42 in the few browser runs at hand                                                           |
| Traffic within a quarter: the server's copies | **No**, since only a factor of 2 held. That a way does not use the server at all is certain                                                                                                                     |
| The poor network                              | **No figure, only a direction.** T missed no pair in 42 rounds. E missed some in every set of rounds                                                                                                            |

**The first mark may get no answer in the very rooms that the bench was built for.** At 30 pages today had 0.17, 0.13, 0.13 and 0.05 % of its pairs later than 3 s in the four judgements: the same way fails the mark three times
and passes it once. The short runs at 50, 100 and 200 pages had 0, 1 and 0 late pairs in all, since almost nothing is late when a page sends once a minute. Step 2 needs more joins and leaves for each message, and several rounds.

## What is real and what is simulated

**Real:** the trial's page, bundled as for the browser and loaded once a player, with all of Rallar's client, its receipts, relays and resends, the trial's own ledger, every signature made and checked, and its database rows; the
API server with its planner, queues and SQL, on PGlite as in the browser trial; the joins and leaves, the networks with their stalls, losses and seeds, and the judge, all shared with the trial. No production code was changed, and none
has to be.

| Simulated        | How                                                                                                                                                          | What it hides                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Time             | One virtual clock; code runs in no time                                                                                                                      | All load on a processor: queues on a busy page, a late ledger, the bursts of a full machine at 15 and 30 pages |
| Data channels    | Ordered and reliable over packets that are delayed and lost, with the window, timers and answers of Chromium's SCTP. Checked against single hops in Chromium | The rest of WebRTC: address finding, TURN relays, keys, bandwidth estimates                                    |
| Peer connections | Offers, answers, states, and how each end hears of a close, measured in Chromium. 300 ms are added before a link opens, for the work of a real page          | How that time varies                                                                                           |
| WebSocket, HTTP  | Delayed and stalled by the trial's rules, never lost                                                                                                         | Compression, connection set-up, loss on the way to the server                                                  |
| Bun's listener   | Requests and sockets reach the server's handlers directly                                                                                                    | The server's load and its limits for slow sockets                                                              |
| A closing tab    | The page hears `pagehide` and ends its links; the server hears of it 300 ms later                                                                            | How that time varies                                                                                           |

**One link can be closed or silenced** by the trial's own closed-link plan (`--fault closed` or `silent`). It was checked in one room of 5 pages. Closed, a probe was cut off for 1.6 s and the link was reported after 1.50 s, against 1.8 and
1.51 s in the browser with the same seed. Silent, the link was noticed after 7.4 s and reported after 19.4 s, where the [closed-link check](alm-edge-reliable-rtc-closed-link-check.md) found 6.0 to 7.6 s and about 19 s. The bench's threshold for silence was set from the first of these, so only the second is a check. More was not compared.

A new way is added to the trial's page, and the bench runs it without a change.

## Why the bench shows too little of today's tail

The question of the plan's session was whether a busy machine makes a joiner's layout and links come later in the browser, so that more sends fall into that gap. **The records do not settle it.** The gap runs from the first message
that names a joiner to the first room frame that reaches it. T, good, 7 pages:

|                                                     | Browser, 4 runs | Bench, 10 runs of the last judgement |
| --------------------------------------------------- | --------------: | -----------------------------------: |
| Length of the gap, median                           |           1.0 s |                               0.85 s |
| Messages sent in it, for each join                  |             6.8 |                                  5.3 |
| Of the pairs of those messages, later than 5 s      |        **42 %** |                             **30 %** |
| Pairs later than 5 s a run: sent in the gap, others |       12.0, 4.0 |                             6.1, 3.1 |

- **The gap is somewhat longer in the browser. Why is not shown.** That the machine was busy is not supported: the two browser runs that shared the machine with other work had no longer a gap than the two that did not.
- **A longer gap gave no clear rise.** On three tuning rounds, links that open 200 ms later made it 0.90 s, and a server path 80 ms slower made it 1.08 s. The pairs later than 5 s that were sent in it were 18 as it is, 16 and 18; all
  pairs later than 5 s were 33, 29 and 38. Three rounds are few, and a rise of half could hide in them.
- **What stays is the larger share that goes wrong**, 42 against 30 %, beyond chance when the joins are redrawn. The records do not hold when a page took a new layout. One browser run that notes it could settle this, and the code for it exists: `edge-trial-link-observer.ts` records each layout a page takes, today only in runs with `--fault`.

## Time and memory at 50, 100 and 200

One run each, good network, with joins and leaves, on a machine with four cores and one to three other runs beside it. **They show that it works. Their figures are no findings and no comparison.** They were made before the faults of the first review
were repaired.

| Pages | Who sends, messages | Forming the room | Running it, T / E | Peak memory, T / E |
| ----: | ------------------- | ---------------: | ----------------: | -----------------: |
|    50 | all, 48             |            1 min |         5 / 3 min |       2.2 / 1.8 GB |
|   100 | all, 101            |            4 min |       29 / 17 min |       5.2 / 3.5 GB |
|   200 | one page, 4         |           14 min |         6 / 5 min |       4.0 / 3.8 GB |

With 100 pages a message costs 10 to 18 s of real time. A room of 200 where all send was not run.

## Adjustments seen

For the list in the plan. None was built.

| Adjustment                                                                    | Where        | Evidence                                                                                                                                                                                                                                                                                                                                                    | How to test it                                                                               |
| ----------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Do not hand a message to the server when all it still waits for have left     | Today        | In two browser rounds at 7 pages 45 of 92 messages sent to the server, and at 15 pages 19 of 37, lacked only a leaver. On the bench 178 of 300 and 95 of 213                                                                                                                                                                                                | Bench: the server's copies, and that no page that stayed misses one                          |
| Let a resend pass a relay that has finished (known, option A of D1215)        | Today        | In all 266 long-tail pairs of the third judgement every resend ended at pages that had the message                                                                                                                                                                                                                                                          | Bench, at 7 to 30 pages                                                                      |
| Send again when a route or a link opens, and not only when the timer runs out | The two ends | All 590 late pairs at 7 pages came at about 2 s, the timer; in 274 a page of the pair had just joined                                                                                                                                                                                                                                                       | Bench: the share later than 1 s                                                              |
| Another way when the busiest relay leaves                                     | The two ends | Mobile-like, 7 pages, one browser round (2050): 10 pairs missed. The busiest relay left 1.4 s after a page had joined, the next one had no link to two pages, and the sender met 50 refusals for a full queue. No other browser round with 7 pages and the 4 s timer lost a pair, but with a 2 s timer E had lost 34, and 138 at 15 pages on a full machine | Browser rounds, or the bench with the leaver chosen. Then with the server for who is missing |
| Send room state in smaller pieces (a hint only)                               | The server   | One run at 200 pages brought each page 3.7 MB beside the messages, before compression, and one at 50 pages 0.9 MB. The same under both ways                                                                                                                                                                                                                 | Bench: count it by type                                                                      |

## Limits, and what was not checked

- **Four judgements, not one.** The first three found faults of the bench, which were repaired from measurements in Chromium and not toward a figure. A bench that is repaired until it agrees still earns less trust than one that agrees at once.
- **Only failures were searched for causes.** A fault that moves no judged figure may still be there.
- **E's misses on poor come in lumps.** All 42 rounds together give 1.3 %, the last 24 give 0.9 %, and the browser 0.7 %. But a set of 12 rounds can show anything from 0.2 to 1.9 %.
- The published browser runs are not stored, so they were compared by their tables. My own are two rounds at 7 pages for each network, and one at 15 and at 30.
- **The browser runner can no longer silence a link**, with or without the changes made here. Its cut names the ports of the two pages, and since commit `5ab72bbf` the pages reach each other through the trial's relay. In a run made on 2026-12-26, 627 frames crossed the
  link; the judge calls such a run void. The closed-link check was made before that merge and is not touched. Not repaired here. So the silent link of the bench could not be compared with a browser run of the same room.
- Not run: the cache, plain `rtc`, a closed link in a mesh, loss on the way to the server, other message sizes and degrees, one sender below 200 pages.

**For step 2:** use it for traffic, for losses it does find, and for the causes of late pairs, with ranges over rounds. Do not rank ways on it by percentiles or by the share of late pairs, above all not on the bad networks.

## Checked again by the orchestrating session

On 2026-12-26, on rounds that nothing had used (3700 to 3705, 3710 and 3720), at the merged code. The text of the marks is the same in all commits since the first.

- **One seed gives one run:** two runs of round 3700 differ in the name of their output folder and in nothing else.
- **Good, 7 pages, 3 rounds:** T has 0.30 % of its pairs later than 5 s, 22 of those 23 brought by the server, and none reached by a resend. All 179 late pairs of E came at 1.9 to 2.3 s. ACK frames 13.3 and 9.3.
- **Good, 30 pages, 1 round:** ACK frames 279 and 77, E's share of T's bytes 0.60. The server sent on 0.97 copies a message, against 2.37 in the browser: that figure is no guide, as said above.
- **Poor, 3 rounds:** T missed none, E 31 of 1,266 (2.4 %), again more than the browser's 0.7 %. **Mobile-like, 1 round:** E ahead at the 95th percentile, 4.1 against 4.6 s, where the browser has T ahead.
- **A hint only:** one poor round was run by mistake with a message every second in place of every 4 s, and with E's timer at 2 s in place of 15. T then missed 4 of 2,285 pairs and E 1,343. It is no comparison, but it shows that the load matters on a poor network, for today's way too.

## How to run it

`npx tsx tests/playwright/alm/edge-reliable-rtc/room-bench/main.ts --arm today-fallback --pages 7 --round 0` makes one run in one process, with the options of the browser runs. `summarize-runs.ts <directory>...` beside it prints the figures of stored
runs, of the bench or the browser, with each load as a multiple of today's. The stored runs are not in the repository. The bench goes when the trial goes.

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

## The four judgements

Every known fact held in all four. A family below has failed when one of its figures did.

| Judgement, commit             | Runs | Loss and truth | Tail, good network                | Delay on a bad network                                                              | RTC load | Server load, T                           |
| ----------------------------- | ---: | -------------- | --------------------------------- | ----------------------------------------------------------------------------------- | -------- | ---------------------------------------- |
| 1, `5889024b`                 |   64 | Holds          | Holds, 0.32 % at 7 pages          | **Fails**: E on poor misses 1.6 %, so its 99th is a miss                            | Holds    | **Fails**: 0.61 against 1.59 at 15 pages |
| 2, `8fa35a19`                 |   76 | Holds          | **Fails**, 0.284 %, by a rounding | **Fails**: the same figure, 1.9 %                                                   | Holds    | Holds, just: 0.81 at 15                  |
| 3, `4f243490`                 |   76 | Holds          | **Fails**, 0.24 %                 | Holds, all twelve percentiles                                                       | Holds    | Holds                                    |
| 4, `1af9fa8f`, after a review |   76 | Holds          | Holds, 0.36 %                     | **Fails**: E on poor misses 1.6 %, and its 95th on mobile-like is 2.2 s against 3.6 | Holds    | Holds, just: 1.20 against 2.37 at 30     |

A family that failed after its faults were repaired is not to be used. For the tail that was written down before the fourth judgement: it stays failed whatever that one shows. A reviewer who was not told the outcome recomputed the third
from the raw runs with code of its own, and came to the same verdicts.

**The faults that were found and repaired between them:**

- After 1: the server heard at once of a closed tab. In the browser runs it hears 200 to 350 ms later, and until then others still name the leaver in messages that nobody can confirm.
- After 2: a page that closed vanished without a word. In Chromium it hears `pagehide` and ends its links itself. And a page could not see that the other end of a link had closed, so it used the dead link for up to 16 s.
- After 3: seven faults that the reviewer proved. Among them, a close notice was repeated until it arrived, messages under way were lost when their sender closed, and all connections of a page to the server held each other back.

**Where the rules were bent, and what they were worth:**

- Only the times of links and of a single hop were to be tuned. The delay of a closed tab, the silence after which a link counts as dead, and the two missing facts of the browser were changed too, each from a measurement.
- The third judgement was announced as the last one of this step. The fourth followed because the review had proved faults. It was allowed to take trust away only, and it did.
- Each repair up to the third moved today's tail at 7 pages further from the browser, so its first pass rested on faults.
- One run of the fourth was killed when I started too many processes beside it, and was made again from the same code and seed.

After the fourth judgement only what prints and starts runs was added. One seed still gives the same run, record for record.
