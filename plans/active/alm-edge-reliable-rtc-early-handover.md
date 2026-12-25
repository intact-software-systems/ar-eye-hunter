# Is an earlier hand-over to the server enough?

A comparison for [reliable RTC delivery owned by the two ends](alm-edge-reliable-rtc.md), ruled in
[D1374](../../docs/decisions/alm/d962-onwards.md#d1374). Three arms run in the trial's browser rooms:

- **Today**, Rallar's default (`today-fallback`): RTC with the WebSocket as its fallback, three resends 2 s apart, then the server.
- **Early** (`early-fallback`): the same, but the RTC leg of a send that has a fallback resends once and then hands over.
- **Ends** (`ends-only`): the new design without the cache, confirming after 50 ms, the plan's present choice.

**Status: the measuring runs have not started.** Everything down to "Results" was written and committed before the first
of them. One smoke round (seed 1390, on a busy machine) only showed that the trial works; it is not counted.

## The settings

90 s of sending, 32 s of drain, a join or a leave about every 6.5 s, messages of 200 bytes. The arms of a round share a seed, and
their order turns from round to round. Nothing else runs on the machine.

| Cell | Network, pages | A message a page every | Rounds | Seeds        | A pair counts when both stayed |
| ---- | -------------- | ---------------------: | -----: | ------------ | -----------------------------: |
| 1    | good, 7        |                    1 s |     10 | 1400 to 1409 |                            9 s |
| 2    | good, 15       |                  2.5 s |      6 | 1420 to 1425 |                            9 s |
| 3    | good, 30, mesh |                   45 s |      2 | 1440, 1441   |                            9 s |
| 4    | mobile-like, 7 |                    1 s |      6 | 1450 to 1455 |                           31 s |
| 5    | poor, 7        |                    4 s |      6 | 1460 to 1465 |                           31 s |

- The networks are those of the [cache check](alm-edge-reliable-rtc-cache-network-check.md), and so are the timers of Ends on the
  bad ones: 4 s and three resends on mobile-like, 15 s and one on poor. On the good network it resends after 2, 4 and 6 s, as today.
  Today and Early always use 2 s, since the product knows no other timer.
- About 12 pairs a round were later than 7 s in the follow-up runs, so cell 1 should show about 120 under Today.
- A round is void, all its arms, for a machine more than 90 % busy, a rate refusal, traffic beside the relays, or on the good network a
  congestion refusal. A void round is replaced once, with the next unused seed.
- Cell 3 has too few rounds for a test. It can only give a hint.

## What would count as an answer

**The share of the gain** is what Early saves against Today, divided by what Ends saves. It is taken of two figures:
pairs later than 5 s, and the time lost to late pairs (each pair's time beyond 0.5 s, a missed pair counted as 30 s).

**The smaller change is enough** when all of this holds:

1. In cells 1 and 2 Early misses no pair, hands no application a message twice, and has a share of at least 80 % of both figures, with
   p at most 0.05 for each against Today (one-sided sign-flip test by round).
2. In cells 4 and 5 it misses no more pairs than Today, its 99th percentile is no higher, and it tells no more messages undelivered that
   everyone had and stayed for.
3. In cells 4 and 5 it hands over at most 10 % of all messages although everyone had them.
4. In cells 1 and 2 Ends saves less than 20 % of the RTC bytes and of the busiest page's CPU against Early.

**The new design is clearly better** when Early's share is below 50 % of either figure in cell 1 or 2; or when Early fails point 2
or 3 and Ends does not miss more pairs than Today there; or when Ends saves at least 20 % of both the RTC bytes and the busiest CPU.

**Undecided** is everything else, and is said so.

Every figure is given with the range that holds 95 % of 4,000 redraws of the rounds. With six rounds that range is rough.
