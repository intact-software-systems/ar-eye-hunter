# Is an earlier hand-over to the server enough?

A comparison for [reliable RTC delivery owned by the two ends](alm-edge-reliable-rtc.md), ruled in
[D1374](../../docs/decisions/alm/d962-onwards.md#d1374). Three arms run in the trial's browser rooms:

- **Today**, Rallar's default (`today-fallback`): RTC with the WebSocket as its fallback, three resends 2 s apart, then the server.
- **Early** (`early-fallback`): the same, but the RTC leg of a send that has a fallback resends once and then hands over.
- **Ends** (`ends-only`): the new design without the cache, confirming after 50 ms, the plan's present choice.

**Only this result is on the plan's branch.** The product change, its test and the trial's third arm are on `claude/edge-rtc-early-handover`, commit `a70ca48`,
since shipping the change is not approved.

## Conclusions

1. **By the marks set before the runs, the answer is "undecided".** The smaller change misses two marks. At 15 pages the time it
   saves is not proven (p = 0.11). On the poor network it hands over 18 % of the messages although everyone had them, where 10 % was
   allowed; today's default does so with 14 %. The new design does not reach "clearly better" at 7 and 15 pages.
2. **The smaller change removes the long tail.** On the good network no pair took longer than 6 s, where today 126 pairs at 7 pages and
   1,171 at 15 took longer than 7 s. Most of the 1,171 come from one round.
3. **It does not remove the wait.** In the main loss case the server now delivers after 4.1 to 4.5 s in place of 8.1 to 8.5 s. The new design
   delivers those pairs after about 2 s.
4. **On a bad network the smaller change was the best of the three.** The new design, as the trial has it, was the worst on the
   poor one: it missed 21 of 3,073 pairs, for [mixed causes](#why-the-new-design-missed-21-pairs-on-the-poor-network).
5. **In a room of 30 it is the other way round.** The new design sends 71 % fewer ACK frames and 42 % fewer RTC bytes than today, its busiest page
   uses half the CPU, and its median delivery takes 0.14 s in place of 0.35 s. The smaller change gives none of that. These are four rounds.
6. **No arm lost a pair on the good network** or handed an application a message twice, in any counted round.

7. **Later runs saw rooms of 15 pages collapse.** In one round at 15 pages the smaller change missed 1,254 pairs, with the
   machine only 83 % busy. One page grew slow first, before the hand-overs. Handing over with no resend collapsed twice in seven rounds, Today once in 14 without a missed pair. That is too few to
   say that an earlier hand-over collapses more often
   ([below](#handing-over-at-the-first-missed-deadline-in-rotated-rounds)). The tables here leave that round out, since it is void by the rule.

**Recommendation, changed after those runs: do not ship an earlier hand-over yet, with one resend or with none.** It works well in rooms of 7, on good
and bad networks. At 30 pages it brought no gain and 2.6 times the server's data. At 15 pages the only collapses that lost pairs were under an earlier
hand-over, and whether it plays a part in them is open. That should be settled first. Handing over only the recipients that are missing, as the plan intends, would lower the load; that was not tried.
The new design had no collapse in its 12 runs at 15 and 30 pages, which is also too few to prove anything. This is a judgement.

## The comparison

Counted rounds only. "Late" pairs took longer than the time named. Each range holds 95 % of 4,000 redraws of the rounds.

| Good network                                   |  7 pages: Today |         Early |             Ends |     15 pages: Today |           Early |             Ends |
| ---------------------------------------------- | --------------: | ------------: | ---------------: | ------------------: | --------------: | ---------------: |
| Rounds; pairs                                  |      10; 24,928 |        24,871 |           24,910 |           6; 37,783 |          37,881 |           37,864 |
| Missed; given twice                            |            0; 0 |          0; 0 |             0; 0 |                0; 0 |            0; 0 |             0; 0 |
| Later than 0.5 s                               | 431 (333 - 537) |           422 | 847 (706 - 1007) | 3,654 (1155 - 7855) |           2,067 | 967 (606 - 1367) |
| Later than 3 s                                 |             141 |           128 |                0 |               1,424 |             179 |                0 |
| Later than 5 s                                 | 141 (109 - 175) |             0 |                0 |  1,261 (134 - 3418) |               1 |                0 |
| Later than 7 s                                 |             126 |             0 |                0 |               1,171 |               0 |                0 |
| Median, 95th, 99th percentile, ms              |   29, 89, 2,069 | 30, 91, 2,069 |    20, 75, 2,040 |   117, 1,816, 9,111 | 119, 521, 2,143 |   69, 327, 2,128 |
| Slowest                                        |           8.5 s |         4.5 s |            2.2 s |              17.5 s |           5.4 s |            2.9 s |
| Time lost to late pairs, ms a pair             |            60.4 |          37.3 |             52.2 |               332.5 |            41.8 |             32.4 |
| Late pairs, by RTC; server; ledger             |     305; 126; 0 |   294; 128; 0 |        0; 0; 847 |     2,634; 1,020; 0 |   1,886; 181; 0 |        0; 0; 719 |
| Told undelivered, all had it: stayed; one left |           0; 71 |         0; 12 |             0; 9 |               0; 79 |           0; 18 |             0; 7 |
| Handed over after RTC; of these all had it     |          229; 0 |        282; 0 |                - |             343; 14 |          260; 1 |                - |
| WS data a message: sent, sent on by the server |      0.05, 0.28 |    0.06, 0.34 |                0 |          0.13, 1.59 |      0.09, 1.21 |                0 |
| WS bytes a message: sent, received             |        379, 516 |      467, 641 |                0 |        1,947, 3,143 |    1,470, 2,384 |                0 |
| ACK frames; RTC bytes a message                |    13.3; 27,619 |  13.0; 27,122 |      9.6; 26,186 |        44.7; 89,365 |    43.2; 87,114 |     33.4; 87,353 |
| Busiest page's CPU                             |            28 % |          30 % |             26 % |                75 % |            74 % |             65 % |
| Median time to `acknowledged`                  |           70 ms |         74 ms |           115 ms |              370 ms |          377 ms |           346 ms |

| Other rooms                                    | 30 pages, mesh: Today |             Early |          Ends | mobile-like, 7: Today |             Early |              Ends |       poor, 7: Today |               Early |                  Ends |
| ---------------------------------------------- | --------------------: | ----------------: | ------------: | --------------------: | ----------------: | ----------------: | -------------------: | ------------------: | --------------------: |
| Rounds; pairs                                  |              4; 6,385 |             6,380 |         6,389 |              6; 9,414 |             9,691 |             9,428 |             6; 3,120 |               3,137 |                 3,073 |
| Missed; given twice                            |                  0; 0 |              0; 0 |          0; 0 |                  0; 0 |              0; 0 |              0; 0 |                 0; 0 |                0; 0 |                 21; 0 |
| Later than 0.5 s                               |                 2,280 |             2,229 |           459 |                 3,701 |             3,444 |             3,170 |                2,839 |               2,745 |                 2,724 |
| Later than 3 s                                 |                    28 |                21 |             0 |                   563 |               409 |               614 |                1,559 |               1,428 |                 1,527 |
| Later than 5 s                                 |                     7 |                 2 |             0 |                   127 |                 5 |                69 |                1,103 |                 295 |                 1,073 |
| Later than 7 s                                 |                     7 |                 0 |             0 |                    45 |                 0 |                17 |                  769 |                  50 |                   744 |
| Later than 15 s                                |                     0 |                 0 |             0 |                     0 |                 0 |                 0 |                    0 |                   0 |                   284 |
| Median, 95th, 99th percentile, ms              |     349, 1,363, 2,319 | 348, 1,430, 2,264 | 143, 578, 914 |     383, 3,251, 5,580 | 352, 2,761, 4,269 | 336, 3,569, 4,829 | 2,997, 8,931, 11,167 | 2,579, 5,615, 7,619 | 2,966, 18,746, 27,852 |
| Slowest                                        |                10.2 s |             5.8 s |         2.9 s |                10.2 s |             5.9 s |             8.9 s |               13.2 s |               9.4 s |                 never |
| Time lost to late pairs, ms a pair             |                   174 |               163 |            21 |                   460 |               342 |               396 |                3,494 |               2,332 |                 4,731 |
| Late pairs, by RTC; server; ledger             |           2,273; 7; 0 |      2,212; 17; 0 |      0; 0; 37 |         3,480; 221; 0 |     3,191; 253; 0 |         0; 0; 308 |      1,505; 1,334; 0 |     1,364; 1,381; 0 |             0; 0; 173 |
| Told undelivered, all had it: stayed; one left |                  0; 7 |             0; 10 |          0; 2 |                0; 114 |            0; 118 |             0; 65 |                0; 41 |               0; 21 |                 6; 75 |
| Messages                                       |                   237 |               237 |           237 |                 3,266 |             3,269 |             3,270 |                  852 |                 852 |                   831 |
| Handed over after RTC; of these all had it     |                 19; 0 |             32; 6 |             - |               500; 28 |          682; 207 |                 - |             664; 119 |            724; 151 |                     - |
| WS data a message: sent, sent on by the server |            0.09, 2.37 |        0.17, 3.92 |             0 |            0.19, 0.94 |        0.24, 1.20 |                 0 |           1.00, 4.17 |          1.08, 4.50 |                     0 |
| WS bytes a message: sent, received             |          2,761, 5,792 |      4,593, 9,591 |             0 |          1,307, 1,782 |      1,677, 2,286 |                 0 |         6,055, 8,083 |        6,544, 8,724 |                     0 |
| ACK frames; RTC bytes a message                |        297.9; 601,347 |    281.5; 577,233 | 85.9; 347,990 |          12.5; 26,583 |      11.1; 24,452 |       8.2; 23,872 |         12.7; 31,294 |         9.8; 23,319 |           8.2; 24,296 |
| Busiest page's CPU                             |                  61 % |              57 % |          30 % |                  33 % |              29 % |              24 % |                 40 % |                18 % |                  18 % |
| Median time to `acknowledged`                  |                 1.7 s |             1.5 s |         0.8 s |                 1.4 s |             1.2 s |             1.2 s |                8.1 s |               5.4 s |                10.0 s |

Beyond 0.5 s, "late" on the bad networks is mostly the network itself. The ledger's row counts only its resends there.

| Mark set before the runs                                         | Holds? | Figures                                                             |
| ---------------------------------------------------------------- | ------ | ------------------------------------------------------------------- |
| 1. 7 pages: none missed, 80 % of both gains, p at most 0.05      | Yes    | 100 % and 282 %; p = 0.001 and 0.009                                |
| 1. 15 pages: the same                                            | **No** | 100 % and 97 %; p = 0.016 and **0.11**                              |
| 2. Bad networks: misses, 99th percentile, false reports no worse | Yes    | None missed; 4.3 against 5.6 s, 7.6 against 11.2 s; no false report |
| 3. Needless hand-overs at most 10 %                              | **No** | 6.3 % on mobile-like, **17.7 %** on poor (Today 0.9 and 14.0 %)     |
| 4. Ends saves less than 20 % of bytes and CPU, 7 and 15 pages    | Yes    | Bytes 3 and 0 %, CPU 12 and 12 %                                    |

"Clearly better" has a gap in its wording: its last condition, 20 % of both the RTC bytes and the CPU, names no cell. It was meant for the 7 and
15 pages of point 4, where it fails. At 30 pages it holds (40 and 47 % against Early), and that cell was set to give a hint only.
Point 4 leaves out the WebSocket's bytes. With them Ends saves 7 and 4 % of the bytes against Early at 7 and 15 pages, so the mark holds still.
Cell 2 leans on round 1422: without it Early has 75 % of the gain in time lost, below the mark of 80 %.

## The settings, set before the runs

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

## What would count as an answer, set before the runs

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

## The change, its size and its risk

**What it is.** The RTC leg of a send that has a fallback gets a receipt budget of one resend. It is set where the plan of such a leg
is marked with its fallback carrier (`to-al-outbound-fallback-carrier-planner.ts`). The message's own `qos.retry` is not touched, so the
WebSocket leg keeps three, and plain `rtc` keeps three.

**It is a little larger than expected.** The cap alone changed nothing: a resend plans its receipt from the message again and gave the
leg its three resends back. An open receipt now keeps the budget it was opened with (`transition-al-outbound-pending-ack.ts`).

| Part                          | Size                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| Product code                  | 2 files, 29 lines added, 2 removed; about half of them comments                        |
| Tests                         | 1 new file, 1 adjusted: the RTC leg's budget reads 1, the WebSocket leg's still 3      |
| Still to do before it ships   | Two cells of the ALM lane, about eight texts that say "about 8 s", and an entry on D56 |
| Stored rows, wire, public API | No change. A send saved by the older build keeps the three resends it was saved with   |

- `no-fallback-after-deadline` proves that nothing goes to the server after the deadline, with a message that lives 7.5 s against a
  budget of 8 s. With 4 s that message would be handed over. A shorter life does not fit, since the lane allows 5 s for the admission
  alone, so the cell needs another design. `hand-over-reload` has to reload within 4 s in place of 8 s. Neither was run or changed.
- **The risk is needless hand-overs on a slow network.** 6 % of the messages on mobile-like and 18 % on poor went to the server
  although everyone had them; the receivers dropped the repeats. The server sent on about 30 % more data on mobile-like than today, and
  about as much on poor.
- An application that sets more than one retry for such a send gets one over RTC. One that sets none keeps none.
- A message on a hop-ordered track is handed over at 4 s too, before a receiver gives a gap up at 7 to 10.5 s. The tests that cover it pass.

- **It gives up a repair that sometimes works.** Each resend follows the layout of its moment. When the missing page moves within reach 3 s after the send, today's second
  resend reaches it at 4.05 s (a scratch test of the reviewer); Early hands over at 4.0 s, and the server has to deliver it.
- **Suspected, not run:** a receiver confirms nothing that it holds behind a gap. On a hop-ordered track every message behind a gap of more than 4 s
  would then go to the server, where today it has 8 s. `hop`, `subtree` and `leader` receipts get the same budget, and only `receiver` was measured.

## Is the stated cause right?

Yes. A test on the real send and receive code shows it (`rtc-fallback-leg-receipt-end.test.ts`): with a page placed two steps below a
relay that has finished, three resends reach the first relay and nobody new, and the leg ends after 8 s.

In the browser runs of cell 1, 126 pairs took longer than 7 s under Today. Each copy of those messages was followed from page to page:

- In 119, every resend ended at the sender's neighbour, which already had the message.
- In the other 7, resends were passed on, but only to pages that had it.
- Under Early all 128 pairs later than 3 s were of the first kind. About three of four recipients had joined less than 1 s before the send.

One message of each arm, to a page that had just joined: Today resent at 2.0, 4.0 and 6.0 s to one neighbour and the server delivered at 8.1 s. Early
resent at 2.0 s and the server delivered at 4.1 s. Ends resent at 2.0 s in a new frame, which each relay passed on, and it arrived at 2.0 s.

Today's third resend is of some use: 15 of 141 pairs later than 5 s arrived with it over RTC, between 6 and 7 s. Early delivers those sooner too.

## What else the runs show

- **A full machine is worse than either design.** At 15 pages one round under Today (1422) and one under Early (1423) fell into a burst in which
  over 1,000 pairs each took longer than 5 s. The round of the second is void, 96 % busy, so the table flatters Early. Ends had no burst, also not in
  that void round. Without round 1422 Today has about 150 pairs later than 5 s in five rounds, and Early 1.
- **At 30 pages Early had the same in the void round** (1440, 96 % busy): 54 messages handed over against 6 under Today, and 5 pairs missed. In the
  four counted rounds it handed over 32 against 19. A hand-over goes to the whole room, so on a nearly full machine earlier hand-overs
  may feed the load that causes them. That is a suspicion: both arms had such bursts, and what started them was not traced.
- **Reports about a leaver.** Today tells most messages undelivered that a leaver had: 71 at 7 pages, against 12 under Early and 9 under Ends.
  A shorter RTC leg leaves the server's leg more time before the message expires; that this is the reason was not traced.
- **Ends on the poor network** missed 21 of 3,073 pairs. Each message expired after 30 s, with one resend after 15 s, the timer that the cache check set.
  A design with a fallback, which the plan intends, might not miss them. That was not run.

## Why the new design missed 21 pairs on the poor network

Traced afterwards from the stored runs. A slow path is only part of it. The 21 pairs are 16 messages, and 13 of them come from one seed (1463), so they are not 21 independent cases.

| What became of it                                                 | First copy | The one resend, after 15 s |
| ----------------------------------------------------------------- | ---------: | -------------------------: |
| Never left the sender                                             |          0 |                          7 |
| Too late, or one relay short of the recipient when the 30 s ended |          3 |                          5 |
| On a link of a relay that left 0.3 to 3.8 s later                 |          7 |                          1 |
| Never came out of a link whose two pages stayed                   |          4 |                          5 |
| Reached other pages, with no frame toward this part of the room   |          7 |                          3 |

- **A resend that the page refuses to send is not tried again.** The refusals are kept by page, so for 3 of the 7 a full queue is the likely reason and for 4 it cannot be told from a missing route.
- Every recipient got 10 to 41 other messages in those 30 s, so none was cut off. 16 of the 21 had been in the room for 17 s or more.
- Five resends reached the recipient between 30 ms before and 1.8 s after the end, so an earlier one might have made it. That was not run.
- Not known: which relay should have forwarded, as the runs hold no layout; and whether a frame that never came out was lost or dropped with a replaced link.

## Two more settings, outside the rotated rounds

Five runs each on seeds of cells 1 and 4, made after the main cells, so machine and time differ a little. Early and Ends are the same seeds.

| Figure                             | 7 pages: Early | No resend | Ends, 50 ms | Ends, 250 ms | mobile-like: Early | No resend |
| ---------------------------------- | -------------: | --------: | ----------: | -----------: | -----------------: | --------: |
| Later than 3 s                     |             56 |         0 |           0 |            0 |                361 |         2 |
| Slowest                            |          4.5 s |     2.6 s |       2.2 s |        2.1 s |              5.9 s |     3.0 s |
| Time lost to late pairs, ms a pair |           31.0 |      24.7 |        43.9 |         49.0 |              351.7 |     243.2 |
| Data the server sent on a message  |           0.35 |      0.55 |           0 |            0 |               1.26 |      1.57 |
| Handed over, all had it            |              0 |         0 |           - |            - |          173 (6 %) | 192 (7 %) |
| ACK frames a message               |           13.5 |      12.9 |         9.5 |          7.1 |               11.2 |      10.2 |
| Told undelivered, one left         |             10 |         1 |           5 |           47 |                109 |        96 |

**Handing over at the first missed deadline** looks better than one resend in both settings, at about 1.6 times the server traffic at 7 pages. It
was not run at 15 or 30 pages, where a confirmation often takes longer than 2 s, nor on the poor network. The next part has those runs.

## Handing over at the first missed deadline, in rotated rounds

The marks and settings here were written and committed before the first of these runs. The two settings above suggested the question. Arms: Today, Early (one resend) and **Zero** (`deadline-fallback`, no resend: RTC ends at 2 s). Rotated, new seeds, the settings of the
cells above.

| Cell | Network, pages | A message a page every | Rounds | Seeds        | A pair counts when both stayed |
| ---- | -------------- | ---------------------: | -----: | ------------ | -----------------------------: |
| 6    | good, 15       |                  2.5 s |      6 | 1520 to 1525 |                            9 s |
| 7    | good, 30, mesh |                   45 s |      5 | 1540 to 1544 |                            9 s |
| 8    | poor, 7        |                    4 s |      6 | 1560 to 1565 |                           31 s |

The rules for a void round are the same, each replaced once. A void round is also reported with the arm that was too busy, since a burst of hand-overs may be its cause.

**Zero is better than Early** when, in every cell: it misses no more pairs and gives nothing twice; its time lost to late pairs is lower, with p at most
0.05 in cells 6 and 8; its 99th percentile is not higher; the server sends on at most 1.5 times the data of Early; and its busiest page's CPU is at most
1.1 times Early's.

**Early is better** when Zero misses more pairs in any cell, or the server sends on more than twice Early's data in two cells, or Zero
has more rounds that are void for a busy machine than Early.

**Undecided** is everything else. Needless hand-overs are reported against the 10 % mark that Early already missed on poor.

### Results

Counted rounds. Cell 6 has 5 rounds and cell 7 has 4, since the replacements 1526 and 1545 were void too.

| Figure                                     | 15 pages: Today |    Early |     Zero | 30 pages, mesh: Today |     Early |     Zero | poor, 7: Today |      Early |     Zero |
| ------------------------------------------ | --------------: | -------: | -------: | --------------------: | --------: | -------: | -------------: | ---------: | -------: |
| Pairs                                      |          31,508 |   31,523 |   31,500 |                 6,314 |     6,311 |    6,308 |          3,127 |      3,064 |    2,973 |
| Missed; given twice                        |            0; 0 |     0; 0 |     0; 0 |                  0; 0 |      0; 0 |     0; 0 |           0; 0 |       0; 0 |     0; 0 |
| Later than 0.5 s                           |             977 |      708 |    1,249 |                 2,446 |     3,024 |    2,872 |          2,817 |      2,699 |    2,565 |
| Later than 3 s; than 5 s                   |        117; 106 |   158; 0 |     0; 0 |                 29; 7 |   129; 17 |    59; 2 |   1,429; 1,021 | 1,331; 263 | 409; 122 |
| 99th percentile; slowest, s                |        2.1; 9.4 | 2.0; 4.9 | 2.1; 2.6 |              2.5; 9.4 | 3.8; 13.0 | 2.9; 5.4 |     11.5; 13.1 |   7.7; 9.7 | 6.3; 7.7 |
| Time lost to late pairs, ms a pair         |              43 |       28 |       24 |                   208 |       344 |      300 |          3,269 |      2,274 |    1,473 |
| Messages                                   |           2,578 |    2,579 |    2,575 |                   229 |       229 |      229 |            839 |        827 |      814 |
| Handed over after RTC; of these all had it |          147; 0 |   192; 1 |   224; 2 |                 19; 0 |    70; 19 |  126; 58 |       649; 123 |   718; 166 | 749; 156 |
| Data the server sent on a message          |            0.83 |     1.10 |     1.27 |                   2.3 |       8.5 |     15.4 |            4.1 |        4.5 |      4.9 |
| RTC bytes a message                        |          87,456 |   85,127 |   85,503 |               608,455 |   599,032 |  551,254 |         34,959 |     25,846 |   15,884 |
| Busiest page's CPU                         |            68 % |     68 % |     72 % |                  58 % |      69 % |     64 % |           43 % |       18 % |      8 % |

- **By the marks, Early is better than Zero**, on a thin count: Zero had three runs void for a busy machine, Early two. Zero could not pass as "better" either: its gain in time
  lost at 15 pages is not proven (p = 0.34), its 99th percentile there is higher (2,119 against 2,038 ms), and at 30 pages the server sent on 1.8 times Early's data where 1.5 was allowed.
- **On the poor network Zero is the best of all arms**, with a third less time lost than Early (p = 0.016) and half the CPU.
- **At 30 pages neither helps.** A confirmation often takes longer than 2 s there. Over all eight counted rounds at 30 pages Early lost more time to late pairs than
  Today (253 against 191 ms a pair, p = 0.08) and the server sent on 2.6 times the data (p = 0.016).

**The collapses.** Every run at 15 pages of both days in which more than 1,000 pairs took longer than 3 s, the void rounds included:

| Arm   | Runs | Collapsed         | Pairs missed in them | Machine busy |
| ----- | ---: | ----------------- | -------------------: | -----------: |
| Today |   14 | 1: 1422           |                    0 |         88 % |
| Early |   14 | 2: 1423, **1526** |             1; 1,254 |   96 %, 83 % |
| Zero  |    7 | 2: 1520, 1526     |              29; 719 |   91 %, 91 % |
| Ends  |    7 | none              |                    - |            - |

- **Shown is that a collapse can happen, not that it is more frequent with an earlier hand-over.** The counts are within chance of each other: one-sided Fisher p = 0.5
  for Early and 0.25 for Zero, each against Today.
- **What the collapse in 1526 looked like under Early**, second by second:

  | Seconds into the run | What happened                                                                                                                                        |
  | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
  | 9                    | p16 joins and is linked to p5, as its fifth link                                                                                                     |
  | 10 to 13             | Frames to p5 slow down, to 0.2 to 0.7 s at the median. No RTC leg has been handed over yet, and with this rule none can be before 4 s after its send |
  | 13                   | p9 leaves, the only link of p15                                                                                                                      |
  | 14 to 52             | A new layout comes, but p15 gets no message over RTC for 39 s                                                                                        |
  | 16 on                | The burst: 16 of the first 20 hand-overs lack p15, 9 of them only p15. Each goes to the whole room                                                   |
  | 20 to 30             | Frames to p5 take 3 to 7 s. The median hand-over now lacks 7 pages                                                                                   |
  | 29                   | p5 leaves. The room does not recover, and RTC frames later fall to a tenth                                                                           |

  1,208 of the 1,254 missed pairs belonged to messages that expired.
- **So a slow page and a page without a link came first. The hand-over rule did not start it.** Whether the hand-overs then kept the room down, or only came along
  with it, the records cannot tell. They hold no CPU by the second.
- **Today's run of that seed is no like-for-like comparison.** The seed fixes when pages join and leave, not who sits where. Under Today p5 had two links and 37 % CPU,
  under Early five and 94 %. At 13 s p10 left in place of p9, and the page that it cut off had RTC again 1.3 s later.
  That Today stayed calm there says nothing about the rule.
- The other four collapses were not traced step by step. What they share is under [pages that lose their only link](#pages-that-lose-their-only-link).
- A second agent, which did not know these figures, recomputed this part's table, the counts of collapses and the trace with its own code. They agree.
- 30 pages on this machine say less: there Today itself missed 18 and 50 pairs in the void rounds 1542 and 1545, at 98 % busy, Early 5 in 1440, and Zero and Ends none.
- All pages share one machine here. With a processor each, a room may tip later, or not at all. A player on a slow device could still be the page that starts it.

## Pages that lose their only link

Asked by the owning session after round 1526, where p15 got nothing over RTC for 39 s. Counted over 174 stored runs of every arm, void ones included. **All of this is
overlap and order in time, not cause.**

**What was counted.** A page that leaves, and another page that had exchanged RTC data frames with that page alone in the 5 s before. The gap runs until a data frame from
a third page comes out at it. The layout itself is not recorded, so "only link" means the only link seen in use. With 3 or 10 s in place of 5 s the same long gaps appear at 15 pages.

| Room           | Cases | Median | 90th percentile |           Longest | Over 3 s | Over 10 s |
| -------------- | ----: | -----: | --------------: | ----------------: | -------: | --------: |
| 7, good        |    91 |  1.2 s |           1.5 s |             1.8 s |        0 |         0 |
| 15, good       |   138 |  1.5 s |           2.3 s | 38.7 s, or longer |       16 |        14 |
| 7, mobile-like |    67 |  2.9 s |           3.6 s |             5.0 s |       25 |         0 |
| 7, poor        |    56 |  6.9 s |          12.6 s |            24.4 s |       56 |        14 |

- Seven of the 14 long gaps at 15 pages had not ended when the page left or sending stopped, after 19 to 61 s. The median and the 90th percentile leave those out.
- **At 30 pages the records cannot tell.** No case was found, but a page sends only every 45 s there, so a link can be open and unseen.
- **Normally a page is back after about 1.5 s.** All 16 gaps over 3 s at 15 pages lie in the five collapsed runs, one of them Today's. Elsewhere the longest was 2.4 s.

**What the 14 long gaps at 15 pages look like**

| Possible cause                           | Fits the records?                                                                                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| No new layout                            | No. One was accepted within about 2.5 s each time, as in the short gaps                                                                             |
| A layout whose link did not open in time | Yes, all 14. No third page sent the page a data frame until the very end; seven links came into use late, seven not at all before the count stopped |
| A link that opened and carried nothing   | No sign of it. Frames came within about 1.5 s of the last signalling step, where the gap ended                                                      |
| The cut-off page was busy                | Not supported: 21 to 30 % CPU over its stay, as in short gaps. A busy page at the other end may add to it                                           |

In 13 of the 14 nearly every own send of the cut-off page in the gap was refused with `no-route` and went to the server. The other had a second page that it could still send to.

**The server held the signalling back.** A link opens after messages that go through the server. From the server taking such a message to passing it on, from the start of sending:

| Runs at 15 pages           | Messages | Median wait | 90th percentile | Longest | Never passed on |
| -------------------------- | -------: | ----------: | --------------: | ------: | --------------: |
| 37 calm runs               |    1,939 |        1 ms |            2 ms |   1.0 s |             211 |
| 1422, Today, collapsed     |       91 |        1 ms |            8 ms |   0.2 s |               7 |
| 1423, Early, collapsed     |      185 |       1.0 s |          10.6 s |  19.1 s |              14 |
| 1520, no resend, collapsed |      113 |       3.3 s |          16.9 s |  25.9 s |               1 |
| 1526, no resend, collapsed |       87 |       5.9 s |          19.4 s |  28.2 s |              28 |
| 1526, Early, collapsed     |      199 |       3.8 s |          21.6 s |  26.9 s |              40 |

So under a collapse the page waits for a link, and the link waits for the same server that carries the handed-over messages. That these messages are what
filled its queue is **inferred** and was not measured. If it holds, it would be the way in which hand-overs keep a room down. Today's collapse, 1422, shows no such wait.

**Overlap with late pairs.** Pairs whose recipient was in such a gap when the message was sent:

| Runs                           | Later than 3 s: all | In a gap | Later than 7 s: all | In a gap | Missed: all | In a gap |
| ------------------------------ | ------------------: | -------: | ------------------: | -------: | ----------: | -------: |
| 7, good: Today, 10 runs        |                 141 |       21 |                 126 |       21 |           0 |        0 |
| 15, good: Today, 13 calm runs  |                 344 |       76 |                 314 |       74 |           0 |        0 |
| 15, good: Early, 12 calm runs  |                 359 |      134 |                   0 |        0 |           0 |        0 |
| 15, good: the 5 collapsed runs |              13,509 |    2,087 |               8,985 |    1,624 |       2,003 |      468 |
| mobile-like: Today, 6 runs     |                 563 |       56 |                  45 |        5 |           0 |        0 |
| poor: Today, 12 runs           |               2,988 |       96 |               1,487 |       44 |           0 |        0 |

- About one in six of Today's late pairs at 7 pages and one in four at 15 fall in such a gap, all of them short ones. At 7 pages most late pairs went to a page that had just joined.
- In the collapsed runs it is 15 % of the pairs later than 3 s and 23 % of the missed ones.
- **The long gaps mostly came after the collapse had begun.** In four of the five runs the first burst of hand-overs came before the first gap over 3 s, in 1526 under Early at the
  same moment. Under Today in 1422 a gap of 3.4 s ended 1.7 s before the burst.

**What the records lack:** which link a layout gave a page and when it arrived there, when a connection opened, CPU by the second, and what filled the server's queue. A run with
`edge-trial-link-observer.ts` could give the first two.

A second agent recounted the gaps, their causes and the overlap blind, with its own code. The counts agree. It found the wait at the server, which was then counted again for the table above.

## A possible platform fault, not proven

In one spoiled run of Today at 15 pages, 14 messages never reached the application of two pages that stayed. 9 of them were told `acknowledged`.
Their RTC copies had reached the data channel of the first page 10 to 18 s late. An analysis was using a processor during that run, which is why it does not count.
`acknowledged` means that the receiver's ALM took the message, so this need not break a promise, but nothing told either side. The cause was not found. It did not happen in any counted run.

## The review

An agent that did not know the conclusion reviewed the change and recomputed the figures from the stored runs with a script of its own. All counts and percentiles in the
tables agree, and so does the verdict by the letter. It found no functional defect. It proved one comment in the code wrong, which is corrected.
It bundled the page of Today with the code from before the change and found the two equal for the trial's sends.
It did not recompute the ranges or the two extra settings.

## Limits and what was not checked

- One machine with four processors, the in-memory API, one kind of churn, 200-byte messages.
- The connections to the server were delayed and stalled but lost nothing, which favours Today and Early on the bad networks.
- Cells 1 and 2 have 10 and 6 rounds, cells 4 and 5 have 6, cell 3 has 4. Round 1440 is void and was replaced by 1442; 1443 and 1444 were added after the first two had
  been seen, since two rounds pointed in opposite ways. The container restarted during cell 1; the 8 stored rounds were kept, and the
  round under way was run again. Round 1420 was run again because an analysis of mine ran beside it. Round 1423 is void and was replaced by 1426. The first try
  of round 1465 was cut off by a time limit.
- Run and passed: all unit tests under `packages/tests/shared`, `shared-web`, `shared-test` and the trial's own, and the type checks of `shared`, `shared-web`, `api-v1` and the tests.
- Not run: the ALM conformance lane, the Bun tests, the PostgreSQL API, `local-checkpoint` sends across a reload, hop-ordered sends in a browser, option A of D1215,
  and any hosted run.
- The product change is commits `02e6694` and the one that corrects its comment; its first test is `1d63f49`.
- The switch between the arms is in the trial alone: it bundles one page an arm with the constant replaced. It would not ship.

## Trace of round 1526, second by second

Early and Today on seed 1526, from the start of sending. The two rooms had different layouts, so the columns are not a like-for-like comparison. "Median hop" is the time from a
data frame sent to its arrival at the next page. A row counts what happened in that second, so frames that arrive may have been sent in an earlier one. A second agent recomputed these columns with its own code, and they agree.

| Second | Early: sent | Handed over: RTC end, no route | First copies by RTC, server | RTC frames sent, arrived | Median hop, ms | Today: sent | Handed over: RTC end, no route | First copies by RTC, server | RTC frames sent, arrived | Median hop, ms |
| -----: | ----------: | -----------------------------: | --------------------------: | -----------------------: | -------------: | ----------: | -----------------------------: | --------------------------: | -----------------------: | -------------: |
|      0 |           2 |                           0, 0 |                       10, 0 |                   14, 13 |              5 |           2 |                           0, 0 |                       12, 0 |                   16, 15 |              8 |
|      1 |           6 |                           0, 0 |                       55, 0 |                   54, 53 |              7 |           6 |                           0, 0 |                       60, 0 |                   66, 62 |              7 |
|      2 |           6 |                           0, 0 |                      106, 0 |                 105, 106 |              6 |           6 |                           0, 0 |                       90, 0 |                   85, 89 |              6 |
|      3 |           4 |                           0, 0 |                       60, 0 |                   59, 60 |              4 |           4 |                           0, 0 |                       72, 0 |                   67, 68 |              4 |
|      4 |           8 |                           0, 0 |                       89, 0 |                   92, 91 |              3 |           9 |                           0, 0 |                       79, 0 |                   87, 84 |              5 |
|      5 |           4 |                           0, 0 |                       70, 0 |                   66, 67 |              3 |           3 |                           0, 0 |                       77, 0 |                   69, 72 |              3 |
|      6 |           6 |                           0, 0 |                       53, 0 |                   58, 56 |              4 |           6 |                           0, 0 |                       54, 0 |                   58, 56 |              4 |
|      7 |           6 |                           0, 0 |                       87, 0 |                   87, 88 |              8 |           6 |                           0, 0 |                       88, 0 |                   89, 87 |              7 |
|      8 |           3 |                           0, 0 |                       43, 0 |                   38, 39 |             20 |           4 |                           0, 0 |                       62, 0 |                   61, 65 |              5 |
|      9 |           9 |                           0, 0 |                       74, 0 |                   81, 78 |              7 |           8 |                           0, 0 |                       90, 0 |                   90, 87 |              6 |
|     10 |           5 |                           0, 1 |                      75, 12 |                   77, 78 |              6 |           5 |                           0, 0 |                       96, 0 |                   93, 96 |              4 |
|     11 |           6 |                           0, 0 |                       56, 2 |                   64, 58 |             12 |           6 |                           0, 0 |                       62, 0 |                   73, 72 |              4 |
|     12 |           5 |                           0, 0 |                       84, 0 |                   90, 93 |              8 |           7 |                           0, 0 |                      111, 0 |                 106, 107 |              3 |
|     13 |           5 |                           2, 0 |                       68, 2 |                   69, 65 |              7 |           4 |                           0, 1 |                      45, 13 |                   41, 41 |              3 |
|     14 |           8 |                           0, 1 |                      52, 11 |                   68, 60 |              9 |           7 |                           0, 0 |                       77, 0 |                   80, 80 |              3 |
|     15 |           4 |                           1, 0 |                       52, 1 |                   56, 59 |              6 |           5 |                           0, 0 |                       80, 0 |                   81, 81 |              4 |
|     16 |           6 |                           4, 1 |                       34, 2 |                   43, 45 |              6 |           5 |                           1, 0 |                       43, 1 |                   48, 45 |              5 |
|     17 |           5 |                           5, 0 |                      28, 17 |                   52, 49 |              9 |           7 |                           0, 0 |                      113, 0 |                 110, 113 |              4 |
|     18 |           5 |                           5, 0 |                      101, 4 |                 116, 104 |             18 |           4 |                           0, 0 |                       52, 0 |                   52, 52 |              2 |
|     19 |           7 |                           3, 1 |                      46, 14 |                   79, 70 |             60 |           7 |                           0, 0 |                       64, 0 |                   70, 67 |              5 |
|     20 |           5 |                           4, 0 |                      24, 13 |                   49, 52 |             17 |           5 |                           0, 0 |                       84, 0 |                   84, 86 |              4 |
|     21 |           4 |                           9, 1 |                       17, 6 |                   37, 35 |             12 |           5 |                           2, 0 |                       48, 1 |                   45, 45 |              5 |
|     22 |           5 |                           5, 0 |                      32, 21 |                   40, 35 |             29 |           6 |                           0, 0 |                       75, 1 |                   82, 78 |             11 |
|     23 |           5 |                           6, 0 |                      32, 27 |                   46, 42 |             10 |           6 |                           0, 0 |                       76, 0 |                   71, 74 |              7 |
|     24 |           8 |                           2, 1 |                      43, 31 |                   74, 63 |             16 |           8 |                           0, 0 |                      106, 0 |                 108, 107 |              5 |
|     25 |           5 |                           4, 0 |                      45, 17 |                   89, 90 |              7 |           4 |                           0, 0 |                       97, 0 |                   96, 99 |              3 |
|     26 |           4 |                           8, 1 |                       34, 0 |                   72, 68 |              5 |           6 |                           0, 1 |                      25, 13 |                   22, 22 |              3 |
|     27 |           5 |                           5, 0 |                       56, 1 |                   85, 92 |              4 |           6 |                           0, 0 |                       35, 0 |                   37, 37 |              2 |
|     28 |           5 |                           7, 0 |                       40, 0 |                   51, 50 |              6 |           5 |                           0, 0 |                       77, 0 |                   82, 81 |              2 |
|     29 |           8 |                           6, 1 |                      21, 19 |                   40, 33 |             17 |           8 |                           0, 0 |                      132, 0 |                 137, 134 |              4 |
|     30 |           6 |                           1, 1 |                       35, 5 |                   46, 47 |              5 |           3 |                           0, 0 |                       80, 0 |                   75, 79 |              2 |
|     31 |           4 |                           8, 2 |                       18, 0 |                   48, 44 |              5 |           6 |                           0, 0 |                       66, 0 |                   69, 67 |              4 |
|     32 |           6 |                           4, 0 |                       47, 0 |                   66, 77 |              7 |           6 |                           0, 0 |                       83, 0 |                   83, 85 |              4 |
|     33 |           6 |                           4, 2 |                       55, 0 |                   77, 73 |              7 |           5 |                           0, 0 |                       60, 0 |                   58, 58 |              5 |
|     34 |           7 |                           2, 1 |                       39, 1 |                   88, 68 |             10 |           8 |                           3, 0 |                       68, 9 |                   73, 70 |              9 |
|     35 |           5 |                           2, 1 |                       34, 2 |                   44, 46 |              6 |           3 |                           0, 0 |                       79, 0 |                   81, 78 |             11 |
|     36 |           5 |                           8, 2 |                       29, 4 |                   50, 46 |              7 |           7 |                           0, 0 |                      100, 0 |                  97, 102 |              3 |
|     37 |           5 |                           5, 0 |                      29, 16 |                   40, 38 |              9 |           6 |                           0, 0 |                       95, 0 |                   97, 98 |              3 |
|     38 |           6 |                           5, 2 |                      18, 23 |                   27, 24 |              7 |           5 |                           0, 0 |                       63, 0 |                   63, 63 |              3 |
|     39 |           7 |                           3, 1 |                      27, 28 |                   39, 31 |              5 |           7 |                           0, 0 |                       90, 0 |                   92, 91 |              5 |
|     40 |           5 |                           4, 0 |                      15, 21 |                   19, 18 |              2 |           4 |                           0, 0 |                       58, 0 |                   63, 61 |              3 |
|     41 |           5 |                           7, 2 |                      13, 34 |                   19, 19 |              3 |           7 |                           0, 0 |                       83, 0 |                   82, 83 |              5 |
|     42 |           5 |                           4, 0 |                       28, 6 |                   32, 32 |              3 |           5 |                           3, 0 |                       73, 3 |                   71, 73 |              3 |
|     43 |           6 |                           6, 1 |                      21, 10 |                   22, 22 |              2 |           5 |                           0, 0 |                       65, 0 |                   68, 68 |              4 |
|     44 |           7 |                           4, 1 |                      23, 14 |                   29, 29 |              2 |           8 |                           0, 0 |                       99, 0 |                   98, 96 |              3 |
|     45 |           5 |                           2, 0 |                      12, 32 |                   18, 17 |              3 |           3 |                           0, 0 |                       48, 0 |                   46, 48 |              6 |
|     46 |           5 |                           7, 2 |                      15, 64 |                   19, 18 |              6 |           7 |                           0, 0 |                       59, 0 |                   66, 60 |              6 |
|     47 |           5 |                           5, 0 |                      29, 61 |                   30, 32 |              3 |           5 |                           4, 0 |                       86, 0 |                   82, 86 |              6 |
|     48 |           6 |                           6, 1 |                      21, 26 |                   22, 22 |              3 |           6 |                           0, 1 |                      51, 14 |                   52, 52 |              6 |
|     49 |           7 |                           4, 1 |                      23, 31 |                   29, 29 |              3 |           7 |                           0, 0 |                      107, 0 |                 112, 110 |              6 |
|     50 |           5 |                           3, 1 |                       9, 10 |                   11, 11 |              2 |           5 |                           0, 0 |                       94, 0 |                   88, 92 |              2 |
|     51 |           5 |                           6, 1 |                      16, 25 |                   21, 21 |              3 |           7 |                           0, 0 |                       85, 0 |                   88, 87 |              4 |
|     52 |           5 |                           4, 1 |                      56, 19 |                   63, 57 |             65 |           5 |                           0, 0 |                       64, 0 |                   65, 65 |              6 |
|     53 |           5 |                           6, 3 |                      27, 15 |                   26, 30 |             12 |           5 |                           0, 0 |                       54, 0 |                   55, 54 |              7 |
|     54 |           9 |                           2, 1 |                      46, 21 |                   52, 54 |              6 |           8 |                           0, 0 |                      102, 0 |                 106, 104 |              5 |
|     55 |           4 |                           3, 2 |                       10, 8 |                   12, 12 |              4 |           4 |                           1, 0 |                       67, 1 |                   64, 67 |              3 |
|     56 |           5 |                           5, 1 |                      19, 36 |                   36, 34 |              5 |           6 |                           1, 0 |                       70, 1 |                   78, 74 |              4 |
|     57 |           5 |                           2, 1 |                      21, 25 |                   24, 26 |              3 |           5 |                           0, 0 |                       83, 0 |                   75, 79 |              3 |
|     58 |           6 |                           8, 3 |                      20, 38 |                   29, 29 |              2 |           5 |                           0, 0 |                       46, 0 |                   47, 45 |              6 |
|     59 |           8 |                           2, 1 |                      28, 38 |                   36, 36 |              5 |           7 |                           0, 0 |                       94, 0 |                 100, 100 |              7 |
|     60 |           4 |                           4, 2 |                        8, 7 |                   16, 16 |              6 |           5 |                           3, 0 |                       67, 0 |                   64, 64 |              5 |
|     61 |           5 |                           4, 2 |                      17, 21 |                   23, 23 |              4 |           6 |                           0, 0 |                       62, 0 |                   66, 65 |              7 |
|     62 |           5 |                           4, 2 |                       6, 12 |                     7, 7 |              1 |           5 |                           0, 0 |                       94, 0 |                   89, 91 |              4 |
|     63 |           6 |                           6, 2 |                       9, 37 |                   11, 11 |              1 |           6 |                           0, 0 |                       70, 0 |                   74, 74 |             11 |
|     64 |           8 |                           2, 2 |                      11, 36 |                   14, 14 |              4 |           8 |                           0, 0 |                      115, 0 |                 118, 118 |              3 |
|     65 |           4 |                           3, 2 |                       3, 57 |                     5, 5 |              1 |           5 |                           0, 0 |                       74, 0 |                   72, 69 |              5 |
|     66 |           5 |                           4, 2 |                      11, 27 |                   15, 15 |              3 |           5 |                           0, 0 |                       73, 0 |                   72, 75 |              2 |
|     67 |           5 |                           4, 2 |                        6, 7 |                     7, 7 |              6 |           5 |                           0, 0 |                       67, 0 |                   66, 66 |              4 |
|     68 |           6 |                           5, 2 |                       9, 24 |                   12, 12 |              1 |           6 |                           0, 0 |                       78, 0 |                   78, 78 |              3 |
|     69 |           8 |                           2, 2 |                      11, 19 |                   14, 14 |              3 |           7 |                           1, 0 |                       82, 1 |                   85, 84 |              2 |
|     70 |           4 |                           2, 2 |                       3, 14 |                     7, 7 |              2 |           5 |                           0, 0 |                       67, 0 |                   66, 66 |              5 |
|     71 |           5 |                           5, 2 |                       9, 26 |                   16, 16 |              3 |           5 |                           0, 0 |                       62, 0 |                   61, 62 |              4 |
|     72 |           5 |                           3, 2 |                       7, 39 |                     5, 6 |              3 |           5 |                           0, 0 |                       64, 0 |                   65, 65 |              4 |
|     73 |           6 |                           6, 4 |                        3, 4 |                     4, 4 |              3 |           6 |                           1, 0 |                       82, 0 |                   84, 84 |              3 |
|     74 |           8 |                           3, 4 |                       5, 20 |                     6, 6 |              5 |           7 |                           0, 0 |                       87, 0 |                   88, 88 |              5 |
|     75 |           5 |                           0, 3 |                       3, 52 |                     5, 5 |              2 |           6 |                           0, 0 |                       98, 0 |                 100, 100 |              4 |
|     76 |           4 |                           4, 4 |                       2, 61 |                     4, 4 |              2 |           5 |                           0, 0 |                       68, 0 |                   66, 65 |              3 |
|     77 |           5 |                           2, 3 |                       3, 85 |                     5, 5 |              3 |           6 |                           0, 0 |                       90, 0 |                   93, 94 |              3 |
|     78 |           6 |                           3, 4 |                       3, 66 |                     4, 4 |              3 |           6 |                           0, 0 |                       74, 0 |                   76, 73 |              5 |
|     79 |           8 |                           2, 4 |                       5, 67 |                     6, 6 |              2 |           6 |                           0, 0 |                       72, 0 |                   73, 75 |              4 |
|     80 |           5 |                           0, 3 |                       3, 35 |                     5, 5 |              2 |           6 |                           0, 0 |                       90, 0 |                   88, 89 |              3 |
|     81 |           4 |                           3, 2 |                      0, 145 |                     1, 1 |              2 |           4 |                           3, 0 |                       40, 3 |                   43, 43 |              4 |
|     82 |           5 |                           2, 5 |                       5, 25 |                     8, 8 |              3 |           6 |                           0, 0 |                       90, 0 |                   87, 87 |              5 |
|     83 |           6 |                           1, 4 |                       3, 11 |                     3, 3 |              2 |           6 |                           0, 0 |                       78, 0 |                   78, 78 |              3 |
|     84 |           8 |                           4, 4 |                      5, 123 |                     7, 7 |              3 |           6 |                           0, 0 |                       68, 0 |                   69, 68 |              3 |
|     85 |           5 |                           0, 3 |                       3, 10 |                     5, 5 |              1 |           6 |                           0, 0 |                       88, 0 |                   87, 88 |              2 |
|     86 |           4 |                           3, 2 |                       4, 27 |                     7, 7 |              1 |           4 |                           4, 0 |                       44, 0 |                   48, 48 |              3 |
|     87 |           5 |                           2, 3 |                       3, 23 |                     5, 5 |              5 |           6 |                           0, 0 |                       84, 0 |                   82, 82 |              3 |
|     88 |           6 |                           3, 3 |                      4, 101 |                     7, 7 |              3 |           6 |                           0, 0 |                       79, 0 |                   78, 78 |              4 |
|     89 |           8 |                           2, 3 |                       6, 25 |                     7, 7 |              3 |           6 |                           0, 0 |                       68, 0 |                   68, 67 |              3 |
|     90 |           5 |                           1, 3 |                        8, 0 |                   11, 11 |              2 |           0 |                           0, 0 |                       11, 0 |                   10, 11 |              7 |
|     91 |           4 |                           4, 2 |                       2, 44 |                     6, 6 |              8 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     92 |           5 |                           3, 2 |                       7, 14 |                     8, 8 |              3 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     93 |           6 |                           4, 3 |                       5, 29 |                     7, 7 |              1 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     94 |           8 |                           2, 3 |                       6, 61 |                   10, 10 |              2 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     95 |           5 |                           1, 3 |                       4, 23 |                     7, 7 |              2 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     96 |           4 |                           5, 3 |                       2, 23 |                     5, 5 |              1 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     97 |           5 |                           3, 2 |                       4, 11 |                     7, 7 |              3 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     98 |           6 |                           4, 3 |                       4, 22 |                     5, 5 |              3 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
|     99 |           1 |                           2, 1 |                       0, 23 |                     4, 4 |              9 |           0 |                           0, 0 |                        0, 0 |                     0, 0 |              - |
