# May a bench without a browser stand in for the browser runs?

Step 1 of [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed). The bench loads the
trial's own page once for each player, and the real API server, into one Node process. The network, the clock and the
browser are simulated, and nothing of ALM.

Two ways are compared, by the names of the plan's table: **T**, today's default (`today-fallback`), and **E**, the new
design without the cache (`ends-only`, confirming after 50 ms).

**Status: under way.** The section below was committed before the first bench run of 7 pages or more.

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
