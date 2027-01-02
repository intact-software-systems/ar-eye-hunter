# One trial for the bad networks and for 15 pages: four ways in turn

The rules were written on 2026-12-31, before anything was run or built, and are fixed since commit 4e58e94e7. **The maintainer answered "Test both" the same day,** [for measurement only](#writes-outside-appinbox). **Base of all four ways: `main` at 894c8f8a7,** with #1593 in it. It belongs to [the search for the best way](alm-edge-reliable-rtc.md) and takes the place of F against today alone in [the trial of the wait](alm-edge-reliable-rtc-resend-wait.md#the-comparison). Figures are **measured**, **calculated** or **assumed**, as marked.

It answers two questions with the same rounds:

1. **Does F bring rooms of 15 down?** F had 2 collapses in 7 runs, today 1 in 14 (measured, 2026-12-27).
2. **How does a finished form of the two ends do on a bad network?** An unfinished one, without the server, missed 21 of 3,073 pairs on poor (measured).

## In short

- **Both tests have run.** With the server's help: [what the rounds say](#what-the-rounds-say). Without it: [what the two networks say](#what-the-two-networks-say-together). The points below are from before the first run.
- **Before the trial two of the four ways had run in browser rooms: T and O.** EB had not, and F had no code. Since then [all four stand on one `main`](#the-build).
- **45 rounds** are needed to see 2 in 7 against 1 in 14 in 8 of 10 trials, 58 for 9 of 10 (calculated). For all four ways that is 7.1 and 9.1 hours at 15 pages alone.
- **It can be had for less:** 20 rounds of all four, and rounds 21 to 45 of T and F only if F collapsed twice or more by then. That is 3.1 to 5.1 hours.
- **The whole trial takes 11.3 to 13.3 hours** of runs (calculated), one after the other on this machine, without void rounds and without the building.
- **The old 2 in 7 may no longer hold.** Those runs handed over to the whole room. Since #1473 the server gets only who is missing.
- **So a fourth room is proposed:** one page is slowed on purpose. It makes the start of a collapse happen in every round and does not wait for chance.

## The four ways

| Way    | What it is                                                                                                                                               | Sends again over RTC                                             | The server gets who is missing         |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------- |
| **T**  | Today, as `main` is                                                                                                                                      | After 2, 4 and 6 s                                               | After 8 s                              |
| **O**  | T, whose relays hold confirmations up to 25 ms and send them in one frame, handled in one step                                                           | As T                                                             | After 8 s                              |
| **F**  | T without a resend over RTC                                                                                                                              | Never                                                            | After 2 s                              |
| **EB** | The two ends own delivery and relays only pass on. A relay sends the confirmations for one neighbour together, as O does. Setting as judged on the bench | Once, after the measured round trip, 0.5 s at least, 8 s at most | After the last wait, 8 s at the latest |

- **All four:** a first copy that RTC refuses goes to the server at once.
- **EB against F or O is not a test of one thing.** EB differs from both in design and in times: it resends after 0.5 s or more and hands over sooner. On the good bench its earlier arrival came from its times and not from its design (the "Fairness" part of the comparison page on `claude/alm-large-room-today`). EB runs as it was judged there, and nothing is tuned for this trial.
- **EB says `acknowledged` more strictly.** It counts only who confirmed. T counts a player who left as outside once the server has the message (D532). So "told undelivered" is read apart for messages whose missing player had left.

### Which can already run in browsers

Merges were tried without writing them, against `main` at 139d6f1ae. That a merge has no conflict does not show that it works.

| Way    | Code                                                                                                             | Has run in browser rooms                                             | Missing for the newest `main`                                                                                                                                |
| ------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **T**  | `main`, arm `today-fallback`                                                                                     | **Yes,** on all networks used here, on `main` of 2026-12-31          | Nothing but laying the harness over it                                                                                                                       |
| **O**  | `claude/alm-bundled-confirmations`, ddc4113be; product code, not on `main`                                       | **Yes,** at 7 and 15 pages on the good network. **Not on a bad one** | Three code files, a README and two test files conflict, two of the code files where confirmations are taken in. Then its tests and the bench check once more |
| **EB** | `claude/alm-large-room-today`, arm `ends-joining`; in the harness, with the one-path rule (D1370) in the product | **None found.** One page alone in Chromium with recorded traffic     | One conflict in the product and one in the page of the harness. A pilot in browsers. And the limit for a full channel, see below                             |
| **F**  | **None.** The old switch replaces a line that only that trial's branch had, and handed over to the whole room    | Its old form: 7 and 15 pages good, 30, poor and mobile-like          | **The maintainer's answer,** since it writes outside AppInbox more often. Then under 30 lines (assumed)                                                      |

- **The ways need three or four checkouts of one `main`,** because O and F change the product and EB needs the one-path rule. T stays exactly `main`. One small script runs them in turn; the harness turns only the arms of one checkout.
- **One harness for all.** The options needed lie on three branches: leaving by tab and crash and the count of rows here, `ends-joining` on the large-room branch, the slowed page (`--slow`) on `claude/edge-rtc-early-handover`.
- **EB's joining partly escapes the product's limit for a full channel** (read, not measured). The product checks when it hands a frame over; what the joining then holds for up to 25 ms goes out without a second look. On a slow uplink that limit sets how long the queue gets. **EB runs only with the limit in its joining.** **The form that runs is the large-room session's own** (28 lines in the harness, off by default, commit 0a21058c7, its test inputs 72e5fdaeb): what the joining holds counts as unsent, so the product's own check refuses the next frame. It is not the form judged on the bench. **It is a little stricter than the product would be:** held confirmations count at their size before joining. On that session's good link it refused no frame at 30 pages and one message a second, up to 104 tries on one page at 50 and up to 228 at 100, where the judged form refused none (its session's figures, not recounted). Its wait of up to 50 ms before confirming stays as judged.
- **EB's setting is given in full,** since the browser harness has other defaults than the bench: `--ack-timeout 500 --min-wait 500 --max-wait 8000 --resends 1 --refused-retry 250 --hand-over 8000 --ack-delay 50 --confirmation-ttl 30000 --joining-counts-held on`. Its session confirmed the line against a judged run (2026-12-31); the last option is the limit above.

**On this branch F is a switch that is off by default,** and it never ships.

## The build

Done on 2026-12-31, before any browser round. The table above shows the state before it.

| Way    | Where it is                                                                                                                                  | Shown to be the same or right by                                                                                                                                                                                                                                                                          |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T**  | `main` at 894c8f8a7, unchanged                                                                                                               |                                                                                                                                                                                                                                                                                                           |
| **O**  | [`o.patch`](alm-edge-reliable-rtc-joint-trial/o.patch) over this branch: 18 files, 513 lines added, 152 removed                              | On the bench at rounds 30100, 30101 and 30150 it sends 0.54, 0.58 and 0.43 times T's confirmation frames; in its own trial it was 0.64, 0.51 and 0.43. No pair missed or told wrongly. Compared with ddc4113be only one block differs: `main` had made the same repair itself (#1516), so `main`'s stands |
| **F**  | At that time on this branch, in 3a341b1ad too: `FALLBACK_LEG_MAX_RECEIPT_RESENDS`, undefined as shipped; the page of its arm is built with 0 | Tests seen failing first. With the value undefined a bench run is identical to today's. On the bench it hands over after 2.0 s at the median                                                                                                                                                              |
| **EB** | On this branch, in the harness                                                                                                               | The same three rounds: nothing missed. 7.5 and 18.3 confirmation frames a message at 7 and 15 pages against 7.0 and 17.7 when judged, 4 to 7 % more bytes. The limit changes nothing on the good network                                                                                                  |

- **All ways send somewhat more bytes than in the stored rounds.** Likely because a message's id now names its sender (D1475). Not traced.
- **O leaves tests of `main` red,** four to six, changing from run to run: `al-inbound-acknowledgement-evidence` expects no wait of 25 ms, and `rtc-control-boundary-observation` a record for each confirmation. Its own page names them. For a pull request they would have to be settled.
- **F still answers a player who asks for a copy** (not in sync), as T does. Such a copy opens a new wait of 2 s. Stored and hop-ordered messages go to the server for the whole room, as today, but after 2 s.
- **`main` now refuses a list on which nobody is in the room** (D1433). So a hand-over of EB that lacks only a leaver writes less at the server than when it was judged.
- One agent that wrote none of it reviewed F, O and the harness. It found no fault in F and O, and five in the driver and the figures.

## The pilot, which does not count

One round of each room on 2026-12-31, all four ways in turn, code at b728e4f07. 16 runs, none failed, none void ([figures](alm-edge-reliable-rtc-joint-trial/pilot.jsonl)). **One run a cell shows that the ways work, and ranks nothing.** All measured.

| Room            | Figure                        |         T |         O |         F |        EB |
| --------------- | ----------------------------- | --------: | --------: | --------: | --------: |
| Slowed page, 10 | Pairs later than 3 s          |      44 % |      47 % |     1.0 % |      17 % |
|                 | Server copies; rows a message | 6.4; 16.7 | 5.6; 14.8 |  1.2; 7.7 |  1.7; 7.8 |
| Poor, 7         | Pairs later than 3 s          |      49 % |      45 % |      11 % |      38 % |
|                 | Server copies; rows a message | 3.0; 24.6 | 3.0; 24.2 | 3.7; 26.5 | 1.9; 22.6 |
| Mobile-like, 7  | Pairs later than 3 s          |     3.9 % |     6.5 % |     0.2 % |     2.5 % |
|                 | Server copies; rows a message | 0.34; 6.2 | 0.48; 6.8 | 0.94; 8.5 | 0.08; 4.7 |
| Good, 15        | Pairs later than 3 s          |     0.3 % |     0.4 % |         0 |         0 |
|                 | Server copies; rows a message | 0.12; 7.9 | 0.13; 7.8 | 0.24; 8.0 | 0.24; 7.6 |

- **No case of truth in any room by the rules above.** No counted pair was missed, given twice or told wrongly.
- **EB is not late because of its limit.** It got 0 full-channel answers on the good network and 283 on mobile-like, and on poor 7,250 against T's 16,230. 6 and 7 of its confirmations were refused for good. Its late pairs on poor and with the slowed page wait for the server, which there takes over after 8.0 s at the median, the latest that its setting allows.
- **EB made the server insert fewer rows than today in all four rooms,** in this one run each. F inserted more on the two bad networks and fewer with the slowed page.
- **The slowed page itself,** whose pairs do not count: under T, O and F 5, 18 and 6 messages from it or to it were told undelivered though all had them, under O 2 `acknowledged` that it lacked. **Under O it also missed 40 messages.** Its connection to the server ended 77 s after the start, about 30 s after it had been freed, and for 23 s it got nothing. Why the connection ended is not known, and one run cannot say whether O had a part in it. It is watched in the counted rounds.

**Code of the counted rounds: c9bb3445f.** After the pilot the harness got one more note, for every way alike: when and why a page's connection to the server ended, by code and reason, and who closed it. It is told apart from the marks. One run of T with the older code, slowed page 65300, had been made by then; it was set aside and the room began anew.

## The counted rounds: the slowed page

20 rounds on 2026-12-31, all four ways in turn, code at c9bb3445f. 80 runs, none failed, none void ([figures](alm-edge-reliable-rtc-joint-trial/slowed.jsonl)). All measured. Rounds with a case, and cases, of 20 rounds. A message lost to several players counts once for each.

| What counts here                     |      T |             O |          F |         EB |
| ------------------------------------ | -----: | ------------: | ---------: | ---------: |
| Missed by a pair                     |  2; 62 |        3; 469 |          0 |       1; 2 |
| Told undelivered though all had it   | 7; 138 |        6; 173 |     7; 102 |       1; 8 |
| Given twice, or wrong `acknowledged` |      0 |             0 |          0 |          0 |
| **Truth in this room, by the rules** |      — | **undecided** | **passes** | **passes** |

- **F stays in the other rooms.** It lost nothing among the pages that were not slowed.
- **O is undecided, not failed:** one round more with a loss than T (one-sided p 0.50), and more cases of both kinds. 375 of its 469 lost pairs are of round 65303, in which T, EB and the slowed page under F lost messages too. [The trace](#the-losses-with-the-slowed-page-traced) finds the loss at the overloaded server, for T and O alike.
- **A fault of `main` that every way shares was looked for in that trace and plays no part in these losses.** While a page connects or connects again, only the state cache reads what comes in from the server. A room message sent to it then is confirmed `delivered`, and the application never gets it. Another session found this, with a failing test at 4759ee07f on `claude/alm-narrow-resend-trial`.
- **3 rounds started unlike** (65312, 65314, 65316): the slowed page served shares that differ by more than 0.15 between two ways. Without them the verdicts are the same.

Told, and no mark in this room:

| Told                                                |        T |        O |       F |       EB |
| --------------------------------------------------- | -------: | -------: | ------: | -------: |
| Rounds in which the slowed page lost its connection |       12 |       10 |       3 |        2 |
| Pairs with the slowed page itself: missed           | 12; 1010 |  10; 848 |  3; 175 |   3; 248 |
| The same: wrong `acknowledged`                      |   11; 90 |    6; 29 |    3; 5 |        0 |
| The same: told undelivered though all had it        |  20; 501 |  20; 357 | 18; 187 |    1; 70 |
| Pairs later than 3 s; than 8 s                      | 37; 25 % | 40; 26 % | 10; 1 % | 25; 15 % |
| Server copies a message                             |      5.1 |      5.3 |     3.5 |      2.5 |
| Rows inserted a message                             |     14.7 |     14.7 |    11.1 |      8.9 |
| … `runtime_state_store`                             |      9.4 |      9.5 |     6.9 |      5.4 |
| … `resource_inbox`                                  |      4.9 |      4.8 |     3.8 |      3.1 |
| … all other tables together                         |      0.4 |      0.4 |     0.4 |      0.4 |

- **Collapsed by the page's measure,** more than 1,000 pairs later than 3 s: T in 16 of 20 rounds, O in 19, EB in 14, F in 1. So with today's hand-over a room stays down while one page is slow, and with F's it mostly does not.
- **The slowed page's lost connection is not special to O.** `main` has it in 12 of 20 rounds. In 79 of the 80 runs a message was lost if and only if that connection ended. The one exception is a single message of the slowed page under EB, to a player who had joined 1 s before; its end was told as expired.
- **Why it ends:** the page closes it itself, with the reason `server-clock-unavailable`, 58 to 82 s after the slowing begins and 18 to 49 s after the page has its full speed again. That fits `main`'s rule that a page ends its connection when clock requests over an open socket have failed for 50 s (D1199). The record keeps the reason and not the single requests, so the 50 s are inferred.
- **That is a finding about `main`, apart from this trial.** A repair would first need a failing test: clock requests fail while the page is slow, the page recovers, and its connection should stay. Nothing is begun for it.

**The poor room was begun twice.** A run of the repository's tests had been started beside its first two runs, T and O of round 65000. They were stopped and set aside before anybody had read a figure of them.

## The counted rounds: the poor network

20 rounds of the four ways, 80 runs, on 2026-12-31 and 2027-01-01 (code c9bb3445f, `poor.jsonl` in this page's folder). No run failed, none was void, none collapsed, and nobody lost a server connection. All figures are measured. Brackets hold 95 % of 4,000 redraws of the rounds.

**Truth: no case of any kind, in any way.** No pair of about 10,900 a way was missed, nothing was given twice, no outcome was told wrongly. F, O and EB pass here.

| Against T, by round             |       T |                                 O |                                EB |                                      F |
| ------------------------------- | ------: | --------------------------------: | --------------------------------: | -------------------------------------: |
| Mark 3, later than 8 s          |    21 % |         -1.3 points (-3.3 to 0.7) |        -3.6 points (-6.5 to -0.9) |                -21 points (-24 to -18) |
| Mark 3, 99th percentile         |  11.1 s |                 -2 % (-6 to +2 %) |                -6 % (-12 to -1 %) |                   -44 % (-47 to -41 %) |
| **Mark 3, not later**           |       — |                         **holds** |                         **holds** |                              **holds** |
| **Mark 4,** later than 3 s      |    48 % | -0.4 points (-2.3 to 1.6), p 0.34 | -1.4 points (-4.4 to 1.3), p 0.18 | -32 points (-34 to -30), p below 0.001 |
| Mark 5, server copies a message |     3.3 |                              -9 % |                             -34 % |                                  +18 % |
| Mark 5, rows inserted a message |    24.9 |                              -2 % |                              -9 % |                                   +7 % |
| Mark 6, busiest page, bytes     | 15.2 KB |                             -18 % |                             -33 % |                                  -52 % |
| Mark 6, its processor share     |    30 % |                              19 % |                               9 % |                                    5 % |

- **O and EB hold, and neither is sooner than today by mark 4.** Between the two it is no gain either (p 0.22), so they are close here.
- **All stay within the limit on the server's price.** F is the only one that costs the server more than today.

**What came peer to peer, and what the server brought** (T, O and EB ranked with each other, F told apart):

| Of all counted pairs                        |            T |            O |           EB |             _F_ |
| ------------------------------------------- | -----------: | -----------: | -----------: | --------------: |
| **First copy over RTC**                     |       55.5 % |       61.5 % |       79.3 % |        _53.4 %_ |
| … of these within 1 s; 3 s; 8 s             | 27; 59; 97 % | 29; 60; 97 % | 28; 64; 98 % | _54; 99; 100 %_ |
| … within 3 s, of all pairs                  |       32.5 % |       36.7 % |       50.7 % |        _53.1 %_ |
| First copy from the server                  |       44.5 % |       38.5 % |       20.7 % |        _46.6 %_ |
| … its median after the send                 |        4.8 s |        6.1 s |        8.5 s |         _2.7 s_ |
| Messages handed over                        |         87 % |         84 % |         76 % |          _98 %_ |
| … when: 10th percentile, median             |   0.2; 8.1 s |   0.2; 8.1 s |   3.0; 8.0 s |    _2.0; 2.1 s_ |
| … at once, since RTC refused the first copy |          527 |          419 |           11 |           _157_ |

- **Here it is T and O that get the sooner help, not EB.** They hand a message over at once when its first copy finds no route or no ready channel, about one in five of theirs. EB tries RTC again. So EB brings more over RTC, and as many pairs in time, with less of the server.
- **These shares are not what RTC could do alone.** A pair that the server served first might have come over RTC later. The test without the server's help answers that.

Told, and no mark:

- **The server answered 100 of EB's hand-overs with `unauthorized`.** As many, and by round nearly the same number, went out when everybody still missing had left. So there was most likely nobody to serve. For T, O and F such an answer is not recorded.
- **Lost to a leaver** (pairs of a sender who left): T 218, O 223, EB 217, F 96.
- **`acknowledged` though a player who left lacks it:** T 19, O 20, EB 1, F 14 messages. In each one the player had left before the message was told as acknowledged.
- **Told undelivered though all had it, where one had left:** T 69, O 76, EB 101, F 15 messages.
- **A full channel answered** 1.0 million times under T, 0.5 million under O, 0.1 million under EB and 360 times under F. The product asks again and again while a channel is full. That goes with the busiest page's processor share, and why it asks so often is not traced.

## The counted rounds: the mobile-like network

12 rounds of the four ways, 48 runs, on 2027-01-01 (code c9bb3445f, `mobile-like.jsonl` in this page's folder). No run failed, none was void, none collapsed, and nobody lost a server connection. All figures are measured. Brackets as above.

**Truth: no case of any kind, in any way,** in about 19,500 pairs each. F, O and EB pass here.

| Against T, by round             |       T |                                 O |                                     EB |                                         F |
| ------------------------------- | ------: | --------------------------------: | -------------------------------------: | ----------------------------------------: |
| Mark 3, later than 8 s          |   0.4 % |         -0.1 points (-0.4 to 0.2) |              -0.1 points (-0.4 to 0.2) |                -0.4 points (-0.7 to -0.2) |
| **Mark 3, not later**           |       — |                         **holds** |                              **holds** |                                 **holds** |
| **Mark 4,** later than 3 s      |   6.7 % | -1.3 points (-3.8 to 1.1), p 0.16 | -2.1 points (-4.1 to -0.3), **p 0.04** | -6.5 points (-8.6 to -4.6), p below 0.001 |
| Mark 5, server copies a message |    0.55 |                              0.38 |                                   0.14 |                                      0.77 |
| Mark 5, rows inserted a message |     7.1 |                              -9 % |                                  -30 % |                                     +14 % |
| Mark 6, busiest page, bytes     | 13.8 KB |                             -19 % |                                  -20 % |                                     -23 % |
| Mark 6, its processor share     |    33 % |                              24 % |                                   20 % |                                      20 % |
| Told: 99th percentile           |   5.5 s |                             5.1 s |                                  5.3 s |                                     2.6 s |
| Told: median                    |  435 ms |                            360 ms |                                 348 ms |                                    336 ms |

- **EB holds mark 4 here, O does not.** With both bad networks held, the question "the two ends on a bad network" reads **better there** by the rules. The gain is small and its p is close to the limit. With a correction for the two networks looked at it would not pass; the rules ask for none.
- **Between O and EB there is no gain** (EB 0.8 points less, p 0.21). They are close on both bad networks, so the bench's figures and simplicity decide between them.

**What came peer to peer, and what the server brought:**

| Of all counted pairs                        |              T |             O |            EB |              _F_ |
| ------------------------------------------- | -------------: | ------------: | ------------: | ---------------: |
| **First copy over RTC**                     |         91.6 % |        94.1 % |        98.3 % |         _91.6 %_ |
| … of these within 1 s; 3 s; 8 s             | 77; 93; 99.9 % | 83; 95; 100 % | 84; 96; 100 % | _92; 100; 100 %_ |
| … within 3 s, of all pairs                  |         85.5 % |        89.5 % |        94.2 % |         _91.6 %_ |
| First copy from the server                  |          8.4 % |         5.9 % |         1.7 % |          _8.4 %_ |
| … its median after the send                 |          0.4 s |         0.4 s |         1.7 s |          _2.3 s_ |
| Messages handed over                        |           25 % |          19 % |          15 % |           _32 %_ |
| … when: 10th percentile, median             |     0.1; 8.1 s |    0.1; 8.1 s |    1.5; 8.0 s |     _2.0; 2.1 s_ |
| … at once, since RTC refused the first copy |            523 |           345 |            61 |            _233_ |

- **As on poor, T and O get the server's sooner help,** for a first copy that RTC refused. EB hands over a part sooner than 8 s too: a tenth of its hand-overs by 1.5 s.

Told, and no mark:

- **Most hand-overs after a wait were for players who had left:** T 581 of 851, O 543 of 698, EB 612 of 876, F 362 of 1,837. The server answered 640 of EB's with `unauthorized`.
- **Lost to a leaver** (pairs): T 108, O 120, EB 173, F 85.
- **`acknowledged` though a player who left lacks it:** T 42, O 35, EB 2, F 37 messages. In each one the player had left before.
- **Told undelivered though all had it, where one had left:** T 41, O 24, EB 59, F 30 messages.

## The counted rounds: 15 pages on the good network

20 rounds of the four ways, 80 runs, on 2027-01-01 (code c9bb3445f, `good-15.jsonl` in this page's folder). No run failed, none was void (the machine was 54 to 85 % busy), and nobody lost a server connection. All figures are measured. Brackets as above.

**Collapses: none, in any way.** So F is **cleared up to 22 %** by the table below, and rounds 21 to 45 are not run. No collapse in 20 runs rules out a rate above 14 % (calculated), for O and EB too. Today's way did not collapse either, so this room says nothing about who does so less often.

**Truth: no case of any kind, in any way,** in about 126,000 pairs each. F, O and EB pass here.

| Against T, by round             |       T |                            O |                           EB |                             F |
| ------------------------------- | ------: | ---------------------------: | ---------------------------: | ----------------------------: |
| Mark 3, later than 3 s          |  0.47 % | +0.08 points (-0.09 to 0.25) | -0.24 points (-0.48 to 0.10) | -0.47 points (-0.58 to -0.37) |
| **Mark 3, not later**           |       — |                    **holds** |                    **holds** |                     **holds** |
| Mark 5, server copies a message |    0.17 |                         0.17 |                         0.16 |                          0.25 |
| Mark 5, rows inserted a message |     8.0 |                         +1 % |                         -5 % |                          +3 % |
| Mark 6, busiest page, bytes     | 23.2 KB |                        -26 % |                        -14 % |                          -2 % |
| Mark 6, its processor share     |    56 % |                         42 % |                         46 % |                          53 % |
| Told: later than 8 s            |  0.46 % |                       0.55 % |                       0.04 % |                           0 % |
| Told: median                    |   77 ms |                        60 ms |                        47 ms |                         74 ms |
| Told: median to `acknowledged`  |  236 ms |                       215 ms |                       289 ms |                        227 ms |

**What came peer to peer, and what the server brought:**

| Of all counted pairs            |                T |                O |                EB |               _F_ |
| ------------------------------- | ---------------: | ---------------: | ----------------: | ----------------: |
| **First copy over RTC**         |           98.8 % |           98.7 % |            99.2 % |          _98.3 %_ |
| … of these within 1 s; 3 s; 8 s | 99.5; 100; 100 % | 99.5; 100; 100 % | 98.6; 99.8; 100 % | _100; 100; 100 %_ |
| … within 3 s, of all pairs      |           98.8 % |           98.7 % |            99.0 % |          _98.3 %_ |
| First copy from the server      |            1.2 % |            1.3 % |             0.8 % |           _1.7 %_ |
| Messages handed over            |              8 % |              8 % |               6 % |             _9 %_ |
| … when: 10th percentile, median |       8.0; 8.1 s |       8.0; 8.1 s |        1.5; 2.7 s |      _2.0; 2.0 s_ |

- **Here EB gets the help that F gets.** It hands over after 2.7 s in the median, T and O after 8.1 s. Its few pairs later than 8 s are to be read with that.
- **O costs the busiest page the least.** EB's busiest page sends and receives 17 % more bytes than O's (12 to 21 %).

Told, and no mark:

- **Lost to a leaver** (pairs): T 23, O 25, EB 2, F 0.
- **`acknowledged` though a player who left lacks it:** T 62, O 52, EB 24, F 67 messages. In each one the player had left before.
- **Told undelivered though all had it, where one had left:** EB 12, the others none.
- **No channel was ever full** in this room.

## The losses with the slowed page, traced

Read on 2027-01-01 from the raw records and the server's log of each run, after the last counted round. Measured, but where marked.

**The server took the messages in and did not get the copies out before they ended, under T, O and EB alike.** All 533 lost pairs, 62, 469 and 2, went the same way:

1. The sender got no confirmation through the slowed page and handed the message over after about 8 s, naming the player who lacked it.
2. The server took the message in (`admitted`), for all 533.
3. No confirmation of that player ever came back, and the server's own receipt for the message ended as `timed-out`.
4. The player's connection to the server had been whole all the time.

- **The server was overloaded and stood still for up to 4.6 s at a time** in the worst stretch of round 65304 under O. It runs in one process, with its database inside.
- **That alone does not explain the losses.** A stall stops every sender alike. But the server held some senders' messages for up to about 30 s, while it delivered newer ones of others within seconds. In 65304 under O all 50 lost pairs are ten messages in a row of one sender. In 65302, 41 of O's 44 are of one sender.
- **Why it held those is not found.** The order in which it works off its queue has a part. Nothing of it is changed here; a repair would first need a test that shows one sender waiting while others pass. Another session looks into it, from [an extract of the six runs](alm-edge-reliable-rtc-joint-trial/held-messages/README.md).
- **All losses lie in three neighbouring rounds,** 65302 to 65304, in six runs within 20 minutes. The machine was 78 to 89 % busy in them. Other runs were as busy and lost nothing.
- **It follows the load of the hand-over.** Nearly the whole room hands over every message while the page is slow:

| A run of the slowed room, mean of 20                        |      T |          O |     F |    EB |
| ----------------------------------------------------------- | -----: | ---------: | ----: | ----: |
| Messages handed over                                        |    469 |        463 |   334 |   269 |
| Copies asked of the server                                  |  3,236 |      3,424 | 2,207 | 1,595 |
| Seconds the server stood still, in stalls of 0.5 s and more |     38 |         40 |    31 |    18 |
| … in the rounds that lost pairs                             | 49; 62 | 52; 57; 63 |     — |    66 |

- **There is no sign that O's own design causes it.** O hands over as often as T, by the same rule, and its server stands still as long. T and F show the same held messages. O had more messages than T that no named player ever confirmed to the server, 256 against 134, which is not beyond chance by round (p about 0.12). Since the cause is not found, more cannot be said.
- **Much standing still alone does not lose a pair.** F had 65 s in round 65302 and lost none. F's copies reach the server after 2 s and not 8, so they have 6 s more until the message ends (the reason is assumed).
- **Told undelivered though all had it** has the same cause: the server had taken in every one of these messages, under all four ways, and confirmations came too late or not at all.
- **The fault of `main` at a page that connects again plays no part in these losses.** No player who lacked a message had lost its connection, and the server had a confirmation for none of them. Most copies cannot have been lost at the player's page either: the data messages that came in there, against the confirmations sent back, leave room for at most 83 of the 533. EB's two lost pairs are of a player who finished joining 5 to 7 s after the send.
- **What it means outside this machine is open.** A server with a database of its own and processors to itself may stand more (assumed, not measured).

**What came peer to peer in this room,** of all counted pairs, pages that were not slowed:

|                                      |            T |            O |           EB |            _F_ |
| ------------------------------------ | -----------: | -----------: | -----------: | -------------: |
| **First copy over RTC**              |       80.3 % |       78.4 % |       84.4 % |       _83.8 %_ |
| … within 1 s; 3 s; 8 s, of all pairs | 48; 62; 74 % | 45; 59; 72 % | 70; 75; 83 % | _73; 81; 83 %_ |
| First copy from the server           |       19.6 % |       21.1 % |       15.6 % |       _16.2 %_ |
| Messages handed over                 |         76 % |         75 % |         43 % |         _54 %_ |
| … median after the send              |        8.1 s |        8.1 s |        8.0 s |        _2.1 s_ |

**For O's truth: undecided by count; traced to the server as under today's way; no cause of its own found.** The rule stands as committed.

### How much of the server's load was needless

A hand-over is needless when everybody it names already had the message over RTC at the moment it was handed over, and only the confirmation was missing. Measured, means of a run:

| With one slowed page, 10 pages        |     T |     O |    EB |     _F_ |
| ------------------------------------- | ----: | ----: | ----: | ------: |
| Messages handed over                  |   469 |   463 |   269 |   _334_ |
| … needless as a whole                 |  39 % |  44 % |  40 % |  _42 %_ |
| **Copies asked of the server**        | 3,236 | 3,424 | 1,595 | _2,207_ |
| … **for a player who already had it** |  51 % |  53 % |  38 % |  _44 %_ |
| … for a player who lacked it          | 1,576 | 1,620 |   983 | _1,227_ |

| Needless copies asked, other rooms |        T |        O |       EB |        _F_ |
| ---------------------------------- | -------: | -------: | -------: | ---------: |
| Poor: player had it; had left      |  31; 4 % |  34; 5 % |  47; 6 % |  _32; 2 %_ |
| Mobile-like: had it; had left      | 19; 17 % | 18; 20 % | 18; 42 % | _32; 11 %_ |
| Good, 15 pages: had it; had left   |  8; 15 % |  5; 14 % | 32; 14 % |  _6; 10 %_ |

- **When one page is in trouble, half of what T and O ask of the server is not needed.** The copies came over RTC, and the confirmations did not get back through the slow page.
- **EB asks for half as many copies as T there.** Without a slowed page its needless share is higher on poor and at 15 pages, while it asks for fewer copies on poor (328 a run against 481) and about as many at 15 pages (100 against 102).
- **The API of this trial runs in one process with its database inside.** So the load is measured, and what a server of its own would make of it is not.

## A fault in EB's confirmations

**EB, and M2 with it, spread their confirmations more widely than meant.** Another session found it while building the complete edge version (#1626): while two layouts are in force after somebody joins or leaves, each page passes a confirmation on over both. EB stays as it was judged, and its bytes are to be read with that.

| RTC bytes a message, whole room |     T |     O |    EB | of EB, confirmations |
| ------------------------------- | ----: | ----: | ----: | -------------------: |
| Slowed page, 10 pages           | 79 KB | 66 KB | 52 KB |                28 KB |
| Poor, 7 pages                   | 35 KB | 33 KB | 26 KB |                14 KB |
| Mobile-like, 7 pages            | 28 KB | 24 KB | 24 KB |                13 KB |
| Good, 15 pages                  | 92 KB | 72 KB | 78 KB |                45 KB |

**How much of it the fault makes cannot be read from these records.** They count a page's confirmations and name neither their receiver nor the layout. Somebody joins or leaves every 6.5 s, and a replaced layout stays in force for 15 s, so there is hardly a stretch without two layouts to compare with.

## The recount

**Somebody who did not know which way is which counted the figures again,** on 2027-01-01, with a script of their own, from the raw records with the ways renamed W1 to W4. One of the four showed itself as another kind by its message types; no name was guessed.

- **Every mark comes out the same:** pairs, missed pairs, shares later than 3 and 8 s, 99th percentiles, collapses, first copies by route, server copies, rows by table, and the differences by round with their p.
- **One count is written differently.** A message told undelivered that concerned the slowed page and another player stands twice in the tables of that room, once in each. Each message counted once: T 535, O 427, F 241, EB 70.
- **Seen besides:** the two ways with the most late pairs in the slowed room, T and O, also kept the machine busiest (83 and 80 %, EB 69 %, F 72 %). Cause and effect are not told apart by that.

## What the rounds say

| Way    | Truth                                                     | Collapses          | Not later                | By itself                                                                                    |
| ------ | --------------------------------------------------------- | ------------------ | ------------------------ | -------------------------------------------------------------------------------------------- |
| **O**  | Passes in three rooms, **undecided** with the slowed page | Held               | Holds in all three rooms | **Undecided by count;** traced to the server as under today's way; no cause of its own found |
| **EB** | Passes in all four rooms                                  | Held               | Holds in all three rooms | **Holds**                                                                                    |
| **F**  | Passes in all four rooms                                  | Cleared up to 22 % | Holds in all three rooms | **Holds.** It stands outside the ranking                                                     |

- **F's collapses: cleared up to 22 %.** The old 2 in 7 is not seen again. In 20 rounds of a room this size and in 20 with a slowed page F lost nothing of the pages that were not slowed.
- **The two ends on a bad network: better there,** by a small gain on the mobile-like network alone.
- **O against EB on the bad networks: no gain in either direction.** The bench's figures and simplicity decide.
- **How the three did peer to peer can be read from these rounds only in part,** since the server helps each of them at other times. The test without it is the next one.

## How many rounds

### What is known at 15 pages

Every page sends each 2.5 s. **Collapsed** is a run with more than 1,000 pairs later than 3 s, void ones included, as before.

| Way, where                                  | Runs | Collapsed | Pairs missed in these runs | Machine busy in them |
| ------------------------------------------- | ---: | --------: | -------------------------- | -------------------- |
| T, earlier hand-over trial                  |   14 |         1 | 0                          | 88 %                 |
| T, trial of bundling, rounds 21200 to 21217 |   36 |         1 | 31                         | 98 %                 |
| T, this branch, `main` of 2026-12-31        |    6 |         0 |                            |                      |
| **T together**                              |   56 |     **2** |                            |                      |
| F's old form                                |    7 |     **2** | 29; 719                    | 91 %, 91 %           |
| One resend, then the server                 |   14 |         2 | 1; 1,254                   | 96 %, 83 %           |
| O as it is now, with one step               |   18 |         0 |                            |                      |
| Bundling alone, in both of its trials       |   50 |         4 | 2; 553; 2; 287             | 98 to 99 %           |
| The two ends alone, without the server      |    7 |         0 |                            |                      |

All measured; the rows of O and of bundling were counted for this page from the stored figures. Three things follow:

- **Today's rate may be nearer 1 in 28 than 1 in 14,** and today's collapses lose pairs too.
- **O's clean record says little:** 17 of its 18 runs lie in void rounds, and only one is of its last code.
- **A full machine is part of nearly all of them.** Eight of the ten were more than 90 % busy. On this container ten runs at 15 pages were 69 to 80 % busy, and none collapsed (measured). So collapses may be rarer here for every way.
- **2 in 7 is a weak figure.** Such a count fits any true rate from 4 to 71 % (calculated, 95 %, two-sided). All other upper limits on this page are one-sided, 95 %.

### Rounds to see a difference

Two ways, as many runs each, one-sided Fisher test, p at most 0.05. All calculated, exactly:

| True rate of F       | True rate of T | Rounds, seen in 8 of 10 trials | In 9 of 10 |
| -------------------- | -------------- | -----------------------------: | ---------: |
| **2 in 7 (29 %)**    | **1 in 14**    |                         **45** |     **58** |
| 29 %                 | 1 in 28        |                             32 |         39 |
| 40 %                 | 1 in 14        |                             24 |            |
| 20 %                 | 1 in 14        |                             98 |            |
| 14 %, twice as often | 1 in 14        |                            255 |            |

- With 20 rounds the first line is seen in only 4 of 10 trials.
- Three ways against T with a correction for three tests take 61 rounds. It is not used: F's collapses are one question, asked beforehand. For O and EB the rate is stated.
- **That EB collapses less than T cannot be shown here.** 0 against 1 in 14 takes 93 rounds.

### The way chosen: 20 rounds, then 25 more only if needed

| After round | F and T                                                                         | Then                                                                                |
| ----------: | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
|          20 | p at most 0.05: F collapsed 5 times or more against 0, 6 against 1, 8 against 2 | **Harm shown.** Stop                                                                |
|          20 | F collapsed not at all or once                                                  | **Cleared up to 22 %:** a higher rate is ruled out. Stop                            |
|          20 | Else                                                                            | Rounds 21 to 45, T and F only                                                       |
|          45 | p at most 0.05: 5 against 0, 7 against 1, 8 against 2, 10 against 3             | **Harm shown**                                                                      |
|          45 | Else, and F collapsed 5 times or less                                           | **Cleared up to a stated rate:** 13 % with 2, 16 % with 3, 19 % with 4, 22 % with 5 |
|          45 | Else                                                                            | **Undecided,** with both counts and their ranges                                    |

- **It loses nothing against 45 rounds at once** (all calculated):

| True rate of F and T | Harm shown | Cleared | Undecided |
| -------------------- | ---------: | ------: | --------: |
| 2 in 7 and 1 in 14   |       81 % |     1 % |      17 % |
| 20 % and 1 in 14     |       46 % |    13 % |      41 % |
| 1 in 14 both         |        2 % |    91 % |       8 % |
| 30 % both            |        5 % |     1 % |      94 % |

- **"Cleared" is no proof that F is as good as T.** It rules a high rate out. The verdict says the rate.
- **The first 20 and the first 45 rounds that formed count,** by their number. A round run in place of a void one is not among them.
- **O and EB stop at 20.** They miss mark 2 where the first line of the table shows harm. Else it counts as held, and the rate is told: with no collapse in 20 runs up to 14 % stays possible, with one 22 %.
- **If F is undecided but collapsed no more often than T, that is said beside it.**

## The slowed page: a proposal beside the three rooms

**A collapse began with a slow page** in the one run that was traced. An earlier trial made that on purpose: 10 pages, each sending every 1.5 s, nobody leaves, and the page that most others rely on runs 8 times slower for a stretch, with one page joining meanwhile. Pages other than the slow one lost messages in 15 of 18 runs with a hand-over to the whole room and in none of 12 with one to the missing players only, six of these with a single resend (measured).

- So this room asks what the collapses ask: does the hand-over keep a room down once it stumbles? It does so in every round. 20 rounds find 50 against 5 % in 94 of 100 trials, and 40 against 5 % in 81 (calculated).
- **It runs first.** If F fails there, F is out and runs in no further room. The other three go on, their order turning among three. The trial then takes 9.3 hours (calculated), and how often F collapses at 15 pages stays unanswered.
- **The runs of a round may start unlike.** Whom the slowed page serves is read before the stretch, as the earlier trial did. A round in which that share of the pairs differs by more than 0.15 between two ways is told apart, and the result is given with and without such rounds. All rounds decide.
- **It does not take the place of the 15 pages.** Nobody leaves in it, and a slowed page is one cause among several.

**Recommended.** Without it the trial is 3.1 hours shorter and leans on chance alone.

## The runs

| Room, in this order    | A page sends every | Rounds, all four ways   | Seeds, 1,000 and | A pair counts if both stay | Hours (calculated) |
| ---------------------- | -----------------: | ----------------------- | ---------------- | -------------------------: | -----------------: |
| Slowed page, good, 10  |              1.5 s | 20                      | 65300 to 65319   |                        9 s |                3.1 |
| Poor, 7                |                4 s | 20                      | 65000 to 65019   |                       31 s |                3.1 |
| Mobile-like, 7         |                1 s | 12                      | 65100 to 65111   |                       31 s |                1.9 |
| Good, 15               |              2.5 s | 20                      | 65200 to 65219   |                        9 s |                3.1 |
| Good, 15, T and F only |              2.5 s | 25 more, only if needed | 65220 to 65244   |                        9 s |                2.0 |
| **Together**           |                    |                         |                  |                            |   **11.3 to 13.3** |

- **A run takes 2.4 minutes** with forming the room, so a round of four 9.4 (measured from the times of the files of this branch's 40 runs in turn: 39 steps in 92 minutes). For 10 pages it is assumed to be the same.
- **Void rounds come on top.** At 15 pages a third of the rounds were void in the first trial of bundling, nearly all in the second one at this pace, and none of ten runs on this container. A third would add up to 1 hour (calculated). **If more than half of the first ten rounds are void, the 15 pages stop there:** this machine is then too small for the room. Truth can then fail there but not pass, and lateness is undecided. Mark 2 reads the rounds that ran: p at most 0.05 is harm, else it is undecided. Which way was too busy is told, and the other rooms stand.
- **Two equal machines halve the wait** and not the work. A round never splits over two.
- **Alike in all runs:** 200 bytes, 90 s of sending, 32 s after it, over `rtc-with-ws-fallback`, the API on PGlite, rows counted. But for the slowed room somebody leaves or joins every 6.5 s, half of the leavers close the tab and half crash. The slowed page: 8 times, from second 15, for 30 s.
- **The ways of a round share the seed and run directly after one another. Their order turns** by one from round to round, so each way is first, second, third and last equally often. In the 25 rounds T and F take turns.
- **The code is fixed before the first counted run,** with the commit of `main`. All ways stand on that commit. If `main` moves meanwhile, the trial does not. A repair of the code sets the runs so far aside, and that is said.
- **A pilot of one round a room** that does not count. It shows that the four run, that EB's joins and limit work, and that rows are counted.

**Void,** with all ways of its round: the machine more than 90 % busy in one of the runs, a rate refusal, or traffic beside the relays. **A full channel voids nothing, changed on 2026-12-31 before the pilot:** the harness notes each refused frame of EB but only a failed message of the others, so EB's rounds would have been void sooner. It is told for each way.

- **It is replaced once,** from a block of its own: 65400 on for poor, 65420 on for mobile-like, 65440 on at 15 pages. If the replacement is void too, the round stays empty. The slowed page has no replacements, since truth is its only mark and counts void rounds too.
- **A replacement counts for truth and for marks 3 to 6,** not for collapses. If it collapses, it is named in the verdict and not replaced again.
- **Under 14 rounds left on poor or at 15 pages, or 8 on mobile-like,** mark 3 is undecided there.
- **A failed run** ends with an error, or its room does not form. It is told by way with its cause, and its round is run again for all ways, from 65470 on. That one takes the place of the first in every count. Failed runs are judged as a kind of truth case: more than T has is no pass, clearly more often is a fail.

## What decides

Read in this order. Against T, by round. "Beyond chance" is p at most 0.05, one-sided, by flipping the signs of the differences between rounds. "Not worse" needs the worse end of the range that holds 95 % of 4,000 redraws to lie inside the margin; on the margin is not inside. If the whole range lies beyond the margin the mark is missed, else it is **undecided**.

| No. | Mark                                                                                                                               | Limit                                                                                  |
| --: | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
|   1 | **Truth,** in every room: no pair missed, nothing given twice, no wrong `acknowledged`, nobody told undelivered what everybody had | Not beyond T. Passes, fails or is undecided, as below                                  |
|   2 | **Collapses,** at 15 pages only, void rounds in                                                                                    | The table above for F, its first line for O and EB                                     |
|   3 | **Not later:** share later than 8 s on poor and on mobile-like, 3 s at 15 pages                                                    | 5 points, 1 point, 0.3 point                                                           |
|     | 99th percentile of each run, mean over the rounds, on poor only                                                                    | A quarter above T's                                                                    |
|   4 | **Sooner on a bad network:** share later than 3 s                                                                                  | Beyond chance                                                                          |
|   5 | **The server's price:** copies sent on, and rows inserted for a message by table                                                   | A quarter above T's. Under two copies half a copy more, under five rows two and a half |
|   6 | **The busiest page:** its bytes for a message, and its processor share                                                             | A quarter above T's                                                                    |

- **Why these limits:** later than 15 s hardly happens on poor, so it would test nothing. 0.3 point is today's whole share at 15 pages and was the margin for 16 KiB. The 99th percentile is told without a mark on mobile-like and at 15 pages, since its range there is about ± 28 and ± 43 %, wider than any margin of a quarter (calculated).
- **Lost to a leaver,** the players who stayed and never got a message of somebody who left, is counted for each way and has no mark.
- **A round with a collapsed run** is left out of marks 3 to 6 for all ways and told by mark 2. Marks 3 to 6 read the first 20 rounds, so all ways are measured alike.
- **Told besides:** hand-overs by reason and how many were needless, refusals, resends, the time to `acknowledged`, how busy the machine was.

### Truth: passes, fails or undecided

The marks were agreed: a way never loses a pair that today delivers, and tells no wrong outcome. They are not softened here. Where the rounds cannot settle it, the answer is "undecided".

| Truth         | When                                                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Passes**    | In every room and for each kind of case, the way has no more of them than T in the same rounds, neither in rounds with a case nor in cases                            |
| **Fails**     | It has rounds with a case clearly more often than T (Fisher, one-sided, p at most 0.05, by room and kind), or a traced case shows that the way's own design causes it |
| **Undecided** | Everything between. Each case is traced and named with its cause, as far as it is found. The session that owns the plan judges from those with the maintainer         |

- **Void and collapsed rounds count, and so does the slowed page.** All rounds that ran for both are read, so 45 for F and T if it comes to that. In the slowed room pairs with the slowed page itself are told apart and do not count, since nothing here helps it.
- **So 4 of 20 slowed rounds with a loss against none is no pass.** It is undecided, and failed if the trace leads to the design. 5 against none is a fail.
- **A player who left at almost the same moment** is counted apart, as the large-room page does: "told undelivered though all had it" where somebody on the list had left, and `acknowledged` where the record of a player who left lacks the message. Both are told by way and room and looked at one by one.
- **A way as good as today will often end undecided and not failed.** If 0.5, 1 or 2 % of all runs have a case, that happens in at least 21, 35 or 50 of 100 trials (calculated for three of the four rooms). None of today's 20 stored rounds has one, so the true share may be 0 or as high as 14 %.

### What the rounds can see

**On the bad networks** (calculated from the spread of today's eight and four rounds of 2026-12-31):

| Room            | Later than 3 s today | Found in 8 of 10 trials, if this many points apart | 99th percentile: the range is about |
| --------------- | -------------------: | -------------------------------------------------: | ----------------------------------: |
| Poor, 20        |           33 to 50 % |                                                4.8 |                               ± 7 % |
| Mobile-like, 12 |             3 to 9 % |                                                2.7 |                              ± 28 % |

- F's old gain on poor was 32 points, so 20 rounds are far more than that needs. **They are there for truth:** no miss in 20 rounds leaves at most 14 % of the rounds with one, in 12 rounds 22 %.
- **Two equal ways pass mark 3** in about 8 of 10 trials on poor and nearly always in the other rooms (calculated from few rounds, so roughly).

### The verdict

**First each way alone.** It **fails** if truth fails, or if it clearly misses mark 2 or 3 in any room. It **holds** if truth passes and it holds marks 2 and 3; F's mark 2 counts as held where it is "cleared". Else it is **undecided**. Marks 5 and 6 do not end a way here: they are told as its price, and the plan's own limit of a quarter is named beside them. **Then the questions:**

| Question                             | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F's collapses**                    | **Out** if truth fails or mark 2 shows harm. **Cleared up to a stated rate** if the table for 15 pages says so and truth passes. Else undecided, and F does not ship on that. So one collapse in which F lost pairs and T none is undecided, whatever the table says. "Cleared" speaks of collapses only; F's own result, mark 3 included, stands beside it                                                                                               |
| **The two ends on a bad network**    | **Good enough there** if EB passes truth and holds mark 3 on both bad networks, and **better there** if it holds mark 4 on one of them as well. **Not good enough** if it fails truth or misses mark 3 on either. Else undecided. If it misses a pair, the cause is named, as was done for the 21                                                                                                                                                         |
| **O against EB on the bad networks** | Only if neither failed. Mark 4 between the two, in both directions. The plan lets a clear gain on poor come before simplicity, not before the other network: **if they point opposite ways, neither wins and both are told.** A gain of EB is one of its times and its design together and does not rule O's design out: O with shorter waits would have to run first. Without a gain they are close there, and the bench's figures and simplicity decide |
| **F against the winner of O and EB** | Told, not judged: F could go on top of O, which is a way of its own and is not run                                                                                                                                                                                                                                                                                                                                                                        |

**"Better there" is less than the plan's "beats today".** The plan's mark 2 asks for a better 99th percentile and slowest delivery on the good and the mobile-like network, and for 99.9 % within 3 s on the good one. Both are told for each way; with these rounds the first will mostly stay undecided. So this trial can take a way out or keep it in, and crowns none.

This page decides nothing about rooms above 15, phones, `live`, ordered or stored messages, or a server that goes silent. **A silent server is what F leans on most;** its own room stays in [the trial of the wait](alm-edge-reliable-rtc-resend-wait.md#the-runs) and comes before F could ship.

## What the report ranks, since 2026-12-31

**The maintainer objected on 2026-12-31 to F standing beside the others:** an ever-present server is plainly a fast route, and ways that repair peer to peer solve a harder problem. This came after the slowed-page room was counted and before a figure of any other counted room was read. It changes no code, order, mark or limit of the rounds, only what is set beside what:

1. **F leaves the ranking.** It answers another question: when should the server step in? T, O and EB could all have that setting. F's collapses at 15 pages are judged as planned.
2. **T, O and EB are ranked with each other.** For each room the report gives the pairs whose first copy came over RTC, and of those the shares within 1, 3 and 8 s; the pairs that the server served first; and the hand-overs, how many and when. The records name the route of each first copy, for every way.
3. **Where EB hands over sooner than T and O, it gets the same help as F.** That is named by room. In the pilot it handed over at about 8 s on poor and with the slowed page, like T.

## The second test: T, O, M2 and EB without the server's help

**The maintainer answered "Add the test" on 2026-12-31,** to "Shall I add a test with the server's help switched off?", for measurement only. **It has run,** and [its result](#what-the-two-networks-say-together) is at the end of this part. What follows up to the pilot was written before. It answers what the rounds above cannot: how far each way gets peer to peer. The server still signs pages in and carries presence, the layout and the messages that open a link. It carries no room message.

**How today's way differs over `rtc` alone** (read in the code):

- **It tries as often as now:** a copy, then a resend after 2, 4 and 6 s, and it gives up at 8 s. Then it is told as failed, though it may live for 30 s. Waits for a copy that has not left the page are not charged, so the end can come later.
- **What goes to the server at once today has no other way then:** a first copy with no route, refused by a full channel, or not ready three times.
- **EB as judged would give up sooner,** since it resends once and then relies on the server. Without a server its harness also sends a refused first copy again after 250 ms; T and O have no such step in the code read so far. That is part of the design and is told, not levelled.

**What must be the same for all** (M2 and M as further down):

| Setting                       | For all                      | Why, and what it takes                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Carrier                       | `rtc` alone                  | T and O: the harness has it, as the arm `today`. EB: `--hand-over off`, which the harness has too                                                                                                                                                                                                                                                                                                            |
| Most resends of a message     | 8                            | 8 is the most that `main` lets a message ask for. T and O: an option of the harness, no change of the product. EB: `--resends 8`                                                                                                                                                                                                                                                                             |
| Last moment for a try         | 16 s, the message lives 30 s | T, O and M resend after 2, 4, … 16 s and give up at 18 s. M2: `--narrow-ends-after 16500`. EB: a limit of its own in the harness, `--last-try 16500`, under which the retry of a refused copy falls too. The half second lets the try at 8 + 8 s count for both, as it does for T and O, also when a timer is a little late. Their waits stay their own, 0.5 to 8 s: when to try again is part of the design |
| Room, rounds, seeds, messages | As in the rounds above       | Poor 65000 to 65019 and mobile-like 65100 to 65111                                                                                                                                                                                                                                                                                                                                                           |

Up to 8 s T and O then behave as they ship, but for the load of the tries after that. So **the shares within 1, 3 and 8 s show today's setting,** and those within 18 and 30 s what more patience brings. With as many tries as this a slow link may fill up; frames, bytes and full-channel answers are told for each way.

**What stays unequal,** read in the code and seen on the simulated bench, and told beside the results:

- **The clock of the tries starts at the first copy that leaves the page** for T, O, M and M2, and at the send for EB. Where a first copy has to wait, the others may try later than EB. On the bench's poor network that was about one in nine of the resent messages of T, and the latest came 23 s after the send.
- **A message is given up at different times:** T, O and M at 18 s, M2 at about 16 s, EB when its last wait is over, at most about 24 s. That bears on "told undelivered though all had it".
- **T, O, M and M2 ask a full channel again about every 50 ms,** in the product itself. EB tries a refused copy again after 250 ms.

**Marks, in this order.** The limits, what counts as a clear difference and what as close, are committed before the first counted round:

1. Pairs delivered peer to peer to players who stayed, at 18 s and at the message's end.
2. The shares within 1, 3 and 8 s.
3. Truth: given twice, wrong `acknowledged`, told undelivered though all had it. A missed pair is expected here and fails no way by itself.

Beside them stand the busiest page's bytes and the bytes for each delivered pair, since more tries can buy delivery. All by round, with the range. **When two of T, O and M2 are close, the simpler one wins.**

### When one way is better, fixed before any figure

T, O, M2 and EB are compared two by two, on each network by itself, by the marks above in their order.

| Mark                                           | Clearly better                                              | Close                                           |
| ---------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------- |
| 1. Delivered at 18 s, and at the message's end | 1 point or more, and the whole 95 % range on that side of 0 | The whole range lies within 1 point either way  |
| 2. Within 1, 3 and 8 s                         | 3 points or more, and the whole range on that side of 0     | The whole range lies within 3 points either way |
| 3. Truth: rounds with a case, by kind          | Fisher, one-sided, p at most 0.05                           | No way has more than another                    |

- **Everything between is "not settled",** and that word is used. It is not called close.
- **A mark with several shares** is clear for a way if one of them is and none is clear against it. If two are clear in opposite directions, the mark decides nothing and the next one is read.
- **Taking out is read first.** A way with clearly more wrong `acknowledged` or messages given twice than T is out on both networks, whatever its other marks. Against another way, mark 3 counts only in its turn.
- **The first mark that shows a clear difference decides between two ways on that network.**
- **Only a clear difference points a way.** Clear on one network, and close or not settled on the other: better on that one, and no more is said. Clear in opposite directions: neither wins, and both are told.
- **Where no mark is clear between two of T, O and M2:** if all marks are close, the simpler one wins. If one is not settled, the simpler one is kept for now, and "not settled" is written beside it. Ordered is only what can be measured now: T before O before M2, each being the one before it plus code. **EB has no place in that order.** As an algorithm it may be the simpler one, and its real size and what it would let the product delete come from the complete edge version (#1626). Where EB is not clearly better or worse than another way, the answer is "close; simplicity is settled when #1626 stands", or "not settled" with the same words, and no winner is named.
- **The price is told beside each result:** the busiest page's bytes, and the bytes for a delivered pair. A way that is clearly better and costs the busiest page more than a quarter more is named as bought.
- **The ranges** come from 4,000 redraws of the rounds. Rounds are compared one by one only if the ways share the room: in nine of ten rounds the same players leave and join within 1 s, and of the time that links were in use under either of two ways at least 80 % is common to both, in the median of the rounds. Else each way's rounds are redrawn by themselves. This is worked out before any mark is read. **The finished rounds did not share the room:** two ways of a round had 13 and 12 % of their link time in common, and two of different rounds 11 and 8 %. So the rounds will most likely be redrawn way by way.
- **Void and failed runs, their replacements and the least number of rounds** (14 and 8) hold as above, with the same blocks of seeds. A failed run sets its round aside for all ways and is told by way. A rate refusal voids a round here too, and which way met it is told, since more tries may cause it.
- **The product's own stop after too many refusals** (`circuit-open`) voids nothing in this test and is told by way. Above it voids a round, as load of the harness. Here it is a way's own doing: EB met it on the poor bench, most likely by its retries after 250 ms. To void those rounds would take out the ones in which EB does worst.
- **M in the pilot:** told are the data frames a message and the share within 3 s, for M and for O. The session that owns the plan decides from them.
- **Delivered pairs are counted without those that had no way between them.** The shares with them, and the number of such pairs for each way, stand beside it: a way that loads the links may close some itself.
- **Six pairs of ways are asked on two networks, and no correction is made.** A single clear result near its limit is said to be that.

The 1 point and the 3 points are chosen, not measured: 1 point is about 110 of the 10,900 pairs that 20 poor rounds held, and the ranges of the shares on poor were about 2 to 4 points wide either way.

**Three things to settle before the first counted round:**

- **Do the ways run in the same room in the same round?** On the large-room bench rooms drifted apart by way though the seed was equal. How far leavers, joiners and layout agree is stated first, and rounds are compared one by one only if they do.
- **Pairs without any way between them:** where no link was ever open between the two players while the message lived, over others included, no design can repair. They are counted apart, for all alike.
- **A first copy that never left the page,** mostly since it found no route, is lost for good under T, O and M2, since without the server nothing sends it again. EB tries again after 250 ms and stays as it is. For every way the messages with such a first copy are counted, with their pairs and how many of them arrived. **Marks 1 and 2 are given with and without these messages.** If a way is clearly better only with them, the retry makes the difference and not the design, and it is an adjustment that the others could have too.

**Time** (calculated from 2.4 minutes a run): poor 20 rounds of four ways 3.2 hours, mobile-like 12 rounds 1.9 hours, a pilot of one round each of five ways 25 minutes. **About 5.5 hours,** and void rounds on top. Before it the one small change of the harness, EB's limit, test first.

**M2 joins the counted rounds, M runs in the pilot only.** The session that owns the plan passed on on 2027-01-01 that the maintainer said "Build the trial" to M. **M** is O whose resend goes only to the players who are missing, as EB's does, and is passed on by relays that have finished. **M2** is M with EB's sooner wait as well. Another session built both on this trial's base, as options that are off: branch `claude/alm-narrow-resend-trial`, commit 2bf8e2fad. Nothing of it is laid on this branch before the counted rounds above are done.

- **Why M is not counted:** it misses the traffic mark that its builder set beforehand. On the mobile-like bench it sent 9.7 to 10.2 data frames a message against 5.6 to 6.1 of O, and without the server it brought 79 % within 3 s against 94 %, in one round (the builder's measurements). The session that owns the plan decided this before any figure of this test was seen.
- **M's pilot checks that bench result in browsers.** If M does not do worse there, that is told to the session that owns the plan before M is left out. A run of M of 90 s can make a record too large to write, as it did on the bench.
- **The counted ways are T, O, M2 and EB,** in turn in every round. That makes about 5.1 hours in place of 3.8 (calculated from 2.4 minutes a run), and the pilot of five ways about 25 minutes.
- **What M2 is for:** O against M2 shows what the aimed and sooner resend brings together, M2 against EB what is left of the design itself. The aim alone is seen in M's pilot only.
- **Settings of M2:** `--narrow-resend early --today-receipt 2000x8 --narrow-ends-after 16500`, so its last try is by 16 s as for the others.
- **The complete edge version** (#1626) joins only if it is frozen before the first counted round. Else it gets a round of its own later on the same seeds. So the commits, the options and the seeds of this test are written down and its raw records are kept.

### The pilot of this test, which does not count

One round of each network on 2027-01-01, rounds 65540 and 65550, harness 3a341b1ad ([figures](alm-edge-reliable-rtc-joint-trial/pilot-alone.jsonl)). Ten runs, none failed, none void, no room message at the server. The largest record had 158 MB. **One run a cell ranks nothing.** All measured.

| Network     | Figure                                  |             T |             O |             M |           M2 |             EB |
| ----------- | --------------------------------------- | ------------: | ------------: | ------------: | -----------: | -------------: |
| Poor        | Delivered within 3 s; 18 s; at the end  |  24; 67; 81 % |  45; 85; 92 % |  22; 61; 81 % | 42; 96; 99 % |   56; 97; 99 % |
|             | Data frames a message; bytes a delivery | 14.1; 12.9 KB | 13.3; 10.5 KB | 16.4; 13.8 KB |  9.8; 8.5 KB |    8.8; 6.8 KB |
| Mobile-like | Delivered within 3 s; 18 s; at the end  |  43; 89; 98 % |  90; 98; 98 % |  30; 74; 89 % | 86; 98; 98 % | 94; 100; 100 % |
|             | Data frames a message; bytes a delivery | 10.9; 10.7 KB |   6.2; 5.5 KB | 14.1; 12.9 KB |  6.3; 5.6 KB |    5.7; 4.9 KB |

- **M does worse than O in browsers too,** on both networks: less delivered in time and more data frames a message. So it is left out of the counted rounds, as decided before.
- **EB met the product's stop after too many refusals** 156 times on poor. By the rule above that voids nothing.
- **The counted rounds began** on 2027-01-01 at 08:31 UTC with that code, T, O, M2 and EB in turn.

**This adds no write at the server.** Room messages do not reach it, so its ALM stores should get fewer rows than today (assumed, to be counted).

### The poor network without the server

20 rounds of T, O, M2 and EB, 80 runs, on 2027-01-01 (harness 3a341b1ad, [figures](alm-edge-reliable-rtc-joint-trial/poor-alone.jsonl)). No run failed and none was void. No room message reached the server. Figures are measured; ranges and shares counted another way are calculated. Shares are of all counted pairs of a way, about 10,800. Brackets hold 95 % of 4,000 redraws.

**The ways did not share the room,** worked out before any mark was read: at most 2 of 20 rounds had the same players, and 11 to 15 % of the link time was common. So each way's rounds are redrawn by themselves.

| Delivered               |                  T |                  O |                 M2 |                 EB |
| ----------------------- | -----------------: | -----------------: | -----------------: | -----------------: |
| **Mark 1,** within 18 s | 68.4 % (64.4–72.5) | 71.2 % (67.0–75.0) | 88.9 % (85.8–91.9) | 93.1 % (90.5–95.5) |
| … at the message's end  | 85.2 % (82.3–88.0) | 88.1 % (85.2–90.6) | 96.0 % (94.2–97.6) | 98.1 % (96.7–99.2) |
| **Mark 2,** within 1 s  |              9.3 % |             12.0 % |             14.1 % |             15.2 % |
| … within 3 s            |             21.9 % |             26.2 % |             36.2 % |             40.1 % |
| … within 8 s            |             40.6 % |             45.2 % |             64.5 % |             70.1 % |

| Points by which the first is ahead |      Within 18 s |      At the end |       Within 3 s | Decided by                            |
| ---------------------------------- | ---------------: | --------------: | ---------------: | ------------------------------------- |
| O and T                            |   2.8 (-3.0–8.4) |  2.8 (-1.4–6.7) |    4.3 (0.4–8.1) | Mark 2: **O clearly better**          |
| M2 and T                           | 20.5 (15.4–25.7) | 10.8 (7.5–14.1) | 14.3 (10.3–18.3) | Mark 1: **M2 clearly better**         |
| M2 and O                           | 17.7 (12.7–23.0) |  8.0 (4.8–11.4) |  10.0 (5.4–15.2) | Mark 1: **M2 clearly better**         |
| EB and T                           | 24.8 (19.8–29.5) | 12.8 (9.7–16.0) | 18.2 (13.6–23.2) | Mark 1: **EB clearly better**         |
| EB and O                           | 22.0 (17.3–26.8) | 10.0 (7.1–13.2) |  13.9 (8.5–19.6) | Mark 1: **EB clearly better**         |
| EB and M2                          |    4.3 (0.3–8.2) |  2.0 (-0.1–4.2) |   3.9 (-1.7–9.5) | Mark 1: **EB better, near the limit** |

- **Truth:** nothing was given twice and no `acknowledged` was wrong, in any way. So none is taken out. Told undelivered though all had it and had stayed: T 516, O 516, M2 710, EB 419 cases, in 20, 20, 20 and 18 of 20 rounds, so the ways are not told apart by rounds. Where somebody on the list had left: T 215, O 206, M2 274, EB 271.
- **O and T are decided by one share near its limit,** within 3 s. At 1 s (2.7 points, 0.8 to 4.7), at 8 s (4.6, -0.6 to 9.8), at 18 s and at the end it is not settled. For no other two ways do the shares within 1 and 8 s change the answer.
- **EB and M2 are nearer to the limit than one range shows:** over 12 series of redraws the lower end at 18 s lay between 0.0 and 0.4, never below 0.
- **Pairs without any way between them:** none, in any way.

**Is it EB's retry after 250 ms that sets EB apart from M2?** The fixed rule's test says no, and the test is not a fair one. So design and step are not told apart here.

- **The fixed test:** without the messages whose first copy never left (T 12, O 9, M2 13, EB 95 messages) every result above stays, and EB is then clearly better than M2 at the end too. This favours EB, since many of its worst moments go out with them.
- **Added after the figures:** the retry alone brought 272 pairs, 2.5 % of EB's. With all of them counted as lost, EB is 2.1 points ahead of M2 at 18 s (-2.0 to 6.2) and 0.5 behind at the end (-3.1 to 2.1): not settled. This is far too hard on EB. Without the step it would still send such a message again after its ordinary wait, and 270 of the 272 pairs are from pages that the product had stopped, most likely because of these retries.
- **Against T and O EB stays clearly better in either count** (20 to 23 points at 18 s).

**The price:**

|                                   |       T |                 O |                 M2 |                EB |
| --------------------------------- | ------: | ----------------: | -----------------: | ----------------: |
| Busiest page, bytes a message     | 18.6 KB | 19.0 KB (-9–14 %) | 16.2 KB (-22–-3 %) | 16.7 KB (-20–0 %) |
| Bytes for a delivered pair        | 12.8 KB |           12.0 KB |             8.9 KB |            7.7 KB |
| Busiest page, its processor share |    57 % |              50 % |               29 % |              19 % |
| A full channel answered, times    |   4.7 m |             3.8 m |              1.4 m |             0.6 m |

- **No way bought its result:** M2 and EB deliver more with fewer bytes.
- **EB's and M2's bytes hold the fault of D1370's rule** described above: confirmations passed on over both layouts. Without it they would send less (not measured here).

**The product's stop after too many refusals (`circuit-open`)** met EB alone: 36 pages in 19 of 20 rounds. 5,439 tries to send and 748 confirmations were refused. T, O and M2 never met it.

**What was lost by it: between 68 and 140 of EB's 210 undelivered pairs,** 0.6 to 1.3 % of all its pairs (calculated from the tries in the records).

- **68 pairs, 14 messages:** every try over 16 s was refused and no copy ever left the page.
- **72 pairs:** some copies left and some were refused. Whether the stop or the link lost them cannot be told.
- **16 pairs** of stopped pages had no copy refused, and 54 pairs were of pages that were never stopped. The stop did not lose these.
- **Messages that a stopped page passes on are not stopped.** The product's way of passing on does not ask this check, and stopped pages went on doing it.
- **What stopped the pages was a full channel:** each of the 39 had more than 10 refusals for it, 1,391 in all, and only 8 for no route. The product counts the first kind as failures and not the second. EB's own retries and confirmations made most of these tries: of the first eleven tries refused on each stopped page 301 of 390 were themselves retries, and the product stops a page after more than 10 failures in 10 s. Refused confirmations count there too.
- **Pairs that were only late by it** are not counted.

### The mobile-like network without the server

12 rounds of the four ways, 48 runs, on 2027-01-01 (harness 3a341b1ad, [figures](alm-edge-reliable-rtc-joint-trial/mobile-like-alone.jsonl)). No run failed and none was void. The container was restarted during run 65104 of O. That run left no result and was run again under its own number. No room message reached the server. Figures are measured; ranges and shares counted another way are calculated. Shares are of about 19,600 counted pairs a way.

**The ways did not share the room:** no round had the same players, and 7 to 14 % of the link time was common. So each way's rounds are redrawn by themselves.

| Delivered               |                  T |                  O |                 M2 |                   EB |
| ----------------------- | -----------------: | -----------------: | -----------------: | -------------------: |
| **Mark 1,** within 18 s | 95.2 % (92.0–98.0) | 99.1 % (98.8–99.4) | 99.2 % (98.8–99.5) | **All** 19,601 pairs |
| … at the message's end  | 98.4 % (97.6–99.1) | 99.1 % (98.8–99.4) | 99.2 % (98.8–99.5) |              **All** |
| **Mark 2,** within 1 s  |             52.1 % |             77.2 % |             79.3 % |               79.8 % |
| … within 3 s            |             70.1 % |             91.7 % |             93.6 % |               93.6 % |
| … within 8 s            |             85.1 % |             98.8 % |             98.7 % |               99.0 % |

| Points by which the first is ahead |    Within 18 s |     At the end |       Within 3 s | Decided by                                               |
| ---------------------------------- | -------------: | -------------: | ---------------: | -------------------------------------------------------- |
| O and T                            |  4.0 (1.2–7.2) | 0.7 (-0.0–1.6) |  21.6 (8.3–35.5) | Mark 1: **O clearly better**                             |
| M2 and T                           |  4.0 (1.2–7.3) |  0.8 (0.0–1.7) | 23.5 (10.8–36.9) | Mark 1: **M2 clearly better**                            |
| EB and T                           |  4.8 (2.1–8.0) |  1.6 (0.9–2.4) | 23.5 (10.8–37.1) | Mark 1: **EB clearly better**                            |
| M2 and O                           | 0.1 (-0.4–0.5) | 0.1 (-0.4–0.5) |   1.9 (-2.0–6.3) | **Not settled** (mark 1 is close): O is kept for now     |
| EB and O                           |  0.9 (0.6–1.2) |  0.9 (0.6–1.2) |   2.0 (-2.1–6.6) | **Not settled;** simplicity is settled when #1626 stands |
| EB and M2                          |  0.8 (0.5–1.2) |  0.8 (0.5–1.2) |   0.1 (-2.7–2.7) | **Not settled;** simplicity is settled when #1626 stands |

- **Truth:** nothing was given twice and no `acknowledged` was wrong, in any way. So none is taken out.
- **Mark 3 decides nothing between EB, O and M2:** told undelivered though all had it and had stayed happened under T alone, in 9 rounds (356 cases).
- **Corrected after the recount.** This page first said that truth decides for EB against O here, with 14 cases in 5 rounds under O and none under EB. In each of the 14 a player on the list had left before the sender was told, and the fixed rule counts such a case apart. The harness keeps it in where a player who stayed was unconfirmed too, which D1406 allows as well. **Read that way, EB would be better than O here too** (p 0.019). The fixed rule's own words decide, so it is not settled. Counted apart, by that rule: T 330, O 30, M2 29, EB 60. The first trial's tables are not touched: none of its cases had a leaver.
- **EB lost no pair at all** and is 0.8 to 0.9 points ahead of O and M2. The whole range lies on its side, but the gain is less than the 1 point that the rules ask for.
- **That lead comes from sending a refused first copy again at all,** which T, O and M2 never do. Without the messages whose first copy never left (T 43, O 35, M2 39, EB 72 messages) M2 delivers all its pairs too, and O 99.8 %: mark 1 is then close. The 154 pairs that M2 lost are exactly those of its 39 messages. Of EB's 301 such pairs the retry after 250 ms brought 208 and its ordinary resends the other 93. Whether EB would do as well with its ordinary wait alone is not measured. With the 208 counted as lost, which is too hard as above, EB is 0.2 to 0.3 points behind O and M2 (-1.0 to 0.4).
- **Pairs without any way between them:** none, in any way.
- **T collapsed in 2 of 12 rounds** (more than 1,000 pairs later than 3 s), no other way did. It is no mark here.

**The price:**

|                                   |       T |                   O |                  M2 |                  EB |
| --------------------------------- | ------: | ------------------: | ------------------: | ------------------: |
| Busiest page, bytes a message     | 19.3 KB | 11.2 KB (-50–-32 %) | 12.5 KB (-43–-26 %) | 12.3 KB (-44–-27 %) |
| Bytes for a delivered pair        |  8.2 KB |              5.4 KB |              5.4 KB |              4.9 KB |
| Busiest page, its processor share |    56 % |                25 % |                26 % |                22 % |
| A full channel answered, times    |   1.4 m |              0.15 m |              0.05 m |              0.04 m |

- **No way bought its result.** The fault of D1370's rule is in EB's and M2's bytes here too.
- **`circuit-open`** met EB alone again: one page in each of 3 of 12 rounds, 822 tries and 121 confirmations refused. **Nothing was lost by it,** since EB lost nothing. What was late by it is not worked out.

### What the two networks say together

| The two ways | Poor                                  | Mobile-like         | Together                                                                                                               |
| ------------ | ------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| O and T      | O better, by one share near its limit | O better            | **O is better**                                                                                                        |
| M2 and T     | M2 better                             | M2 better           | **M2 is better**                                                                                                       |
| EB and T     | EB better                             | EB better           | **EB is better**                                                                                                       |
| M2 and O     | M2 better                             | Not settled, O kept | **M2 is better on poor.** On mobile-like the simpler O is kept for now                                                 |
| EB and O     | EB better                             | Not settled         | **EB is better on poor.** On mobile-like simplicity is settled when #1626 stands                                       |
| EB and M2    | EB better, near the limit             | Not settled         | **EB is better on poor, near the limit.** Design and retry are not told apart. Simplicity is settled when #1626 stands |

- **The aimed and sooner resend brings most of the gain on the poor network:** O to M2 is 18 points at 18 s, M2 to EB 4.
- **Sending a refused first copy again is an adjustment that T, O and M2 could have too.** On mobile-like it is all that sets EB apart from M2 in what is delivered. What it would bring to them is not measured.
- **At 250 ms it has a price:** EB alone meets the product's stop after too many refusals, in 22 of 32 rounds, most likely by these retries. On poor that lost 68 to 140 pairs. A longer wait may avoid it, which is not measured.
- **Without the server on a poor network** the best way brought 93 % within 18 s and 40 % within 3 s.
- **Rows at the server,** inserted for a message: poor 14.5, 14.1, 14.3, 14.0 and mobile-like 4.4, 4.5, 4.5, 4.4 (T, O, M2, EB). With the server's help T had 24.9 and 7.1. So this test wrote less there, as assumed.
- **Six pairs of ways were asked on two networks without a correction,** so a single result near its limit, as of O and T or EB and M2 on poor, is weak.

**Counted again and read by two agents that did not write this.** One counted from the raw records without knowing which way is which: every share and byte figure came out the same and the ranges within 0.5 points, and the cases of truth were told apart as above. The other held the page against the rules, the code and the records. It found the cases with a leaver, the too hard count of the retry, one share taken wrongly (1.7 points, now 2.1), and the bounds of what the stop lost. All are corrected above.

**To repeat it,** as for #1626 beside T: the rounds ran from commit 3a341b1ad, and `open-joint-trial-checkouts.ts` makes each way's checkout of it. Poor is 65000 to 65019, mobile-like 65100 to 65111, seeds and options as `run-joint-trial.ts` has them **at that commit.** The step's first pilot ran from 617d629d9. The branch now holds the four ways of the third test alone, and the patches of M and M2 as they were lie in those commits.

## The third test: today's way with the missing step, beside the complete edge version

Written on 2027-01-01, before anything of it was built or run. Read by an agent that did not write it, against code, records and with simulations of its own. Its eleven findings are worked in. The session that owns the plan asked for it. Measurement only: nothing for `main`, no pull request, no hosted run.

**Why.** On poor most of the gain came from the aimed and sooner resend (O to M2). What EB has over M2 cannot be told apart from one step that every way could have: a first copy that the page itself refuses is sent again. So the strongest simple way has to stand beside the complete edge version.

**The ways:**

| Way      | What it is                                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **T**    | Today, as `main` is                                                                                                                           |
| **O+**   | O with the step                                                                                                                               |
| **M2+**  | M2 with the step, and with D1370's path rule as #1626 corrected it: the new layout's path, the old one only where the new one has no open way |
| **Edge** | #1626 at its frozen commit, which the session that owns the plan names                                                                        |

### The step

**What is refused today** (measured in the finished rounds): under T, O and M2 a first copy is refused for one reason only, `no-route`. That happened 58 and 59 times under O and M2 in the 12 mobile-like rounds, about half of them within 0.6 s of the page's joining. Mostly the room's layout is not there yet or leads nowhere. In 12 of M2's 59 a link to a next hop was open. A full channel refuses nothing there; the copy waits in the page's own queue.

**The product already has the wait** (read in the code). A message that is stored is held while the room has no route, looked at again every 50 ms in the page's memory, and sent once an accepted layout leads to somebody. Only a message that is not stored is refused at once. So the smallest step is to hold a message that asks for a receipt as well. Three places tie the hold to storage and have to change.

- **No growing wait is needed,** though one was asked for. Looking again in memory is no try to send. And `no-route` does not count towards `circuit-open`: all 39 pages on which EB met that stop had more than 10 refusals for a full channel, 1,391 in all, and only 8 for no route (measured).
- **The hold ends with the message, after 30 s,** as the product's own does. Asked for was the last try's time. The edge version has no such end for a first copy without a way, so an earlier end would favour it, and would need a timer of its own. Where a way came at all in the finished rounds it came within 5.6 s on mobile-like and 9.3 s on poor.
- **With a server to hand over to nothing changes:** a send that the server can take goes there at once, as today.
- **If the hold does not fit an unstored message,** the next smallest shape is a retry with a doubling wait, 250 ms to 2 s. It is then named here with the reason.
- **Told for O+ and for M2+:** lines added and taken out, of the product and of tests, and what becomes needless.

### How the four ways are built

Built on 2027-01-01. `way-trees.ts` names both commits in one place: the `main` of all ways, e83ba0ea3, and that of #1626, **frozen since 2027-01-02 at 4e5b622a8.** The pilots ran on bf7e875ba, 80301107f and 1980220ad. Opening a checkout and `print-way-lines.ts` stop unless `mainCommit` is the newest commit of the fetched `origin/main` that Edge holds.

| Way  | Its product                                                                                                                                                                                                                                                                                                                                  |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T    | That of `main`                                                                                                                                                                                                                                                                                                                               |
| O+   | And [o.patch](alm-edge-reliable-rtc-joint-trial/o.patch), [step.patch](alm-edge-reliable-rtc-joint-trial/step.patch)                                                                                                                                                                                                                         |
| M2+  | O+ and [m2.patch](alm-edge-reliable-rtc-joint-trial/m2.patch), [path-rule.patch](alm-edge-reliable-rtc-joint-trial/path-rule.patch). Its changes are those of 1bdbd0ba3, with D1370's rule at the place that #1626 gave it; the product under them is that of e83ba0ea3, without what `main` changed up to that commit's base (#1610, #1620) |
| Edge | That of #1626, unchanged, with its own setting `rtc.edgeDelivery` at its default times                                                                                                                                                                                                                                                       |

**Product lines, counted alike** by `print-way-lines.ts`: O+ 619 added and 172 removed, M2+ 1,538 and 278, Edge 3,569 and 208. Of M2+'s, 223 and 14 are D1370's rule. Tests and documents are apart. This is count (a) at these commits; count (b) stands under [what decides](#what-decides-fixed-before-any-figure).

- **Edge's product lines hold 94 added and 64 removed in `packages/shared/transport-faults`,** a tool of the tests that lies in the product: it learned to read Edge's frames.
- **The test lines of O+ (267) and M2+ (1,580) lack O's own tests,** since o.patch is product alone: 920 added and 66 removed on `claude/alm-bundled-confirmations` at ddc4113be (#1612), the rule of D1370 apart. Edge's 5,946 are whole.

**The harness is one for all ways.** It looks into Edge's page as into the others', without a change of the product, and notes what Edge tells nobody: refused copies, copies that a newer one replaced, copies that go again, messages left to today's way, and ends that moved since the page had stood still.

- **Edge's `2750x5` moves its end and nothing else** (read in the code, and on the simulated bench the same 794 copies left at the same times with `2000x8` until after the first message ended, on one poor round). Its message ends 16.5 s after its first copy left.
- **T, O+ and M2+ carry their receipt setting in each copy of a message, Edge does not:** 108 bytes of about 1,990, which the shipped setting would not cost them. So the bytes are told twice, as measured and with these taken off, which is calculated. They change no count of packets: calculated from the mean sizes of the frames, not measured.
- **The ends differ without the server:** T and O+ tell a message failed 18 s after its first copy left, M2+ and Edge after 16.5 s. So T and O+ may still hear a confirmation in the 1.5 s between, which spares them a "told undelivered though all had it". Beside mark 3 stands, for every way, how many messages were told complete only after 16.5 s from the first copy.
- **With a server every way has the shipped receipt,** which ends 8 s after the first copy left.
- **A resend of Edge goes to each missing player by their own wait,** so several may leave at about one time. Its "resends of one message" counts them all, M2+'s one for everybody missing.
- **A first copy of Edge that found no way counts as refused, and as held** until its carrier took a later copy. One that the product's stop refused is refused and not held.
- **A copy of Edge that waited for its channel and was replaced by a newer one is no refusal.** Edge takes it back itself. On the bench every copy that had been called "given up" was one of these, 11 first and 46 later ones on poor round 66921, and so were all 32 in the second pilot. Some had left for one neighbour already. They are told apart, and count as taken, as the other ways keep such a copy waiting.
- **Only a first copy that `circuit-open` refused voids a run with the server,** for every way: the others' resends do not pass the stop or are not noted. Edge's later ones are told beside it.
- **#1626 moved on after bf7e875ba,** to 80301107f, in how it passes over a page's standstill alone. The harness looks into it as before, and a page that runs on ends as said: on one poor bench round 180632981 gave the same figures as bf7e875ba, with failures 16.5 s and hand-overs 8.0 to 8.3 s after the first copy. The two commits after that are read, and run on the slowed page.
- **The frozen commit has the product of 80301107f** (compared file by file), so the standstill rules above are in it and the change of 1980220ad below is not.
- **1980220ad, taken back, changed ordinary messages too** (read from the diff). The wait for a resend follows the measured round trip up to 8 s, before 2 s. Silence alone never makes it longer than 2 s. At a relay, confirmations no longer wait behind the data. The ends stay at 16.5 s alone and 8 s with the server, and the harness looks into it as before. It is the answer of #1626's session to the slowed page, tuned on rounds 66931 to 66934, 66941 to 66944 and 66971 to 66974, on poor 66951 to 66953 and 66981 to 66983, and on mobile-like 66961 to 66963 and 66991 to 66993. None of them is a counted round. Nor are the rounds its session used while choosing afterwards: slowed page 67001 to 67004 and poor 67011 to 67013.
  - **After a standstill** the end moves by as long as the page stood still, and the message gets at least 4 s more.
  - **With a server** that happens once for a message, and moves its end at most to 2 s before the message expires.
  - **Without one** every standstill is credited, with no limit but the message's 30 s. So Edge can try longer than M2+ there. `movedEnds` is told beside marks 1 and 3.
- **NACKs are counted as bytes of neither kind,** for no way, as in the finished tests.
- **The slowed page's room has checkouts of its own,** `<way>-oldest-first`, which are the way and order.patch. The driver proves them as it does the others, and the run's `.origin.json` names them.
- **Nobody sees a mark by chance:** a run writes its figures to `<run>.figures.json`, and `print-void-reasons.ts` tells only what is void.

### Two pilots, which do not count

**The first asks for the step alone,** on this trial's base: O+, M2+, M2 and EB in turn, mobile-like rounds 66900 to 66902, poor 66910 and 66911. 20 runs, about 50 minutes. Both answers are needed:

1. **Does the step bring back what was lost?** **Yes** if all of this holds on mobile-like:
   - No message of a sender who stayed is refused although, while it was held, an accepted layout with an open link to a next hop was there.
   - At least 10 messages were held under O+ and M2+ together. Else rounds 66903 on are added.
   - At most one held message has a player who stayed and did not get it by its end, and that one is traced.
2. **Is the stop gone?** **Yes** if `circuit-open` is 0 in every run of O+ and M2+.

Poor is told only, since about one held message a round is to be expected there. If an answer is no, the step is repaired and the pilot run again on fresh rounds.

**The second asks whether all four ways run as meant,** on #1626's `main`: T, O+, M2+ and edge, without the server mobile-like 66920 and poor 66921, and with it poor 66930 and the slowed page 66931. 16 runs, about 40 minutes. Read are: edge's first copies that found no way, its sends that went today's way, its resends and the time of its last try, `circuit-open`, and that rows are counted. The harness has to be taught to see edge's refused first copies, which edge keeps to itself.

Neither pilot ranks the ways.

### The first pilot: the step works

20 runs on 2027-01-01, rounds as planned, code 617d629d9 ([figures](alm-edge-reliable-rtc-joint-trial/pilot-step.jsonl)). None failed, none was void. All measured.

| Sum of the runs                            |            O+ |                       M2+ |           M2 |           EB |
| ------------------------------------------ | ------------: | ------------------------: | -----------: | -----------: |
| **Mobile-like, 3 rounds:** first copy held | 10 (40 pairs) |             11 (41 pairs) |            — |            — |
| … of those pairs, arrived                  |           All |                       All |            — |            — |
| First copy refused                         |             0 |                         0 | 8 (27 pairs) | 7 (25 pairs) |
| … of those pairs, arrived                  |             — |                         — |         None |          All |
| `circuit-open`, tries refused              |             0 |                         0 |            0 |            0 |
| Delivered at the end, of all pairs         |        99.5 % |                     100 % |       99.4 % |        100 % |
| **Poor, 2 rounds:** first copy held        |             0 | 3 (15 pairs, all arrived) |            — |            — |
| `circuit-open`, tries refused              |             0 |                         0 |            0 |          215 |

1. **Does the step bring back what was lost? Yes.** 21 messages were held on mobile-like, 10 were asked for. Every one left and reached everybody who stayed, and no first copy was refused.
2. **Is the stop gone? Yes.** It never came under O+ and M2+.

- **The rest that O+ lacks on mobile-like** is not of held messages. They all arrived.
- **A held copy left** 0.9 to 2.9 s after the send, one after 7.0 s.
- **The first round was disturbed** for about a minute and a half by tests of the reviewer. It ranks no way, so it was not run again.

**How it is built.** A receipted message that nothing stores waits in the product's own hold, in memory, when no other carrier can take it. Two cases were refused before (traced in the records): the page has just joined and has no layout yet, and the layout's only neighbour has left the room. A closed link to a neighbour who is still there was never refused; that copy waits in the queue. Stored messages are refused in the second case too, and stay so here.

- **One constant came with it, 4 s:** the queue does not renew its claim on a row near the message's end. So a claim of a held row ends after 4 s and starts again. Without that, a way that opens after about 15 s was used 6 to 8 s late (measured in tests).
- **A smaller shape was tried,** without the wait in front. It passed the same tests and cost 10 to 20 times the processor time with 40 held messages (about 2 s in 4 s against 0.1 to 0.17 s).
- **Nothing in the product becomes needless by it.** It adds no state at relays, no timer and no word on the wire.
- **Reviewed by an agent that did not write it.** It found no fault in the step, and one in M2's clock: the round trip was counted from the send also where the copy left later, so the next message could wait 8 s in place of 0.5 s. **M2+ has that mended since the pilot** (1bdbd0ba3, 7 lines more, the failing test first), as the edge version counts it from the copy's leaving too. M2 stays as it was counted.

### The second pilot: all four ways run

16 runs on 2027-01-01, rounds as planned, harness 61dcb5fa7, edge at bf7e875ba, figures by the repaired harness ([figures](alm-edge-reliable-rtc-joint-trial/pilot-edge.jsonl)). One run was broken off by a restart of the machine and run again. None failed, none was void. All measured. **One round a room: it ranks nothing.**

| Without the server      | T     | O+    | M2+  | Edge  |
| ----------------------- | ----- | ----- | ---- | ----- |
| Mobile-like, within 3 s | 40.8  | 46.8  | 93.5 | 85.4  |
| Mobile-like, at the end | 97.5  | 98.6  | 100  | 100   |
| Poor, within 3 s        | 30.0  | 33.1  | 57.1 | 32.3  |
| Poor, at 18 s           | 82.5  | 75.4  | 98.4 | 88.4  |
| Poor, at the end        | 92.9  | 92.6  | 99.2 | 97.4  |
| Poor, bytes a delivery  | 12.8k | 12.2k | 7.8k | 13.7k |

Per cent of the pairs, but for the last row.

| With the server                | T    | O+   | M2+  | Edge |
| ------------------------------ | ---- | ---- | ---- | ---- |
| Poor, later than 3 s, per cent | 44.2 | 41.0 | 35.1 | 45.9 |
| Poor, rows a message           | 23.1 | 23.2 | 19.8 | 24.3 |
| Slowed page, later than 3 s    | 3.6  | 27.7 | 17.0 | 68.8 |
| Slowed page, rows a message    | 6.9  | 12.6 | 7.6  | 17.1 |
| Slowed page, collapsed         | no   | yes  | no   | yes  |

- **What was asked holds.** First copies held for want of a way: O+ 7 messages, M2+ 3, edge 4, and every pair arrived. Edge sent nothing today's way. `circuit-open` did not come. Edge's last try came 16.7 s after the first copy, M2+'s 16.4 s.
- **Truth:** nothing was given twice or wrongly `acknowledged`. Edge told 42 poor messages as undelivered though everybody had them, T 30, O+ 25, M2+ 5.
- **The rows reach the limit on the slowed page.** Edge writes 2.5 times T's rows, O+ 1.8 times. One round could not judge that, so three more were run.

### The slowed page: edge does not recover

Rounds 66932 to 66934 of all four ways on 2027-01-01, and 66933 and 66934 again with edge at 80301107f, the head of #1626 then ([figures](alm-edge-reliable-rtc-joint-trial/pilot-slowed.jsonl), [raw records of five runs and the scripts](alm-edge-reliable-rtc-joint-trial/slowed-trace.tar.xz)). None failed, none was void. All measured.

| Rows a message (c = collapsed) | T      | O+     | M2+   | Edge   | Edge at 80301107f |
| ------------------------------ | ------ | ------ | ----- | ------ | ----------------- |
| 66931                          | 6.9    | 12.6 c | 7.6   | 17.1 c | –                 |
| 66932                          | 16.3 c | 11.9 c | 8.3 c | 14.6 c | –                 |
| 66933                          | 10.6 c | 7.8    | 8.6 c | 16.5 c | 16.8 c            |
| 66934                          | 11.3 c | 4.0    | 8.1   | 16.2 c | 16.7 c            |

Messages sent from 15 s after the page was fast again, without that page's own pairs: median and 95th percentile in ms, and the share that came by the server.

| Recovery | T               | O+            | M2+         | Edge               | Edge at 80301107f  |
| -------- | --------------- | ------------- | ----------- | ------------------ | ------------------ |
| 66931    | 37, 89, 0 %     | 128, 733, 0 % | 29, 84, 0 % | 8,094, 8,422, 70 % | –                  |
| 66932    | 574, 2,728, 0 % | 112, 426, 0 % | 30, 62, 0 % | 6,332, 8,251, 35 % | –                  |
| 66933    | 42, 176, 0 %    | 27, 63, 0 %   | 29, 54, 0 % | 8,112, 8,860, 57 % | 8,094, 8,387, 77 % |
| 66934    | 50, 174, 0 %    | 26, 64, 0 %   | 29, 74, 0 % | 8,070, 8,314, 65 % | 8,070, 8,289, 65 % |

- **Edge collapsed in every round and stayed down to the end of it.** O+ and M2+ got well again in each of theirs, and T in three; in 66932 T was getting better, but still took 2.7 s at the 95th percentile. Nothing was lost, given twice or wrongly `acknowledged` by any way.
- **Its extra rows are those of ordinary hand-overs:** 512 to 529 of about 635 messages went to the server. So the question of the rows is the question of the collapse.
- **Where it waits:** in the relay that was slowed, between the arrival of a copy and its admission, and not in a channel. In round 66933 up to 274 copies waited there at once, 85 to 90 s into the run and 40 s after the page was fast again. With T at most 66 waited, with M2+ 53, and both lines were empty within 20 s of it.
- **What feeds it:** a message sends its first copy and three whole resends at 2, 4 and 6 s, and the relay passes on all four, also after the server delivered the message at 8 s. Whether the cap of 2 s on the wait or the copies nobody needs any more keep the room down is not tested.
- **#1626 is not frozen for that reason.** Its session has half a day to try a repair, by a ruling of the session that owns the plan. **If edge changes, it was tuned on the seeds 66931 to 66934.** Those rounds are in no counted test of any way. M2+ keeps its waits as they are.

### The third pilot: edge at a commit that was withdrawn

32 runs on 2027-01-02, harness 79fe5406e, edge at 1980220ad ([figures](alm-edge-reliable-rtc-joint-trial/pilot-withdrawn-edge.jsonl)). None failed, none was void. All measured. **The edge figures stand for no edge version to come.** While the pilot ran, #1626's session withdrew the commit: after one measured round trip of about 3 s its wait for that player becomes 8 s, and over RTC alone a message whose one copy is lost is then never sent again. Today's way repairs that in 2.2 s.

| Slowed page: recovery | T                      | O+              | M2+          | Edge                   |
| --------------------- | ---------------------- | --------------- | ------------ | ---------------------- |
| 66935                 | 37, 94, 0 %            | 277, 733, 0 %   | 26, 63, 0 %  | 28, 71, 0 %            |
| 66936                 | 1,672, 8,175, 27 %, no | 68, 293, 0 %    | 45, 134, 0 % | 37, 159, 0 %           |
| 66937                 | 520, 4,069, 6 %        | 33, 108, 0 %    | 35, 79, 0 %  | 84, 838, 1 %           |
| 66938                 | 276, 2,370, 3 %        | 223, 1,116, 2 % | 31, 82, 0 %  | 1,917, 8,999, 45 %, no |

Median and 95th percentile in ms and the share later than 3 s, of messages sent from 15 s after the page was fast again. "No" has not recovered by the yardstick.

- **With that commit edge recovered in 3 of 4 rounds,** against 0 of 6 before, on other seeds. It held two changes, the longer wait and confirmations that pass the data at a relay. Which of them helped cannot be told from here.
- **T does not always recover either:** not in 66936. Over the eight pilot rounds T recovered in 7, O+ and M2+ in 8.
- **The other rooms, one round each:** on poor without the server at the end T 81.0, O+ 80.6, M2+ 90.5 and edge 97.9 %, on mobile-like 92.2, 99.9, 100 and 100 %. With the server nobody missed anything. Every held first copy arrived, and `circuit-open` did not come.

### The fixed cases: what each way never delivers

The review of #1626 wrote 35 cases without chance, over RTC alone in simulated pages: one frame is lost, and it is fixed which. Today's way delivers in all of them. Run on 2027-01-02 before any counted round ([results](alm-edge-reliable-rtc-joint-trial/fixed-cases.jsonl)). T and Edge are the run of #1626's session at the product of the frozen commit, O+ and M2+ were run here, as patches over that commit with edge off. All measured.

| A player answered once after this long, then the first copy of a message is lost | T      | O+     | M2+       | Edge  |
| -------------------------------------------------------------------------------- | ------ | ------ | --------- | ----- |
| 2 or 3 s, the message lives 3 to 30 s (8 cases)                                  | 2.2 s  | 2.2 s  | 2.15 s    | 2.1 s |
| 6 s, it lives 5 or 30 s (2)                                                      | 2.2 s  | 2.2 s  | 4.15 s    | 2.1 s |
| **6 s, it lives 3 or 4 s (2)**                                                   | 2.2 s  | 2.2 s  | **never** | 2.1 s |
| A spike of 3 s after fast messages (2)                                           | 2.2 s  | 2.2 s  | 2.15 s    | 2.1 s |
| A spike of 6 s after fast messages (2)                                           | 2.2 s  | 2.2 s  | 4.15 s    | 2.1 s |
| A player never measured, beside slow ones, away for 1 s (1)                      | 2.2 s  | 2.2 s  | 4.15 s    | 2.1 s |
| The sender froze from the send on, for 5 to 11 s (16)                            | got    | got    | got       | got   |
| A page reloads at 7 s: the receipt ends after (2)                                | 8.15 s | 8.15 s | 8 s       | 8 s   |

- **M2+ loses what today's way always delivers, in 2 of 35 cases.** Its wait follows one slow answer, so the second copy comes after about 4 s, when the message is over (read from the times). Its 16.5 s of the trial without the server change nothing in that.
- **The counted rounds will not show it:** their messages live 30 s. It is told in M2+'s verdict as a fault of truth. Nothing was repaired.
- **O+ and Edge are as today in all 35.**
- **M2+ stays in the test as it is,** by a ruling of the session that owns the plan before the first counted round. The loss is told as a fault of mark 1 beside every figure of its verdict, so M2+ cannot be recommended for shipping as it stands.
- **An option, not built:** a wait never longer than half of what is left of the message's life. It would mend the two cases. **It nearly, but not wholly, leaves the counted figures as they are** (read in M2+'s code and calculated). For messages that live 30 s it never binds without the server if the first copy left within 5.5 s of the send, and with it within 14 s. In the pilots no message with the server and none on mobile-like left later, but 4 of 271 on poor without the server did (measured). So figures of the counted rounds would hold for the mended form but for about 1 message in 70 there.

### Random outages in the simulated pages

Cases 2000 to 2099 of #1626's own generator, used by nobody before: one player's link goes away for 1 to 15 s again and again, with up to half of its frames lost, and up to eight messages follow. Run here on 2027-01-02 for all four ways, before any counted round ([results](alm-edge-reliable-rtc-joint-trial/outage-cases.jsonl)). 300 were planned; the number was cut to 100 before any result was read, since each takes half a minute. All measured.

| Player and message pairs that lack the message | T     | O+    | M2+    | Edge   |
| ---------------------------------------------- | ----- | ----- | ------ | ------ |
| Over RTC alone, 216 messages, 864 pairs        | 90    | 86    | 116    | 81     |
| – only under this way, not under T             | –     | 6     | 46     | 14     |
| With a server, before it steps in, 213 and 852 | 85    | 89    | 133    | 82     |
| – only under this way, not under T             | –     | 12    | 63     | 22     |
| Cases with fewer lacking than T, and with more | –     | 10, 8 | 11, 38 | 15, 11 |
| `acknowledged` though somebody lacks it        | 0     | 0     | 0      | 0      |
| Frames on the links                            | 6,023 | 5,400 | 4,904  | 5,203  |

- **M2+ leaves more players without the message than today's way when a link goes away for seconds.** Worse in 38 cases and better in 11. Its waits double with each miss, so fewer tries fall in the time when the link is back (not traced). With a server the server is asked for these.
- **O+ and Edge are close to today here,** better in some cases and worse in others.
- **The receipt here is the shipped one,** which ends after 8 s. The counted test without the server gives every way twice as long.
- These cases choose the outage. How often such ones come in the trial's networks, the counted rounds show.

### The counted test without the server

- **One `main` for all four:** the one that #1626's frozen commit stands on, today e83ba0ea3. O's patch applies to it without a conflict (tried). M2's has to be moved to the place where #1626 has the path rule. If #1626 moves, all move with it.
- **T, O+ and M2+ as in the second test:** `rtc` alone, 8 resends at most, the last try at 16 s, the same rooms, pace and payload.
- **Edge takes its end from the message's own receipt setting,** wait times tries, from the moment its first copy leaves. With `2000x8` it would try until 18 s. So it gets `2750x5`, which ends at 16.5 s as M2+'s does and changes nothing in #1626. Its waits stay its own: the measured round trip, 0.5 to 2 s, doubled after a miss.
- **What stays unequal:** the limit of 8 resends does not bind edge. Nothing confirmed, it sends about 8 or 9 to one player in that time (calculated), M2+ 5, T and O+ 8. Since it goes to each player by their own wait, one message had up to 16 (bench). Edge also adds the time in which its page stood still. Both are told with the resends of a message.
- **Round numbers,** four ways in turn in every round: poor 66000 to 66059, mobile-like 66100 to 66111. The seed is 1,000 more, and none of these was used before. In place of a void or failed round 66500 on and 66520 on.
- **60 poor rounds** show a true lead of 3 points at 18 s in 7 to 8 of 10 trials and one of 4 in 9 of 10. 20 rounds show them in 3 and 5 of 10, 40 in 6 and 8, and 80 in 8 and 10. At the message's end 60 show a lead of 2 points in 9 of 10. All are calculated by drawing from the rounds of M2 and EB, twice and by two agents.
- **12 mobile-like rounds,** since O, M2 and EB were near 100 % there.
- **At least 42 poor and 8 mobile-like rounds** must be without a void or failed run.
- **Time:** poor 9.6 hours, mobile-like 1.9 (calculated).
- **No look at the marks before the last round.** The driver's figures go to a file that nobody reads until then. Only failed and void runs are read on the way. No round is added after the marks are seen.

### What decides, fixed before any figure

**In the end one way is kept: of the ways that no other way clearly beats, the simplest.** Where the two counts of what is simpler disagree, it goes to the maintainer. The marks and limits are those [fixed for the second test](#when-one-way-is-better-fixed-before-any-figure). What they left open is settled here:

- **A way beats another** if it is clearly better on one of the two networks and clearly worse on neither. So a clear gain on poor comes before simplicity where mobile-like is close or not settled.
- **Opposite networks:** neither beats the other. Both are told, and simplicity decides between them.
- **Not settled counts as not beaten.** That also holds where the whole range lies on one side and the lead is smaller than the limit. The largest lead that the range still allows is told for each pair.
- **"Close" will hardly occur.** Two equal ways come out as not settled in about 9 of 10 trials and as falsely clear in about 1 of 9 (calculated). So a clear result near its limit is called that, and a close one would take about 700 poor rounds.
- **If every way is beaten by another, in a circle,** none is kept by these rules and the session that owns the plan is asked.
- **Told undelivered though all had it:** a case is counted apart when anybody on the list had left before the sender was told. The harness counts it so from now on, for all ways.
- **Messages whose first copy was held or refused** are told beside the marks. The question of EB's retry falls away, as every way but T has the step.
- **Six pairs of ways on two networks** are asked without a correction.

**What is simpler** was set by the session that owns the plan on 2027-01-01, before the first run of this test. It replaces its earlier rule and the sentence that EB has no place in the order. Of the ways that no other way beats, the simplest is named by two counts of product lines:

- **(a) As built:** lines added to `main`, with today's modes staying. A first count: O 513, M2 1,211, edge 3,568.
- **(b) With what it could let go really gone:** the same, less the lines of `main` that the way makes needless. Edge could let 2,827 lines go by #1626's page, if the few modes that hold today's relay code are moved or given up. That leaves about 740.
- **Both counts name the same way:** it is kept.
- **They name different ways:** the page says "tie; the simpler depends on the decision about those modes", with both counts, and it goes to the maintainer. Giving those modes up is their decision and is not assumed here.
- **Every way is counted alike,** by one script with one list of paths, tests apart. What each way makes needless is looked for with the same care for O+ and M2+ as for edge. Both counts are written here before the first counted round.
- **Told beside it and deciding nothing:** states at relays (edge none, the others a receipt row), states at the sender, timers (O and M2 4, edge 7), new words on the wire, and the lines one has to read to understand one lost message (M2 4,818, edge 2,320 by #1626's page).

**Both counts, made on 2027-01-01 before the first counted round,** against `main` e83ba0ea3 by an agent that built none of the ways. Count (b) was made by really deleting, for all four ways, until the type checks of `packages/shared`, `shared-web` and `shared-server` passed. The lists by file, the deletions and the scripts are [kept here](alm-edge-reliable-rtc-joint-trial/let-go-lines.tar.xz).

| Product lines, net                                          |      T |     O+ |    M2+ |   Edge |
| ----------------------------------------------------------- | -----: | -----: | -----: | -----: |
| (a) As built (measured)                                     |      0 |   +447 | +1,260 | +3,361 |
| Today's modes stay, needless lines gone (partly calculated) |      0 |   +447 | +1,260 | +3,361 |
| (b) Those modes given up under every way (measured)         | −2,260 | −1,814 | −1,263 | −2,018 |

- **Edge is counted at the frozen commit.** The deletion was made at bf7e875ba, 2 lines larger, and its type checks were not run again at the frozen one (calculated).
- **The two counts turn the order round between Edge and the other two new ways.** As built O+ is the smallest of the three, then M2+, then Edge. With the modes given up Edge is 755 lines below M2+ and 204 below O+. So by the rule above, if the marks leave Edge standing beside M2+ or O+, the answer is a **tie that depends on the decision about those modes.** Between O+ and M2+ both counts name O+. Today's way is the smallest in both.
- **The modes given up are** hop and subtree receipts, an order that the relays keep, a latest value with a receipt over RTC, granted topics and browser-store queues. Subtree receipts have to go over WS too.
- **Edge needs four more small ones to go, which O+ and M2+ do not:** a best-effort send that asks for a receipt, a receipted send with a fan-out limit or without a resend, a payload within 1 KB of the largest, and a receipted send while the page does not know its room yet. If one of them stays on today's way, so does the relay code, and Edge ends at about +1,100 (calculated), the largest of the four.
- **M2+ could go lower by a looser reading,** to about −1,900 (calculated roughly, not tried), if its relays' resend to a child that was not in sync counts as needless. Edge stays below it by about 100 then, which is too little to lean on.
- **The 2,827 of #1626's page is too low.** Done for real, Edge lets 5,379 lines go, net. Of these 3,416 are the relays' receipts and the repairs over them, and go for Edge alone; M2+ lets 263 of them go.
- **Not proved:** that the tests of the modes that stay are as green as before. Of about 12,500 tests 1,574 no longer pass under M2+ and 2,218 under Edge. 1,569 are the same ones. Samples were read and use the modes given up or functions that went. 43 tests failed under M2+ before any deletion and 2 under Edge.

| Told beside it           | T                       | O+               | M2+                       | Edge                                     |
| ------------------------ | ----------------------- | ---------------- | ------------------------- | ---------------------------------------- |
| States kept at a relay   | 4 kinds of receipt rows | The same         | The same                  | None, but confirmations for 25 ms        |
| States added at the ends | –                       | None             | 3 maps and 1 kind of row  | About 12 maps and 1 row for a saved send |
| Timers of a receipt      | 3                       | 4                | 4                         | 7                                        |
| New words on the wire    | –                       | 1 type, 3 fields | The same and 1 field more | 4 types and 1 joined frame               |

### The same four ways with the server

On the same code:

| Room        | Pages, a page sends every | Rounds | Round numbers from | In place of a void one |
| ----------- | ------------------------: | -----: | ------------------ | ---------------------- |
| Poor        |                    7, 4 s |     20 | 66200              | 66540 on               |
| Mobile-like |                    7, 1 s |     12 | 66300              | 66560 on               |
| Slowed page |                 10, 1.5 s |     20 | 66400              | None, as before        |

- **Time:** 8.3 hours (calculated).
- **The slowed page runs first of all rooms,** also before the test without the server. Set on 2027-01-02, before any counted round: a pair lost among the other pages can take a way out there, and a way that is out need not run in the other rooms. Rules, seeds and numbers of rounds stay.
- **The marks are those of [the first trial](#what-decides):** truth first, then later than 8 s and the 99th percentile, later than 3 s, the server's price, the busiest page.
- **What it decides:** it can take a way out, by truth in any room or by mark 3 in the two bad networks, each against T. It does not turn the order round that the test without the server gave. If the way that was kept there is taken out here, the next by the same rule is kept. Mark 4 between the ways is told.
- **Recovery is told for the slowed page, for all four ways:** the median and the 95th percentile of the messages sent from 15 s after that page is fast again, and the share the server delivered. Pairs with the slowed page itself are left out. It was **added after the pilots and before any counted round,** since they showed a room that stays down though nothing is lost, which no mark of this room would tell. It is told and takes no way out. Beside it stands the yardstick of #1626's session: a room has recovered when the median is under 1 s and less than a tenth came later than 3 s.
- **The slowed page's own lost pairs are told for all four ways,** as a figure of their own beside the pairs among the others, with their messages told wrongly. It was **added after the pilots and before any counted round:** #1626's session had a form of edge that lost 864 of 7,569 of those pairs, against 58 of 8,048 under today's way, and it looked good while they were left out (measured there). The harness counted them from the start. In the pilots here no way lost one. **#1626's session measured otherwise on its own machine:** the code it freezes lost 151 of 8,667 pairs of the slowed page and 168 among the others over its rounds. The counted rounds decide. By the rule on truth they take no way out.
- **The slowed page has truth as its only mark,** so it can take a way out and ranks none. It runs on a server that reads the oldest message first. In the first trial the server took messages in by the sender's id, and that touched the losses there. The change is a scratch patch of another session, the same for all four ways, and no proposal for `main` from here. The other two rooms run on the server as it is.
- **The stop on rows might have come in this room at once** ([it did not](#the-counted-rounds-the-slowed-page-third-test)). In the pilots the code that #1626 freezes wrote 16.3 rows a message here and T 12.5. The session that owns the plan put it to the maintainer on 2027-01-02, before any counted round, whether the room may run on with the excess told as a missed mark 5. If the limit is passed after the first round and no answer is there, the room is held, the round counts, the test without the server goes on, and the room is taken up again at the end of a round.

**The patch for the slowed page** is [order.patch](alm-edge-reliable-rtc-joint-trial/order.patch), from `claude/alm-large-room-today` at 2fcb48084. It applies to this branch, to e83ba0ea3 and to #1626 (tried). It changes the server's in-memory store alone; pages keep their own order. Its session measured and warns:

- **It makes the server fair and not free of loss.** Under T nobody was passed by newer messages any more, yet 574 pairs without the slowed page were lost in five loaded rooms, against 691 as it is. So losses in this room are to be expected from every way.
- **Wrong `acknowledged` for pairs with the slowed page** came 12 times in three of five such rooms, and in none of six as it is. It is a known fault of `main`. The order is not its cause: in ten later rooms it also came in three of five with nothing changed (3, 5 and 6 messages). Pairs with the slowed page are told apart and do not count, as before.
- **Two tests in `packages/tests/shared/queuebox-work-page.test.ts`** pin the old order and fail with it.

**No way here adds a write place or a kind of row, and none hands over sooner than today** (read in the code and in #1626's page). How often each hands over is not known. So the rows inserted for a message are counted by table for every way, and looked at after the second pilot and after the first counted round. **If a way writes more than a quarter above T,** or by more than 2.5 rows where T has under 5 (mark 5), the test stops and the maintainer is asked. Their answer "Test both" covered F and EB. Nothing is claimed from it here.

### The counted rounds: the slowed page, third test

20 rounds on 2027-01-02, all four ways in turn, edge at its frozen commit. 80 runs, none failed, none void ([figures, and the cases among the other pages](alm-edge-reliable-rtc-joint-trial/counted-slowed.jsonl)). All measured. No way goes out here, so all four run in the other rooms.

| Of 20 rounds                                               |          T |            O+ |          M2+ |       Edge |
| ---------------------------------------------------------- | ---------: | ------------: | -----------: | ---------: |
| **Truth among the other pages:** rounds with a case, cases |       0; 0 |         1; 16 |         0; 0 |       0; 0 |
| … pairs missed, of about 100,200                           |          0 |             4 |            0 |          0 |
| **Verdict by the rule**                                    |          – | **Undecided** |       Passes |     Passes |
| The slowed page's own pairs: missed, of 21,000 to 22,800   |        131 |            78 |           34 |          0 |
| … its messages told undelivered though all had them        |        135 |            78 |          103 |         23 |
| … its messages wrongly `acknowledged`                      |          4 |             6 |           13 |          0 |
| Rounds collapsed                                           |         11 |             6 |            2 |     **20** |
| **Rounds recovered,** by the yardstick above               |         15 |            18 |       **20** |      **0** |
| Recovery: median, 95th percentile, means of the rounds     | 0.5; 2.2 s |    0.2; 1.4 s | 0.03; 0.07 s | 7.7; 8.5 s |
| … share by the server; later than 3 s                      |   2 %; 7 % |      3 %; 4 % |     0 %; 0 % | 58 %; 72 % |
| Later than 3 s, whole run                                  |       23 % |          17 % |         15 % |       60 % |
| **Rows inserted for a message**                            |       11.8 |           8.0 |          7.5 |   **16.3** |
| Messages handed over in a run, of about 630                |        359 |           213 |          193 |        521 |
| The machine busy                                           |       71 % |          59 % |         56 % |       80 % |

- **Nothing was given twice** by any way, and no wrong `acknowledged` came among the other pages.
- **M2+ passes here. That takes nothing back of [its two lost fixed cases](#the-fixed-cases-what-each-way-never-delivers),** a fault of truth that stands beside every figure of its verdict.
- **Edge loses nothing, not even of the slowed page, and never gets well.** In all 20 rounds it was still down at the end, as in the pilots. T recovered in 15 (Fisher p below 0.00001). This room has truth as its only mark, so that takes edge out of nothing. It is told.
- **Edge wrote 39 % more rows than T** (95 % of redraws: 23 to 59 %). The mean is past the limit of a quarter and the range reaches just under it, so mark 5 would be undecided here, and close to missed. In this room it is told and decides nothing. Where T did not collapse it is 16.4 against 8.9 rows, where T did 16.3 against 14.2. The rows are of ordinary hand-overs: `runtime_state_store` 10.8 against 7.4, `resource_inbox` 5.1 against 4.0, the other tables alike.
- **The room ran on past the limit with the maintainer's consent.** They were asked on 2027-01-02: "May the slow-page test continue even if edge writes more than 25% extra to the database?" Options: "Let the test continue" and "Stop at the limit". Answer: "Let the test continue". It approves no more writes in the product. The question reached them through the session that owns the plan. After the first round the limit was not passed (16.8 rows against 15.7), so no round waited for it.

**O+'s case, traced.** All 16 cases are in round 66400. One message, sent 61.6 s into the run, was never given to four pages; 15 more were told undelivered though all had them.

- **The lost message went the way of [the losses of the first trial](#the-losses-with-the-slowed-page-traced).** All four pages sat behind the slowed page, which got four copies of it and passed none on. The sender handed it over after 8.2 s. The server took it in at 70.3 s, right after it had stood still for 4.7 s, with 21 s left. No page ever confirmed it there, and the server ended it as `timed-out`.
- **Its neighbours came through the server,** the two messages before and after it after 12 to 16 s. So those four connections worked. Why the server held that one is not found, as before.
- **Nothing points to O+'s own design:** it hands over at the same time and by the same rule as T, and T lost pairs in the same way in the first trial. In this round T and M2+ lost pairs too, but only the slowed page's own.
- **By the rule it stays undecided,** and O+ goes on.

**Round 66400 was the hardest for T, O+ and M2+ alike.** The machine was 74 to 83 % busy under them, against 56 to 71 % in the mean, and every pair lost in this room was lost in that round. Nothing heavy ran beside it, but for one commit in the first seconds of T. The cause is not found.

**The runs of 11 rounds started unlike:** the slowed page served shares that differ by more than 0.15 between two ways, 66400 among them. In the nine others no way has a case among the other pages, so all four pass there.

### The raw records

The records of all 128 runs of the second test are in [alone-records.tar.xz](alm-edge-reliable-rtc-joint-trial/alone-records.tar.xz), 27 MB, in a commit of its own on this branch, which is never merged. Unpacked they take 0.8 GB, `<room>/<way>/<run>.json` as the harness reads them.

- **Left out:** the server's logs; 12.2 million notes that a channel was full; 11.1 million tries that ended so, with their starts; and the random part of each try's id. How many of the notes and tries were left out stands in each page's record as `leftOut`.
- **Every figure comes out the same from them** (recalculated for all runs), but for two counts that rest on what was left out: answers of a full channel, and resends. Both are in the figures beside this page.
- **They hold no token, no address and no name,** but for the ids that the trial's rooms made up.

## Writes outside AppInbox

**This writes outside AppInbox.** The rule is "AppInbox is mandatory for every incoming database mutation". No way here adds a write place or a kind of row. But whatever hands over more often than today makes the registered ALM stores (`alm-inbound-admission`, `alm-receipt-record`, `alm-outbound-admission`) write more often on an incoming path, partly for messages that would have arrived anyway.

- **F does,** by design. Rows, paths and counts are in [its own part](alm-edge-reliable-rtc-resend-wait.md#more-writes-at-the-server-for-wh-and-f). No code comes before the answer.
- **EB probably does.** It can hand over after about 1.5 s where the round trip is short, against 8 s today. It sends an ordinary message through the server, from the harness alone, so the rows are those of F's table and a new message's admission. How often on a bad network is not known. The maintainer said "Test edge with bundling" (2026-12-30), for the large-room comparison, and nothing was said to them of more rows. **So EB in browsers is to be asked together with F, before the pilot,** with these rows and this path. This page does not count the earlier answer as a yes.
- **O should not.** It hands over by the same rule as T.
- What AppInbox would cost instead: not measured.

**The question to the maintainer, word for word, 2026-12-31:** "May the test versions of both designs let the server take over sooner than today?" It was put with the statement "This writes outside AppInbox", the rule, the three stores, and that AppInbox's cost is not measured. The options: "Test both" (this trial on a trial branch, for measurement only), "Wait for the verdict", "Through AppInbox" (a design of its own first, cost not measured), "Drop it" (only today's way and today's with bundling can run on bad networks). **The answer: "Test both".**

It covers F and EB on this trial branch, for measurement only. It is no approval of the writes for `main`: no pull request, no merge, no hosted run, and nothing ships without another answer. The rows inserted for a message are counted by table for every way, since the maintainer was told that the frequency for EB is not known.

## Before the first run

1. The maintainer's answers on the writes of F and of EB, and a yes for this trial.
2. The large-room comparison's verdict may take O or EB out. Then that way is not run.
3. O, EB and F on one `main`, each with its tests, and the harness in one piece.
4. EB's joining with the product's limit.
5. The pilot, and the commit of the code.
6. Afterwards somebody who does not know which way is which counts the figures again.

**Read by an agent that did not write it,** against the code, the stored runs and with calculations of its own. The figures held. It found that the marks contradicted the table for F, that two marks could hardly be passed by an equal way, that F could not be cleared after 45 rounds, and that EB's writes had been left to a session. All are corrected above; A second agent, new to the page, then walked through the corrected rules case by case and calculated them again. The figures held. It found cases with no rule: collapses of O and EB, one way's void run hiding another's loss, replacements, rounds 21 to 45, an early stop, and opposite signs for O and EB. These are corrected above. After that the session that owns the plan set the three outcomes of truth, in place of three limits here that were softer than the agreed marks.
