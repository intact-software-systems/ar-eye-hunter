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

## The gap is real, and the old browser figure was right

T, good, 7 pages, rounds 4000 to 4019. Ten rounds left the question open by the rule above, so the ten more were run. The machine was 36 to 52 % busy in the browser runs, and nothing else ran.

|                                                               |        Browser | Bench as it was | Difference          |
| ------------------------------------------------------------- | -------------: | --------------: | ------------------- |
| Rounds; pairs                                                 |     20; 50,310 |      20; 51,461 |                     |
| Later than 5 s                                                |         0.55 % |          0.34 % | 0.21 (0.11 to 0.32) |
| ... its range                                                 | 0.46 to 0.64 % |  0.29 to 0.40 % |                     |
| Later than 0.5 s                                              |         2.03 % |          1.43 % | 0.60 (0.22 to 0.98) |
| Late pairs: sent before a joiner's first frame; after a leave |        187; 91 |         136; 41 |                     |

## Why any pair is late

**Every late pair was sent while the room was changing its layout**: before a joiner's first frame, or within about a second after a leave. For a joiner the rule has almost no exceptions. A message goes wrong when it names the joiner and its sender does not hold the layout with the joiner yet: 364 of 387 such pairs, against 8 of 111 when the sender held it.
Then the distance in the new layout decides how late it is. At one or two hops the resend after 2 s repairs it, 185 of 187. At three or more it takes the server, about 8 s, 183 of 185, and the other two came at 6 s. So the late share is the length of that wait, times how much is sent, times how many senders stand three hops away.

The wait has a floor made on purpose: the server lets a room settle for 500 ms before it plans a new layout (`formationDebounceMs`), but tells the others of the joiner at once.

## The explanations, judged

| Explanation           | Result                                                                                                                                                                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Chance             | **Refuted**, see above                                                                                                                                                                                                                                                                   |
| 2. Another product    | **Refuted.** Ten browser rounds on each product: 0.55 % on the older, 0.49 % on the present one, difference 0.05 (-0.14 to 0.24). On the bench the two gave the same deliveries to the last digit. That the older code really ran was checked by its bundles and by its signalling bytes |
| 3. Layouts come later | **Holds.** From a joiner's presence to the layout at the first page: 786 ms in the browser, 575 ms on the bench. All of the difference is work after the 500 ms: publishing, sending, taking the layout in                                                                               |
| 4. Links open later   | **The other way round.** From both layouts to a usable link takes 144 ms in the browser, mean of 166 links, and 300 ms on the bench                                                                                                                                                      |
| 5. Other layouts      | **Refuted.** The distances from sender to joiner have about the same shares                                                                                                                                                                                                              |
| 6. All at one moment  | **Refuted.** The pages take a layout within 30 ms of each other in the browser and 23 ms on the bench                                                                                                                                                                                    |
| 7. A busy machine     | No relation over the rounds was seen. But the server's work, which 3 rests on, is processor time                                                                                                                                                                                         |

**One more was found that was not on the list: a page that leaves.** The runner closes a leaver's browser context. In Chromium that tells the page nothing: no `pagehide` in three tries of three, where closing the page itself fires it every time. In all 153 cases the neighbours noticed the dead link only after 5.1 to 8.3 s.
The bench let the page say goodbye, and its neighbours knew after 33 ms. That came from the repair after its second judgement, which was measured with the wrong way of closing.

**So the browser runs, and every figure of this plan that comes from them, show players whose page crashes or is killed.** A player who closes the tab says goodbye. How late messages are then was not measured in a browser.

## The corrections

Each value was measured in the browser runs, and none was chosen by looking at late pairs. Their expected effects point in different directions.

| What                      | Before                                                | Now                                   | Measured in                                                                   |
| ------------------------- | ----------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------- |
| A leaving page            | Hears `pagehide`, ends its links, is gone after 10 ms | Runs on, then vanishes without a word | 153 neighbours, and a test of its own in Chromium                             |
| Until its tab is gone     | 300 ms, for the server only                           | 150 ms, for all                       | 140 leaves, mean (10 to 90 %: 26 to 357)                                      |
| Beside a link's handshake | 300 ms                                                | 145 ms                                | 166 links, mean                                                               |
| A statement of the server | No time                                               | 0.8 ms, one after another             | 33,339 statements in 20 runs, by the server's own log; 0.67 to 0.93 ms by run |

The last one is processor time of this machine and of PGlite, the in-memory database. It is in the bench since the server's log states it, statement by statement. With PostgreSQL it would be another figure. What the server and the pages compute beside the database still takes no time on the bench.

## Under way: my own recording disturbed the browser runs

**The figures above for leaves are not to be trusted yet.** The runner reads a leaver's record out and only then closes it, and until then the page runs on. How long that takes follows the size of the record (correlation 0.97 over 140 leaves), and 82 % of the record is what `--observe` added. The leaves that took long are those with the late pairs: 38 leaves of more than 200 ms gave 62 of the 91.
So the recording may have raised the browser's share, and its agreement with 0.57 % says less than it seems. The same 20 rounds are run again without it. That set was not planned.

**The value for links is wrong as well.** On the bench with a server that takes time, a link stood 37 ms after both layouts, against 144 in the browser: the pages dial before the layout counts as accepted. The value is to be found from that same time on both sides.
