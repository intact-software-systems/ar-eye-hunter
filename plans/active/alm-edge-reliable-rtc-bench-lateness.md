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
