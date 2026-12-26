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
