# Why does the bench show too few late messages?

A search ordered in [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), step 1. [The bench without a browser](alm-edge-reliable-rtc-large-room-bench.md) shows 0.24 to 0.36 % of today's pairs later than 5 s at 7 pages on the good
network, and the browser 0.57 %. **T** is today's default (`today-fallback`), **E** the new design without the cache (`ends-only`).

**Status: under way.** The sections down to "The runs" were committed before the first counted run.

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

T, good, 7 pages, rounds 4000 to 4019 in every set. "Later" is later than 5 s.

| Set                                              | Later than 5 s, range    | Before a joiner's first frame | After a leave |
| ------------------------------------------------ | ------------------------ | ----------------------------: | ------------: |
| Browser, nothing recorded                        | **0.51 %**               |   191, of 536 pairs sent then |            66 |
| Browser, layouts recorded                        | 0.55 %, 0.46 to 0.64     |                    187 of 498 |            91 |
| Browser, the older product, recorded, ten rounds | 0.55 %, 0.38 to 0.71     |                     92 of 252 |            45 |
| **Bench as it was**                              | **0.34 %**, 0.29 to 0.40 |                    136 of 462 |            41 |
| Bench, corrected, all but the joiner's own work  | 0.39 %, 0.31 to 0.47     |                    122 of 336 |            76 |
| **Bench, corrected**                             | **0.42 %**, 0.33 to 0.54 |                    158 of 432 |            55 |

- Browser without recording against the bench as it was: 0.17 points apart (0.06 to 0.29), so **beyond chance**.
- Against the corrected bench: 0.09 points (-0.06 to 0.24). All 50 browser rounds together against it: 0.12 (-0.01 to 0.23). **The corrected bench is closer, and probably still somewhat low.**
- The first ten rounds left the question open by the rule above, so the ten more were run.
- The set without recording was not planned. The runner reads a leaver's record out before it closes the page, and the page runs on until then. My recording made that record five times as large, so leaves took 162 ms in place of 68, and that brought more late pairs after leaves.

## Why any pair is late

**Every late pair was sent while the room was changing its layout**: before a joiner's first frame, or within about a second after a leave.

For a joiner the rule has almost no exceptions. A message goes wrong when it names the joiner while its sender does not hold the layout with the joiner yet: 364 of 387 such pairs, against 8 of 111 when the sender held it. The distance in the new layout then decides how late it is.
At one or two hops the resend after 2 s repairs it, 185 of 187. At three or more it takes the server, about 8 s, 183 of 185, and the other two came at 6 s.

So the late share is the length of that wait, times how much is sent in it, times how many senders stand three hops away. The wait has a floor made on purpose: the server tells the others of a joiner at once, but lets the room settle for 500 ms before it plans the new layout (`formationDebounceMs`).
On top comes the work of the server and of the pages, about 290 ms in the browser runs. **That part is what the bench lacked.**

## The explanations, judged

| Explanation           | Result                                                                                                                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Chance             | **Refuted**                                                                                                                                                                                                                                                                      |
| 2. Another product    | **Refuted.** The browser on the two products differs by 0.05 points (-0.14 to 0.24). On the bench both gave the same deliveries to the last digit. That the older code really ran was checked by its bundles and its signalling bytes                                            |
| 3. Layouts come later | **Holds, the main cause.** From a joiner's presence to the layout at the first page: 786 ms in the browser, 575 on the bench. All of the difference is work after the 500 ms                                                                                                     |
| 4. Links open later   | **Does not matter for these pairs.** 300 or 145 ms on the bench gave 97 and 95 late pairs in the same ten rounds                                                                                                                                                                 |
| 5. Other layouts      | **Refuted.** Senders stand at about the same distances from a joiner                                                                                                                                                                                                             |
| 6. All at one moment  | **Refuted.** The pages take a layout within 30 ms of each other in the browser and 23 on the bench                                                                                                                                                                               |
| 7. A busy machine     | No relation over the rounds. But explanation 3 is processor time all the same: that of a server and pages that are not overloaded                                                                                                                                                |
| Not listed: leaving   | **Holds, the second cause.** See below                                                                                                                                                                                                                                           |
| Not listed: joining   | **Holds, a part of the first.** From registering to being present a page took 854 ms in the browser and 237 on the bench, which gave the page's own work no time. Its messages then met in the server's queue, and others heard of the joiner later, which made the wait shorter |

## In the browser runs every leaver crashes

The runner closes a leaver's browser context. In Chromium that tells the page nothing: no `pagehide` in three tries of three, while closing the page itself fires it every time. In all 153 cases the neighbours noticed the dead link only after 5.1 to 8.3 s.
The bench let the page say goodbye, and its neighbours knew after 33 ms. That came from the repair after its second judgement, which rested on the other way of closing.

**So every browser figure of this plan shows players whose page crashes or is killed.** A player who closes the tab says goodbye, and a phone that ends a page in the background may not. How late messages are after an ordinary closing was not measured in a browser.

## The corrections

Each value was measured in the browser runs, and none was chosen by looking at late pairs. Alone, some raise the late share and others lower it.

| What                      | Before                                                | Now                                    | Measured in                                                                                                                   |
| ------------------------- | ----------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A leaving page            | Hears `pagehide`, ends its links, is gone after 10 ms | Runs on, then vanishes without a word  | 153 neighbours, and a test of its own in Chromium                                                                             |
| Until its tab is gone     | 300 ms, for the server only                           | 68 ms, for all                         | 140 leaves of the runs without recording, mean (10 to 90 %: 29 to 118)                                                        |
| A statement of the server | No time                                               | 0.87 ms, one after another             | 32,802 statements in the server's log, 0.71 to 1.02 by run                                                                    |
| A joining page's own work | No time                                               | 10 to 180 ms before each of 7 requests | 119 joins, from the server's answer to the page's next request                                                                |
| Beside a link's handshake | 300 ms                                                | 255 ms                                 | From both layouts to a usable link: 115 ms between settled pages and 161 to a joiner in the browser, 103 and 107 on the bench |

**Two of them are processor time**, of this machine, with PGlite and 7 pages. They are in the bench because the logs state them step by step. With PostgreSQL, a slower phone or a busier server they are others. The bench was built with the rule that code takes no time, and this bends it.

**My own error:** I first set 145 ms for a link. Pages dial before a layout counts as accepted, so the time that I had measured was not the time that I set.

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
