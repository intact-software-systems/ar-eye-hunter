# Why does the bench show too few late messages?

A search ordered in [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), step 1. [The bench without a browser](alm-edge-reliable-rtc-large-room-bench.md) shows 0.24 to 0.36 % of today's pairs later than 5 s at 7 pages on the good
network, and the browser 0.57 %. **T** is today's default (`today-fallback`), **E** the new design without the cache (`ends-only`).

**Status: done.** The sections "What was found before any run", "The explanations" and "The runs" were committed before the first counted run.

## The answer

**Why the bench showed too few late messages.** A message comes late when it names a player who has just joined while its sender does not have the layout with that player yet, or when it is sent just after a player left. The bench made both moments too short.
Its joining page did its own work in no time, and its leaver said goodbye where the browser's vanished. (That its server's database took no time mattered little by itself.) And its planner gets no round trips, so fewer senders stand far from a joiner. All but the last are corrected. That one was found after the judgement had begun; [a test shows it to be a cause](#the-bench-gives-the-planner-no-round-trips), and it is still in the bench.

**Can it be made right for lateness? On the good network yes, roughly. On bad networks no.**

| Question to the bench                                  | May it be used now?                                                                                                                                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How often pairs are late, good network, 7 and 15 pages | **Yes, within a factor of 2 and no finer.** It passed its one more judgement with the whole range inside the mark. With 12 rounds that were run later it shows 0.46 % at 7 pages in place of 0.54, still inside                 |
| The same at 30 pages                                   | Not judged, the marks name no figure for it. Today has 8 late pairs of 6,534 on the bench and 7 of 6,385 in the browser, so later than 5 s fits. Later than 3 s does not: 8 against 28, and a busy machine is the likely reason |
| The same above 30 pages                                | Nothing proves it, and the server's work there is that measured at 7 pages. See [other ways](#other-ways-to-judge-lateness-above-30-pages)                                                                                      |
| How long pairs take on a bad network                   | **No.** It failed again, for the fourth time of five                                                                                                                                                                            |
| Traffic, losses and why a pair is late                 | Yes, as before: judged again on the changed bench, and all of it held                                                                                                                                                           |

For the first mark, 99.9 % within 3 s, a factor of 2 means at 7 and 15 pages: a share under 0.05 % is a pass, one over 0.2 % a fail, and between them the bench cannot tell. The browser's figure for today, about 0.5 %, is confirmed.

## What was found before any run

**The two figures were never measured on the same product.** The counted browser rounds (0.57 %, 10 rounds, 141 pairs of 24,928) ran on 2026-12-25 on the branch of the earlier hand-over, whose product code is that of commit `68d31f3f`. The bench runs the product after the merge of `main` in `9712f6f6`.
Between the two lie 62 changed product files. Several of them are repairs for exactly the case in question, a page that has just joined: a relay keeps a copy for a child whose link is still opening (D1353), a page passes on its neighbours' own messages once its layout is there (D1354), waiting messages are judged one a task (D1355),
a layout stated again keeps the replaced one in use (D1369), and an unanswered RTC offer is sent again (RTC3, #1382).

**The range of 0.57 % is known**: 109 to 175 pairs over ten rounds, so 0.44 to 0.70 %.

## The explanations

"Late" is later than 5 s. "The gap" runs from the first message that names a joiner to the first room frame that reaches it.

| Explanation                                                                                   | It alone predicts                                                                                                                                                      | Refuted when                                                                                              |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **1. Chance.** Rounds differ widely                                                           | New browser rounds and new bench rounds on the same product have ranges that overlap                                                                                   | The range of the difference between the two, redrawn by rounds, leaves out zero                           |
| **2. Another product.** The browser rounds ran on older code                                  | The browser on the older product shows more late pairs than on the present one. The bench on the older product rises by about as much                                  | Browser rounds on both products differ by nothing beyond chance                                           |
| **3. Layouts come later** in the browser: the server or the way to the page is slower there   | From the first naming of a joiner to the new layout at the sender and at the relays takes longer in the browser                                                        | That time is the same on both sides, or a pair goes wrong as often after a long wait as after a short one |
| **4. Links open later**: the bench adds one fixed time of 300 ms                              | From the layout to a usable link takes longer in the browser, or varies more, and the late pairs belong to the slow links                                              | The spread is the same, or drawing the measured times on the bench changes nothing                        |
| **5. Other layouts**: the bench measures round trips of about 0 ms, and the planner uses them | Joiners stand further from the sender in the browser: more often two or more steps down, below a page that has finished                                                | The share of joiners by distance is the same                                                              |
| **6. All pages change at the same moment on the bench**, since nothing there varies           | The times at which the pages of a room take one new layout are spread wider in the browser, and the late pairs are those whose sender and relay held different layouts | The spread is the same                                                                                    |
| **7. A busy machine**                                                                         | Late pairs follow the share of the machine in use, and the longer gap follows it too                                                                                   | No relation over the rounds. This cannot be reproduced on the bench, and no invented delay will be added  |

Several can hold together. A late pair is put down to an explanation only when its message was followed page by page.

## The runs

- **Four sets, the same rounds in each:** browser and bench, each on the present product and on that of `68d31f3f`. The older product is a second working tree with `packages/shared`, `shared-web`, `shared-server`, `shared-graph` and `apps/api-v1` of that commit, and with today's trial and bench code.
- **Rounds 4000 to 4009** in each, T, good, 7 pages, with the published settings of cell 1: 90 s of sending, 32 s of drain, a message a second, a pair counts when both stayed 9 s. Seed = round + 1000. Every run records layouts, links and frames (`--observe`).
- **When ten are too few, fixed beforehand:** if the range of the difference between browser and bench on the present product still includes zero and also includes a gap of 0.2 percentage points, rounds 4010 to 4019 are added on that product, once.
- Ranges hold 95 % of 4,000 redraws of the rounds. Browser runs have the machine for themselves and turn between the two products.
- Rounds 4000 to 4099 are for the search and for tuning, and will judge nothing.

# What the runs showed

## The gap is real, and 0.57 % was about right

T, good, 7 pages, rounds 4000 to 4019, on the older product 4000 to 4009. "Later" is later than 5 s.

| Set                                              | Later than 5 s, range    | Before a joiner's first frame | After a leave |
| ------------------------------------------------ | ------------------------ | ----------------------------: | ------------: |
| Browser, nothing recorded                        | **0.51 %**               |   191, of 536 pairs sent then |            66 |
| Browser, layouts recorded                        | 0.55 %, 0.46 to 0.64     |                    187 of 498 |            91 |
| Browser, the older product, recorded, ten rounds | 0.55 %, 0.38 to 0.71     |                     92 of 252 |            45 |
| **Bench as it was**                              | **0.34 %**, 0.29 to 0.40 |                    136 of 462 |            41 |
| Bench, corrected, all but the joiner's own work  | 0.39 %, 0.31 to 0.47     |                    122 of 336 |            76 |
| **Bench, corrected**                             | **0.42 %**, 0.33 to 0.54 |                    158 of 432 |            55 |

- Browser without recording against the bench as it was: 0.17 points apart (0.06 to 0.29), so **beyond chance**.
- Against the corrected bench: 0.09 points (-0.06 to 0.24). All 50 browser rounds together against it: 0.12 (-0.01 to 0.23). **The corrected bench is nearer, and probably still somewhat low.**
- **That the corrections helped is itself not beyond chance:** corrected against before is 0.08 points (-0.03 to 0.20). And the corrections were measured on these same rounds, so this table is no test of them. One round of the corrected bench (4009) brings 30 of its 213 late pairs.
- At later than 1.5 s the corrected bench is still clearly low, by 0.41 points when the rounds are paired (0.17 to 0.64). Most of that, 0.34, are pairs sent just after a leave that come at about 2 s.
- The first ten rounds left the question open by the rule above, so the ten more were run.
- The set without recording was not planned. The runner reads a leaver's record out before it closes the page, and the page runs on until then. My recording made that record five times as large, so leaves took 162 ms in place of 68, and that brought more late pairs after leaves.

## Why any pair is late

**Every late pair was sent while the room was changing its layout**: before a joiner's first frame, or within about a second after a leave.

For a joiner the rule has almost no exceptions. A message goes wrong when it names the joiner while its sender does not hold the layout with the joiner yet: 364 of 387 such pairs, against 8 of 111 when the sender held it. The distance in the new layout then decides how late it is.
At one or two hops the resend after 2 s repairs it, 185 of 187. At three or more it takes the server, about 8 s, 183 of 185, and the other two came at 6 s.

So the late share is the length of that wait, times how much is sent in it, times how many senders stand three hops away. The wait has a floor made on purpose: the server tells the others of a joiner at once, but lets the room settle for 500 ms before it plans the new layout (`formationDebounceMs`).
On top comes the work of the server and of the pages, about 290 ms in the browser runs.

## The explanations, judged

| Explanation           | Result                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Chance             | **Refuted**                                                                                                                                                                                                                                                                                                                              |
| 2. Another product    | **Refuted.** The browser on the two products differs by 0.05 points (-0.14 to 0.24). On the bench both gave the same deliveries to the last digit. That the older code really ran was checked by its bundles and its signalling bytes                                                                                                    |
| 3. Layouts come later | **Holds.** From a joiner's presence to the layout at the first page: 786 ms in the browser, 575 on the bench. But what counts is the wait from the first naming to the layout, and only the joiner's own work made that longer: 444 ms without it, 602 with it (longer by 102 to 213). The time of the server's statements alone did not |
| 4. Links open later   | **Does not matter for these pairs.** 300 or 145 ms on the bench gave 97 and 95 late pairs in the same ten rounds                                                                                                                                                                                                                         |
| 5. Other layouts      | **Holds, and I had first called it refuted.** Three or more hops from the joiner stand 54 % of the senders in the browser, 43 % on the bench as it was, and 46 % on the corrected one, which is 8 points too few beyond chance (5 to 12). See [below](#the-bench-gives-the-planner-no-round-trips)                                       |
| 6. All at one moment  | **Refuted.** The pages take a layout within about 50 ms of each other on both sides, and the records are no finer than that                                                                                                                                                                                                              |
| 7. A busy machine     | No relation over the rounds. But explanation 3 is processor time all the same: that of a server and pages that are not overloaded                                                                                                                                                                                                        |
| Not listed: leaving   | **Holds, the second cause.** See below                                                                                                                                                                                                                                                                                                   |
| Not listed: joining   | **Holds, a part of the first.** From registering to being present a page took 854 ms in the browser and 237 on the bench, which gave the page's own work no time. Its messages then met in the server's queue, and others heard of the joiner later, which made the wait shorter                                                         |

## The bench gives the planner no round trips

Found by the review of this page. On the good network a packet of the bench takes 0.1 ms, so a page measures a round trip of 0 ms, and the server refuses a round trip that is not above 0 (`rtc-rtt-measurement-policy.ts`, `create-rtc-room-graph.ts`).
All 5,608 round trips that the pages of the corrected bench read were 0; in the browser most were 1 ms, one in seven 3 ms or more. The browser runs hold 2,319 stored measurements in 20 rounds, and those of the bench none.
So the planner builds the bench's layouts without the figure that it weighs links by, at 7, 15 and 30 pages alike. The bad networks have delays of their own and are not touched. **The judged bench has this fault.**

**That it is a cause was tested** after the judgement, in two copies of the bench that are not on this branch, on the tuning rounds 4000 to 4019. In one a packet takes 0.55 ms, so that a round trip is 1 ms. In the other it is drawn from the round trips that the browser's pages read.

| T, good, 7 pages, 20 rounds   | Senders three or more hops away | Later than 5 s | ACK frames | RTC bytes |
| ----------------------------- | ------------------------------: | -------------: | ---------: | --------: |
| Browser                       |                            54 % |         0.51 % |       13.6 |    28,004 |
| The judged bench              |                            46 % |         0.42 % |       13.2 |    27,566 |
| With round trips of 1 ms      |                            56 % |         0.60 % |       13.9 |    28,501 |
| With the browser's own spread |                            55 % |         0.58 % |       13.9 |    28,439 |

- The distances now agree with the browser's, and the late share rises beyond chance, by 0.16 points with the browser's spread (0.01 to 0.30). To the browser it is then 0.06 points too high (-0.08 to 0.21), which chance can explain.
- **So the bench can be made to agree at 7 pages**, by a value that was measured. It is not built in: no judgement is left to test it, and at 15 pages, where the judged bench stands at 0.58 % under a limit of 0.80, a like rise could make the pass a narrow one.
- Traffic moves by 3 to 5 % at 7 pages. At 15 pages and more this was not tried.

## In the browser runs every leaver crashes

The runner closes a leaver's browser context. In Chromium that tells the page nothing: no `pagehide` in three tries of three, while closing the page itself fires it every time. In all 153 cases the neighbours noticed the dead link only after 5.1 to 8.3 s.
The bench let the page say goodbye, and its neighbours knew after 33 ms. That came from the repair after its second judgement, which rested on the other way of closing.

**So every browser figure of this plan shows players whose page crashes or is killed.** A player who closes the tab says goodbye, and a phone that ends a page in the background may not. How late messages are after an ordinary closing was not measured in a browser.

## The corrections

Each value rests on a measurement in the browser runs, and none was chosen by looking at late pairs. The last one is a calibration: it was set so that the bench came near a time measured in the browser. Alone, some raise the late share and others lower it.

| What                      | Before                                                | Now                                    | Measured in                                                                                                                   |
| ------------------------- | ----------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A leaving page            | Hears `pagehide`, ends its links, is gone after 10 ms | Runs on, then vanishes without a word  | 153 neighbours, and a test of its own in Chromium                                                                             |
| Until its tab is gone     | 300 ms, for the server only                           | 68 ms, for all                         | 140 leaves of the runs without recording, mean (10 to 90 %: 29 to 118)                                                        |
| A statement of the server | No time                                               | 0.87 ms, one after another             | 32,802 statements in the server's log, 0.71 to 1.02 by run                                                                    |
| A joining page's own work | No time                                               | 10 to 180 ms before each of 7 requests | 119 joins, from the server's answer to the page's next request                                                                |
| Beside a link's handshake | 300 ms                                                | 255 ms                                 | From both layouts to a usable link: 115 ms between settled pages and 161 to a joiner in the browser, 103 and 107 on the bench |

**Two of them are processor time**, of this machine, with PGlite and 7 pages. They are in the bench because the logs state them step by step. With PostgreSQL, a slower phone or a busier server they are others. The bench was built with the rule that code takes no time, and this bends it.

**My own error:** I first set 145 ms for a link. Pages dial before a layout counts as accepted, so the time that I had measured was not the time that I set.

**What the review found in these values**, left as it is because the judgement was running:

- The 0.87 ms is a mean over all statements, and half of them store round trips, which the bench never does. Without those it is 0.99 ms. Against that, the bench charges a transaction's begin and commit too, which the server's count leaves out.
- The 68 ms contain the way to the server and its queue, which the bench adds once more. It gives 81 ms where the browser has 68, so its leavers relay a little too long.
- From registering to being present now takes 590 ms, against 854 in the browser.
- The records hold a layout every 50 ms. Times of links and layouts are no finer than that.

**What is still missing** was not given a value, as it was not measured by itself: the work of the server beside its database, and what a page does with a layout and its first frames. A joiner's first frame comes about 60 ms sooner on the bench after the layout.
I had foretold about 530 pairs sent before a joiner's first frame once its own work was in. It became 432.

# The one more judgement

## Set before its runs

The bench is that of commit `186754e3`, with its defaults. The marks are those of [the bench's page](alm-edge-reliable-rtc-large-room-bench.md#written-before-the-comparison), word for word: the four known facts and the five families, against the same published browser figures. Nothing is changed or repeated after the first run.
A run that ends without a result is made again with the same seed.

| Cell           | Rounds, T and E each | Settings beside the bench's defaults                                     |
| -------------- | -------------------- | ------------------------------------------------------------------------ |
| good, 7        | 5000 to 5019         | None                                                                     |
| good, 15       | 5100 to 5107         | A message a page every 2.5 s                                             |
| good, 30, mesh | 5200 to 5203         | Every 45 s                                                               |
| mobile-like, 7 | 5300 to 5311         | A pair counts when both stayed 31 s; E waits 4 s, three resends          |
| poor, 7        | 5400 to 5423         | Every 4 s; a pair counts when both stayed 31 s; E waits 15 s, one resend |

No earlier run used a round from 4100 on. Tuning used 4000 to 4033.

**A narrow pass is no pass.** For each figure of the two families for lateness the rounds are redrawn 4,000 times. The figure is trusted only when the whole range that holds 95 % of them lies inside the mark. A figure that passes with its range reaching over the mark is called narrow, and its family is not trusted.
"E has no pair later than 3 s" has no range: one such pair fails it. The families for traffic keep the reading that they had.

**Foretold from the search runs:** the tail at 7 pages holds near 0.42 %, at 15 near 0.5 %. The delays on mobile-like hold, with T ahead of E at the 95th percentile. Poor is open: E's 99th percentile there hangs on whether 1 % of its pairs are missed.

## What it showed

All 136 runs ended with a result, and none is void. The time limit of my shell stopped them once, after 96; the other 40 were then made with the same code and seeds. A reviewer who was not told my figures computed them from the raw runs with code of their own, and reached the same values and verdicts.

| Family                     | Verdict         | Figures                                                                                  |
| -------------------------- | --------------- | ---------------------------------------------------------------------------------------- |
| The four known facts       | **Hold**        | The nearest: 67 % of the late pairs went to a new joiner, where at least 60 % is asked   |
| Loss and truth             | **Holds**       | Nothing lost, repeated or wrongly reported outside E on poor                             |
| **Tail, good network**     | **Holds**       | Every range lies inside its mark, see below                                              |
| **Delay on a bad network** | **Not trusted** | T's 95th percentile on mobile-like fails, and E's 99th on poor is narrow                 |
| RTC load                   | **Holds**       | ACK frames and bytes, all ten cells within 16 % of the browser's bytes                   |
| Server load, T             | **Holds, just** | 0.24, 0.85, 1.42, 1.67 and 3.96 copies. At 15, 30 and mobile-like the range reaches over |

| Figure for lateness                   | Bench, range           | Mark          | Browser | Result     |
| ------------------------------------- | ---------------------- | ------------- | ------: | ---------- |
| Good, 7, T: later than 5 s            | 0.54 %, 0.44 to 0.65   | 0.285 to 1.14 |    0.57 | Holds      |
| Good, 15, T: later than 5 s           | 0.58 %, 0.45 to 0.73   | 0.20 to 0.80  |     0.4 | Holds      |
| Good, 7, E: later than 0.5 s          | 3.04 %, 2.54 to 3.61   | 1.7 to 6.8    |     3.4 | Holds      |
| Good, 7 and 15, E: later than 3 s     | None of 101,762        | None          |    None | Holds      |
| Mobile-like, T: 95th percentile       | 5.08 s, 4.07 to 7.08   | 2.17 to 4.88  |    3.25 | **Fails**  |
| Poor, E: 99th percentile              | 28.7 s, 23.4 to a miss | 18.6 to 41.8  |    27.9 | **Narrow** |
| The other ten figures of bad networks |                        |               |         | Hold       |

- **Twelve more rounds gave less.** The orchestrating session ran T at 7 pages on rounds 7000 to 7011 with the same code: 102 of 30,549 pairs, 0.33 % (0.25 to 0.41). By itself that would have been a narrow pass. I repeated these twelve with the same counts, and four of the judged rounds, record for record. So neither code nor settings differ, only the seeds.
  The judged rounds came out high: when all 32 rounds are dealt out anew, sets this far apart come up in 1.4 % of the deals. **Both sets together: 376 of 81,366, 0.46 % (0.39 to 0.55)**, still wholly inside the mark, and the better figure for the bench. A set of 12 or 20 rounds alone is too few to go by.
- **Foretold and found:** 7 pages 0.42 % and 0.54, 15 pages 0.5 and 0.58. That mobile-like would hold was wrong. Poor failed where it was said to be open.
- **On mobile-like the error has changed sides.** The bench now makes today look worse than it is: 5.1 % of its pairs are later than 5 s, 1.35 % in the browser. It still has the new design ahead at the 95th percentile, and the browser has today ahead. Why was not searched for.
- **What the pass is worth.** The mark is wide, and the browser's figures come from ten rounds at 7 pages and five at 15. At 15 the figure leaves out one browser round with a burst, as the marks say; with it the browser has 3.3 %. The bench showed no such burst in eight rounds.
- The pass was reached with the fault of the round trips in the bench. The bench stays as it was judged: giving it round trips would need seeds and a judgement of its own, and this was the last one that was allowed. **I recommend to allow one more for that single change**, about three hours on one machine.

# The last judgement: with round trips on the good network

## The one change

On the good network a packet and its answer now take together what the pages' own heartbeats measured, since those are the round trips that the server stores and the planner weighs links by. They come from four browser runs of 7 pages made for it (rounds 4040 to 4043), 486 heartbeats: 1.9 ms at the median, 1.3 to 8.9 for the middle 80 %, 64 at most, and none that rounds to 0.
The bench draws from twenty equal shares of them, 1 to 18.7 ms. The browser's own figure for a link, 1 ms, was not used: it leaves out the pages' work, which a heartbeat contains. **So a part of this value is processor time**, of one machine with 7 pages, and it is the same in larger rooms.
The other networks have delays of their own and are left as they were.

**Checked on the tuning rounds 4000 to 4019**, T at 7 pages:

|                                                  | Browser | Before |                             With the round trips |
| ------------------------------------------------ | ------: | -----: | -----------------------------------------------: |
| Senders three or more hops from a joiner         |    54 % |   46 % | 53 %, 1.5 points below the browser (-2.1 to 5.3) |
| Measurements that the server took in, round 4000 |     120 |      0 |                                              123 |
| Pairs later than 5 s                             |  0.51 % | 0.42 % |                                           0.54 % |

One round each of mobile-like (5300) and poor (5400), T and E, gave the same records as in the judgement before, to the last digit. (The table of [the test above](#the-bench-gives-the-planner-no-round-trips) used the browser's own figure for a link, so its values differ a little.)

## Set before its runs

The bench is that of commit `58a2c4e1`, with its defaults. **This is the last judgement of lateness on this bench.** Nothing is changed after the first run, every round counts, and none is repeated. A run that ends without a result is started again with its own seed, and is named.

| Cell           | Rounds, T and E each | Settings beside the defaults |
| -------------- | -------------------- | ---------------------------- |
| good, 7        | 8000 to 8039         | None                         |
| good, 15       | 8100 to 8119         | A message a page every 2.5 s |
| good, 30, mesh | 8200 to 8207         | Every 45 s                   |

No run has used a round from 8000 on. The bad networks are not judged again.

**The marks**, copied word for word from [the bench's page](alm-edge-reliable-rtc-large-room-bench.md#written-before-the-comparison), as far as they speak of the good network:

- "**Today's long tail.** Good, 7 pages, T: of the pairs later than 5 s at least 80 % were brought by the server 7.5 to 8.7 s after the send, at least 60 % went to a page that had joined less than 3 s before the send, and in at least 80 % no copy of a resend reached that page."
- "**The new design's repair.** Good, 7 pages, E: at least 80 % of the pairs later than 0.5 s arrive 1.9 to 2.3 s after the send."
- "**ACK frames a message.** 13.3 and 9.6 at 7 pages within 15 %; 44.7 and 33.4 at 15 within 20 %; 297.9 and 85.9 at 30 within 25 %."
- Loss and truth: "No pair missed, none given twice, no message told `acknowledged` that a page missed, in every cell but E on poor"
- Tail, good network: "At 7 and 15 pages: T's share of pairs later than 5 s within a factor of 2 of the browser's (7: 0.57 %. 15: 0.4 % without the burst of round 1422). E has no pair later than 3 s, and at 7 its share later than 0.5 s is within a factor of 2 (3.4 %)"
- RTC load: "ACK frames as above. RTC bytes a message within 15 % at 7, 20 % at 15, 25 % at 30, on the good network"
- Server load, T: "Copies of data the server sent on a message within a factor of 2 in every cell (0.28, 1.59, 2.37". "At 15 the burst round counts in the browser's figure"

**How they are read:**

- For every figure of a family, those of traffic now too, the rounds are redrawn 4,000 times, and the range that holds 95 % must lie wholly inside the mark. If it reaches over, the figure is not trusted, and there is no further try.
- A family holds only when all its figures do. Each figure at 7, 15 and 30 pages is reported by itself as well, so that it is clear which question the bench cannot answer.
- The first two known facts count by their value, as before, and their ranges are given.

**What the rounds can show.** From the spread between the judged rounds, the difference between two ways that is found in 80 % of tries at the usual 5 %, for the share later than 3 s, is given for 7 and 15 pages: once with the two ways on different seeds, and once on the same seeds.

**Foretold:** near 0.6 % at 7 pages, which holds. At 15 pages near 0.7 %, with a range that may well reach over 0.80, so a failure there would be no surprise. Server copies at 15 and 30 pages reached over last time, and probably will again.

**A fault found by review while the runs were under way, before any of their figures was looked at.** On the good network, packets that are due at the same instant can swap: the bench hands them out from one shared queue, and a page that answers one of them sets off the next before the first is passed on. So messages sent together on one ordered channel may arrive as 1, 3, 2. This follows from reading the code and is not yet shown by a run. The other networks do not use that queue.
The judged version stays as it is, and its verdict stands for that version. Afterwards the fault is shown by a failing test and repaired, and the tuning rounds 4000 to 4019 are run on both versions. **That comparison is reported beside the verdict and cannot change it**: not turn a failure into trust. If it moves a judged figure out of its mark, the figure is not trusted.
The same review noted that the round trips also lengthen the opening of a link, by about 17 ms on average on top of the 255 ms set earlier.

# Other ways to judge lateness above 30 pages

**Today's late share can be calculated.** From the rule above, the pairs that joins make late are

> joins a second ÷ recipients of a message × the wait × the share of senders three or more hops from the joiner

| Set, 7 pages                     |   Wait | Three hops or more | Calculated | Measured, joins only |
| -------------------------------- | -----: | -----------------: | ---------: | -------------------: |
| Browser, present product         | 0.64 s |               54 % |     0.42 % |               0.37 % |
| Browser, older product           | 0.64 s |               49 % |     0.39 % |               0.37 % |
| Bench as it was                  | 0.46 s |               43 % |     0.24 % |               0.26 % |
| Bench with the joiner's own work | 0.60 s |               46 % |     0.34 % |               0.31 % |

Nothing in it was fitted. The wait and the distances come from the recorded layouts, the measured share from the messages.

**What this means for the first mark**, 99.9 % within 3 s: for today's way the churn of the test decides it more than the size of the room. If every sender stood three hops away, the wait of 0.64 s alone would use up 0.1 % as soon as each player is replaced about every 11 minutes.
The runs here replace one of 7 players every 13 s, so each stays about a minute and a half. **A mark on lateness needs a stated churn**, or it judges the test. Leaves come on top, a third of the late pairs at 7 pages.

| Option                                                                                  | Cost                                                                | What it would prove                                                                     | What not                                                                               |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 1. **Calculate it**, with layouts of the real planner at 50, 100 and 200                | An hour, no browser                                                 | Today's share later than 3 s from joins, at any churn, given a wait                     | The wait in a large room. Leaves. The new designs, whose resends do reach the page     |
| 2. **Measure the wait with the real server**, and plain WebSocket clients for the pages | About a day of building; one machine holds 200 clients              | The wait at 200 with the server's true work, which option 1 needs. Also with PostgreSQL | What a busy page adds. The links between pages                                         |
| 3. **The corrected bench**, as far as the judgement above trusts it                     | Nothing to build. A run of 100 pages takes 20 to 30 min             | Both ways side by side on the same rounds, leaves included                              | Work that grows with the room beside the database's: it is a fixed time, measured at 7 |
| 4. **Browser rooms on several machines**, 50 pages and more                             | Needs the maintainer's approval, machines, and a relay between them | The real thing                                                                          | A figure of 0.1 % needs many joins, so many rounds                                     |

**Recommended: 1 and 2 before 4.** They ask for the one figure that nobody has, how long the wait is in a large room.

# Adjustments seen

None was built.

| Adjustment                                                                           | Where                          | Evidence                                                                                                                                                                                                         | How to test it                                                                                                                                                                  |
| ------------------------------------------------------------------------------------ | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Send again when the layout first places a recipient**, not when the timer runs out | Today, and the new design      | 364 of 387 pairs sent without the joiner in the layout went wrong, 8 of 111 with it. The layout is there after 0.64 s, the resend after 2 s and the server after 8. The plan's list has it for the two ends only | Bench and browser at 7 pages: the late pairs before a joiner's first frame should nearly vanish. For today's way the relays have to pass it on, as in option A of D1215         |
| Plan the layout sooner when one player joins a settled room                          | The server, or a room's policy | 500 of the 786 ms are the wait on purpose. A room can set `debounceWindowMs` already, from 0                                                                                                                     | Bench and browser with 0 and 100 ms: late pairs against the number of layouts. The room needs `replanning: debounced` for it, since under `auto` the server's own window counts |
| Tell the others of a joiner together with the layout that places it                  | The server                     | The wait begins when others name a joiner that they cannot reach                                                                                                                                                 | Needs a decision: the room would show a player up to 0.8 s later                                                                                                                |
| Stop sending to a neighbour that the server says has left                            | Today, and the new design      | Neighbours kept the dead link for 5.1 to 8.3 s, while the server knew after 0.1 s and the layout without the leaver was there after 1.0 s                                                                        | First count what is still sent over such a link; not counted here                                                                                                               |
| Close half of the leavers in the trial as a user does                                | The trial's runner             | Every leaver of every browser run crashed                                                                                                                                                                        | `page.close()` in place of `context.close()` for every second leaver                                                                                                            |
| Close a leaver first and read its record from a copy                                 | The trial's runner             | A leave takes longer the larger its record is, correlation 0.97, and the page relays until then                                                                                                                  | The time from the note of a leave to the server's disconnect                                                                                                                    |

## Pull request #1399, by reading only

`main` has since taken #1399 (D1359), by which a page keeps its own message until the link to a new neighbour opens. **This is a reading of its code and not a run.** It would not repair these late pairs.
It keeps a copy for a neighbour that the sender's accepted layout already has, while the link is still opening. The late pairs are those whose sender had no layout with the joiner yet. For a recipient that no layout places, `resolve-rtc-unplaced-audience-hold.ts` holds a message only when it is stored, and only when no other neighbour is ready to take it. The trial's messages are not stored, and their senders have open neighbours.
It may help the 8 of 111 whose sender had the layout. They were about 2 s late, none later than 5 s.
