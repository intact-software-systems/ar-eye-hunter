# Which way of reliable delivery holds in rooms of 30, 50, 100 and 200?

The comparison in large rooms of [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed). The maintainer was asked on 2026-12-28 "Shall I prepare and run the large-room comparison, for measurement only?" and answered "Run the comparison".
A fourth way was added the same day ("Add it to the comparison"). **Measurement only.** No product code changes, nothing here is approved to ship, and no pull request belongs to it.

**Checked again on the `main` of 2027-01-01: the verdict on T and O at 100 pages [stands](#result-on-the-main-of-2027-01-01), by the bytes as before.** T's processor still says no, but only just, and its slowest confirmations still take seconds. EB and EQ were not run again.

**The complete edge version, #1626 as frozen, [was run beside T, O and M2+](#result-the-complete-edge-version-beside-t-o-and-m2) on 2027-01-02.** It holds at 100 pages on the good network, as O and M2+ do, and by bytes is the lightest of the four in all 16 rounds. By processor it is not, and its known weakness, a relay's page that is slow for a while, was not part of this round. T does not hold.

**Status: the judging runs of stage 2 and the check of one page in real Chromium are done and recounted, and the [verdict](#verdict) stands (2026-12-31).** Rooms of 200 pages had [one short round](#one-round-at-200-pages-short-form-one-round-judges-nothing), which judges nothing. Stage 2 began on the word of the coordinating session (2026-12-29). Its rounds and marks are [below](#stage-2-what-is-run-and-how-it-is-judged) and were committed before the first of them. Everything between the verdict and that part is stage 1, the building and tuning, and judges nothing.

## Verdict

**Two ways hold in rooms up to 100 pages on the good network: O and EB. Between those two it is undecided. Today's `main` (T) does not hold at 100.** By [the marks](#the-marks) that were committed before the runs. It covers the good network only; bad networks are judged from the trial in browser rooms. Rooms of 200 are not judged; in the one short round there, no way was under the limit.

| Way                                       | Good enough at 100?                                                                                                                                                                                                              |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T**, today                              | **No.** With one sender the busiest page is past 94 kB a second in all five rounds, 139 in the mean. In real Chromium it falls behind at one message a second. At 50 pages it is on both sides of 94, and its processor keeps up |
| **O**, today with bundling and one step   | **Yes.** 56 kB a second, and the processor keeps up                                                                                                                                                                              |
| **E**, the two ends own delivery          | **Not alone.** It is heavier than O with one sender at 30 and 100 pages and went past 94 in one round                                                                                                                            |
| **EB**, E whose relays join confirmations | **Yes, in the form that was run**, which is a harness and not product code. 55 kB a second, and the processor keeps up                                                                                                           |
| **EQ**, ask fast and confirm slowly       | **Open.** The fewest bytes with one sender, but one message in ten, and one in five at 100 pages with one sender, ends "undelivered" because a player left who had it                                                            |

**O against EB, one by one.** They are not added up to a score.

- **Truth.** Neither missed a pair, gave one twice or said a wrong `acknowledged`. On the first reading of mark 1 both hold. On the second, taken strictly, neither is clean at MEDIUM: of 2,682 messages EB told 8, E 7 and O 2 "undelivered" about a leaver who very probably had it, and T none. **For E and EB that is a possible breach of mark 1.** Its cause is their wait of 50 ms before confirming.
- **Bytes, the figure that decides at 50 and 100 pages: close.** One sender, EB / O by round at 100 is 0.93, 1.07, 1.11, 0.89 and 0.91.
- **Bytes where all send: EB**, lighter in all 15 rounds but far from the limit for both. When players leave after 90 seconds O had 89 of 94 at 100 pages and EB 59, in one round that judges nothing.
- **Processor, one message a second:** even at 30 pages, O at 50, open at 100. EB with the product's limit for a full channel, which a shipped form must keep, missed the mark by half a percent on one page at 100. Most of that is a limit of the replay.
- **Simplicity cannot be judged yet.** The plan judges finished forms, and EB has none. EB's relays store nothing and decide nothing, and about 1,900 lines and four kinds of stored row could go. Against that, a new ledger and a new frame come in. O is 534 lines on today's code and keeps every row and receipt of the relays.

**Where a page would first stop, of what was run**, with one sender:

|                                                      | T                                  | O                                              | EB                                                                                                 |
| ---------------------------------------------------- | ---------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Bytes, past 94 kB a second at 1 a second, 10 minutes | 50 pages in one round, 100 in all  | nowhere up to 100, at most 62                  | nowhere up to 100, at most 64                                                                      |
| The same, a stay of 90 seconds                       | 50 pages in one of two rounds, 100 | nowhere, but 89 at 100                         | nowhere, 59 at 100                                                                                 |
| Processor                                            | 100 pages at 1 a second; 30 at 20  | nowhere; one run of three behind at 30 with 20 | nowhere; one run of three behind at 100 with 4. With the limit: 100 at 4, and one page of two at 1 |

**What it would mean, as advice and not as a result.** O is the smaller step: it is written in product code, and it brings `main` under the limit at 100 pages. EB is the candidate for afterwards, if the bad networks speak for it. Its gain on the good network is bytes where many send or leave, and simpler relays. It is not a clear win where a page is nearest its limit.

**What E and EB would probably be without the wait of 50 ms**, as an expectation: in the two rounds tried the wrong ends were gone and the traffic was the same. The judged cells were not run that way. Confirming at once, or sending on `pagehide`, is not built.

**What an honest end would change for EQ.** Nearly all its wrong ends name a player who left while EQ waited its 2 s. An end that says "all who are still here have it, this one left" would make them true. Then EQ would be a candidate again with one sender. With all sending it was heavier than EB in the six rounds it ran, and it still says `acknowledged` only after 2 s. That end is not built.

**What EB still needs in `packages/shared`** is listed [below](#what-eb-costs-over-e-and-what-stays-of-es-gain): the join in the RTC carrier, a checked frame, the hold dropped when a link closes, and the limit of a full channel. The judged EB could send past a full channel, which **may have helped it** in browser rounds. The bench has no browser channel, so there it shows in neither direction.

**What speaks against the verdict:**

- Nothing above 30 pages was compared with a room of browsers. The check in Chromium is one page with recorded neighbours, one round a size.
- O and EB did not run in the same rooms, only in rooms of one kind, [found after the judging](#part-a-and-eb-all-six-cells). The answer at 100 pages does not rest on it.
- One pace decides, at 5 rounds a cell, and with one sender those are few independent draws.
- EB was added after part A had begun, and the choice of the common page in Chromium decides who looks lighter at 100.
- T and O ran with today's times. With shorter ones their late pairs were gone [at 7 and 15 pages](#fairness-on-tuning-rounds-and-before-part-a), so lateness is no point for EB here.
- **It is not "beats today" in the plan's full sense**: that also asks for speed and for the mobile-like and poor networks.

## The ways

All stand on one base, `main` of 2026-12-28 (`a4edea74`), with the hand-over for missing recipients only (#1473) and the room read that answers for one second (#1451).

| Way    | What it is                                                                                                                                                                  | Where                                           |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| **T**  | `main` as it is                                                                                                                                                             | this branch, arm `today-fallback`               |
| **O**  | T, with several confirmations in one frame, handled in one step                                                                                                             | this branch and `ddc4113b` merged, the same arm |
| **E**  | The two ends own delivery. A resend waits as long as the measured round trip says, a refused resend is tried again soon, and the server gets the message for who is missing | this branch, arm `ends-and-server`              |
| **EQ** | "Ask fast, confirm slowly": E, whose receivers ask the sender for a gap at once and hold every other confirmation for 2 s                                                   | this branch, arm `ends-asking`                  |

- **The one-path rule** ([D1370](../../docs/decisions/alm/d962-onwards.md#d1370)) is in all of them. It touches only sends without a receipt, so not T or O: **T with and without it is the same, byte for byte, at 7 pages and in a mesh of 16** (rounds 30000 and 30010). E needs it, since a confirmation in a mesh would cross the whole room.
- **T is `main` in all that it runs.** Apart from that rule, which was built in an earlier step of the plan and is not on `main`, only the test harness was added.
- **O** merges without a conflict. It is not on this branch, since T must stay `main`.

## How E and EQ work

**The sender** keeps for each open message who still owes a confirmation, and for each recipient three numbers: the smoothed round trip, its variation, and the wait.

| Step         | E                                                                                                                                       | EQ, where it differs                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| First copy   | To the whole room over RTC. Refused: to the server at once, as T does                                                                   |                                                                                                                 |
| Wait         | Smoothed round trip and four times its variation, 0.5 s at least; doubled after a miss; never measured on a message sent twice          | 2 s more for a first copy. The confirmation says how long it was held, so the round trip is measured without it |
| Resend       | One, to who is missing and is in the room. Refused: again after 0.25 s                                                                  | Also to whoever asks, once for each recipient                                                                   |
| Hand-over    | After the last wait, 8 s after the send at the latest, once, to the server for who is missing, and for a page loaded anew since (D1440) |                                                                                                                 |
| Confirmation | 50 ms after an arrival, one frame for all senders heard meanwhile, with ranges                                                          | A gap: after 100 to 150 ms. A repeat: 50 ms. All else: 2 s                                                      |
| End          | `acknowledged` when nobody is missing, `expired` after 30 s with the names                                                              |                                                                                                                 |
| Relays       | Forward, and keep nothing                                                                                                               |                                                                                                                 |

- **A gap is no proof of a loss.** A message can name only a part of the room, and a page that just joined lacks what came before. So the receiver only says what it has and that it misses something. The sender compares that with what the recipient owes, and sends nothing for a position that did not name it. A page never asks for what lies before the first message it got.
- **No new kind of frame.** An ask is the usual confirmation with a mark on it.
- **An ask and the timer never both send:** the timer leaves out who was just answered, and an ask that comes after the timer's copy is not answered.
- **A lost last message shows no gap.** The slow confirmation and the timer repair it, about 2.5 s after the send.
- **A probe "I have sent through N" was not built.** It has to name the same audience and travel the same way as a message, so in a room where each page sends now and then it would cost nearly a second first copy for each message. That is calculated and not run. With the slow confirmation at 2 s one pair of all in the good rounds came later than 3 s.

### What came out of tuning

**E's waits:** first and least wait of 1 or 0.5 s, one or two resends. On the good network they give the same results within a few frames. Behind a closed link (round 30400) all three gave no pair later than 3 s, and on the mobile-like network 0.5 s had 65 against 90. Chosen: 0.5 s and one resend, because the server then takes over after about 1.5 s where the round trip is short, and not after 3 s, the limit itself.
**EQ's slow confirmation**, the median over rounds 30100, 30101 (7 pages), 30150 (15) and 30610 (50 pages, one sender, one message a second):

| Slow confirmation                                               |     E (50 ms) |          1 s |            2 s |               5 s |
| --------------------------------------------------------------- | ------------: | -----------: | -------------: | ----------------: |
| Confirmation frames a message, 7 / 15 / 50 pages                | 10 / 36 / 165 | 5 / 19 / 108 |    3 / 14 / 69 |        1 / 7 / 31 |
| Pairs later than 3 s, 7 / 15 / 50                               |     0 / 0 / 0 |    0 / 0 / 0 | 0 / 0.02 % / 0 | 1.0 / 0.6 / 0.2 % |
| Told undelivered though all had it, since one left, 7 / 15 / 50 |     0 / 0 / 0 |  11 / 15 / 4 |    28 / 31 / 4 |      58 / 73 / 16 |

**Chosen: 2 s.** 5 s breaks the 3 s limit, since a repair by the timer then comes too late. 1 s tells only about half as many wrong ends at 7 and 15 pages and saves a third less with one sender; which matters more is for the marks. Round 30610 took part in this choice, so its figures flatter EQ.

## The figures of the tuning rounds

**They judge nothing: one round each, and above 30 pages never compared with a browser.** 58 runs, and seven more that came later, [each in the raw figures](alm-edge-reliable-rtc-large-room-comparison-runs/stage-1.csv); the runs before a mend of the code were set aside.

**Truth.** Among 225,331 pairs none was missed, none was given twice, and no message was told `acknowledged` that a player lacked who stayed 9 s after the send. That count cannot see players who left, so they were looked at apart: 43 messages read `acknowledged` though the record of a player who left lacks them.
15 of them are T's, 12 O's, 16 E's and EQ's. In 41 the player left within 66 ms of the send, and in 2, of T and O on the poor network, just as the server's copy came, 8.7 s after it. A closed page still runs and confirms for 68 ms after its record is taken, so these agree with a message that came in that time.
The records cannot prove it.

| Every page sends, good network   |          Pages |     T |     O |     E |    EQ |
| -------------------------------- | -------------: | ----: | ----: | ----: | ----: |
| Confirmation frames a message    | 7 (two rounds) |  13.6 |   7.8 |   9.8 |   2.9 |
|                                  |             15 |  48.1 |  20.5 |  36.0 |  14.0 |
|                                  |             30 |   274 |   119 |    79 |    74 |
|                                  |            100 | 1,752 |   496 |   375 |   519 |
| RTC kB a message                 |              7 |  28.1 |  22.2 |  26.3 |  17.8 |
|                                  |             15 |  93.5 |  64.5 |  90.9 |  86.2 |
|                                  |             30 |   554 |   394 |   323 |   363 |
|                                  |            100 | 3,764 | 2,471 | 2,104 | 2,786 |
| Busiest page, kB for one message |             15 |  20.9 |  15.3 |  24.9 |  25.1 |
|                                  |             30 |  31.5 |  20.5 |  18.3 |  22.3 |
|                                  |            100 |  69.5 |  37.7 |  34.0 |  44.6 |

| **One page sends every second, good network** | Pages |         T |     O |     E |    EQ |
| --------------------------------------------- | ----: | --------: | ----: | ----: | ----: |
| Confirmation frames a message                 |    50 |       680 |   226 |   165 |    69 |
|                                               |   100 |     1,664 |   484 |   368 |   149 |
| RTC kB a message                              |    50 |     1,358 |   896 |   705 |   545 |
|                                               |   100 |     3,691 | 2,495 | 2,053 | 1,717 |
| Busiest page, kB a second; the limit is 94    |    50 |      82.4 |  35.6 |  52.0 |  30.3 |
|                                               |   100 | **136.6** |  57.9 |  68.6 |  41.4 |

| What the sender hears, and lateness                               | T                           | O                           | E            | EQ                     |
| ----------------------------------------------------------------- | --------------------------- | --------------------------- | ------------ | ---------------------- |
| Median ms to `acknowledged`, 7 to 100 pages                       | 21 to 97                    | 51 to 197                   | 69 to 96     | 1,836 to 2,038         |
| Told undelivered though all had it, since one left: 7 / 15 / 100  | 0                           | 0                           | 0            | 5 % / 6 % / 18 to 29 % |
| Pairs later than 3 s, 7 / 15 / 30 / 50 / 100 pages                | 0.7 / 0.4 / 0 / 0.1 / 0.1 % | 0.6 / 0.4 / 0 / 0.1 / 0.1 % | 0            | 0 but for one pair     |
| The same with a link closed for 60 s, 30 pages                    | 0.4 %                       | 0.3 %                       | 0            | 0                      |
| The same at 7 pages, mobile-like and poor; no verdict on lateness | 5.7 and 45 %                | 3.2 and 48 %                | 2.7 and 39 % | 2.7 and 37 %           |

What these single rounds suggest, for stage 2 to test:

- **T is past the limit with one sender at 100 pages**, 137 kB a second, as it was measured before. The other three stay under it.
- **O is the lightest way at 15 pages, and E is no lighter than T there.** From 30 pages on E sends less in all than O. But with one sender **E's busiest page carries more than O's**, since its confirmations travel each in a frame of its own.
- **EQ is the lightest with one sender, and heavier than E at 30 and 100 pages with all sending.** A likely reason: its held confirmation answers several senders at once, and such a frame has to go to each of them. That was not traced.
- **EQ tells many messages undelivered** that everyone had, because a page left before it confirmed. At a mean stay of 10 minutes it is 16 of 90 and 29 of 101 messages at 100 pages, against none with the others. By mark 1, "tells no wrong outcome where today manages that", **EQ as it is would not pass at 100 pages**.
  With 1 s in place of 2 s it is about half of that at 7 and 15 pages. What would help is an end that names who left as gone and not as missing, for all ways alike. It is not built.
- **E's earlier arrival is partly a choice of times and not of design.** It resends after 0.5 s and hands over after about 1.5 s, T resends after 2 s and hands over after 8. T was asked for as it is.
- 0.1 % at 100 pages is 1 to 9 pairs, too few to rank anything.
- **E can say `expired` where T says `acknowledged`.** In round 30100 that were 10 messages against 4. Each named a player who had left up to 110 ms before the send and never got it. T takes the list a little later, or lets the server take who is there.

**Joins and leaves.** One join or leave every 6.5 s at 7 and 15 pages and with the closed link; else a mean stay of 10 minutes: 4 and 4 in the 90 s at 30 pages, 7 and 7 at 50, 14 and 15 at 100.

### Joining confirmations at the relays: the way EB

The maintainer was asked "Shall I also test the edge design with bundled confirmations?" and answered "Test edge with bundling" (2026-12-30).

**EB is E whose relays hold the confirmations for one neighbour until the next mark of 25 ms, as O does, and send them in one frame.** A relay's own confirmation waits with them when it passed on a message of the sender it answers, since those behind it answer next. A leaf's own goes at once. Of what it held nothing is kept once the frame is sent; it only remembers whose messages it passed on since it last confirmed to them. The frame has the first confirmation whole and of each other only what differs, and the receiving page puts each back letter for letter, since each is signed.

- **It is built in the trial's harness, at the data channel** (arm `ends-joining`). No line of `packages/shared` changes, so T, O, E and EQ are not touched. A shipped form would need the join in the RTC carrier, a frame of its own with its limits and checks, and one timer for each link that holds something. **So the relays get a small job back**: up to 25 ms of held frames and a timer, but no receipt state.
- **O's frame could not be used:** it names one message and its receipts between two neighbours. E's confirmation is a signed room message that may answer several senders. Taken over from O are the marks, what waits, and the limits of a frame.
- **An earlier calculation here was wrong.** It took 0.33 kB for each further confirmation, as in O, and promised 35 kB in place of 69 for the busiest page at 100 pages with one sender. On real frames it is about 1.0 kB, somewhat less with one sender. The number of frames falls as calculated, the bytes much less.

**Tuning, one round a cell, the same rounds as the other ways.** It judges nothing. Nothing was missed, given twice or wrongly `acknowledged` in the seven runs of EB. [The raw figures](alm-edge-reliable-rtc-large-room-comparison-runs/stage-1.csv) have a row for each, with the resends and how many of them went only to players who had the message.

| Pages, who sends, round | Busiest page kB: T / O / E / EB | Confirmation frames: T / O / E / EB | ms to `acknowledged`: T / O / E / EB |
| ----------------------- | ------------------------------- | ----------------------------------- | ------------------------------------ |
| 50, one, 30610          | 82 / 36 / 52 / 37               | 680 / 226 / 165 / 92                | 56 / 136 / 88 / 147                  |
| 100, one, 30620         | 137 / 58 / 69 / 49              | 1,664 / 484 / 368 / 195             | 73 / 180 / 90 / 151                  |
| 100, all, 30310         | 70 / 38 / 34 / 30               | 1,752 / 496 / 376 / 199             | 97 / 197 / 96 / 171                  |

- **The holds move the resend timer, as they should.** The wait follows the measured round trip, which now includes them, and is never below 0.5 s.
- **They cost a few needless resends:** 13 of EB's 157 went to a player who already had the message, against 4 of E's 145 on the same six rounds. Most are at 7 pages, 7 for 1,152 messages.
- **A link that closes while a relay holds loses what is held.** The sender then resends, or hands over if no confirmation ever gets through. Both have a test (`edge-reliable-room-channel.test.ts`, "is asked for again by a resend when its confirmation is lost once" and "is given once when it comes both ways").

**EB's marks, committed before its first judging run.** The variant is fixed at the code of this commit.

- It runs on part A's rounds: 30, 50 and 100 pages, one and all sending, five rounds each. The others are not run again: EB lives in the trial's harness only, and one seed gives one run.
- The same six marks and the same table of which figure decides at which size, against T **and against O**. Truth against O means: no wrong end that O does not have in the same rounds, with both readings.
- **O against EB decides most.** By mark 5 one of them is lighter in a cell only when its busiest page is lighter in all five rounds. Where they are close everywhere the simpler is preferred.
- EB / E is stated beside it, as what joining alone brings.
- Judged is what was measured. The smaller signed form below is given as a calculation and wins nothing.
- In parts B and C EB runs in place of E, on the same rounds.

**What fills one confirmation of E**, the mean of 18 frames for one sender, 1,537 bytes:

| Bytes | What                                       | Needed for trust?           |
| ----: | ------------------------------------------ | --------------------------- |
|   301 | Message ids, trace and times               | One time                    |
|   231 | Room, versions and recipients              | No, but it routes the frame |
|   206 | Delivery policy                            | No                          |
|   147 | The answer: sender, its stream, the ranges | **Yes**                     |
|   135 | Pages passed                               | No                          |
|   121 | Next hop and layout                        | No, it routes the frame     |
|   116 | Route                                      | No                          |
|   178 | Signature 101, key and algorithm 77        | **Yes**                     |
|   ~95 | Type names                                 | One of them                 |

**An adjustment for the plan, by calculation only:** a confirmation as a small signed statement of its own kind, as today's receipt is (`al-receipt-proof.ts`). It signs who confirms, to whom, which stream, the ranges and the time. The sender then knows as much as now: that this player says it has these positions.
In a joined frame each further one would take about **0.29 kB for one sender and 0.38 for several**, against 1.0 now. What the frame says of room, route and policy it needs once, and a relay can route by the sender it answers. It needs a new kind of control message, a rule how a relay passes it on without a row, and it was not built.

## What each way costs

|                       | T                                                               | O over T                                                                          | E                                                                                                                                                                            | EQ over E                           |
| --------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Lines                 |                                                                 | 534 added and 159 taken away in `packages/shared`, bundling and one step together | about 790 in the trial, comments included, some 100 of them for the relay cache that E does not use; and the one-path rule, 241 added and 28 taken away in `packages/shared` | 265 added, 50 taken away            |
| State at the sender   | one receipt row a message                                       | the same                                                                          | one entry in memory a message, three numbers a recipient                                                                                                                     | when each asker was answered        |
| State at a relay      | up to six rows a message, and a receipt of its own with a timer | the same, one row for a frame                                                     | none                                                                                                                                                                         | none                                |
| State at a receiver   | its record of the message                                       | the same                                                                          | the ranges of each sender, for 60 s after the last message                                                                                                                   | two positions and one time a sender |
| Timers                | one for each receipt, at the sender and each relay              | the same                                                                          | one task on the page's shared engine                                                                                                                                         | the same                            |
| Kinds of confirmation | `accepted`, `delivered`, `subtree-complete`                     | and the bundle                                                                    | one                                                                                                                                                                          | the same one                        |

**What a shipped E would let us delete**, checked against `main` of today: the list of the [relay code check](alm-edge-reliable-rtc-relay-code-check.md) still holds. Of its twelve files nine are unchanged since and three differ by 1 to 56 lines. That is about 1,900 lines, four kinds of stored row and about 1,900 lines of tests, **only if `group-leader` and `subtree` leave the relay's receipt code too**.
O's lines would go with them. Not in the trial, and needed to ship: `group-leader`, `no-leader`, "not subscribed", a limit of the ledger in bytes, saved sends after a reload, and a hand-over that carries the same frozen list as T's.

**Could T take EQ's idea?** Not as it is. A confirmation names one message (`ackedMsgId` in `al-control-value-codec.ts`) and no range, so holding it joins nothing, and a receiver cannot see a gap, since messages carry no number. A channel with `order: 'edge'` has numbers, but only waits for a gap and gives it up; it never asks.
A relay also says `subtree-complete` only when all below it have answered, so its own wait would add to theirs at each step. It would take numbers and ranges first, which is most of E.

## Does the bench hold on this `main`?

**Better than before.** The [earlier repeat](alm-edge-reliable-rtc-large-room-today.md) stopped because the bench passed 607 connection signals a second where its mark allowed 602. Each signal then read the room from the database. Now one read answers for a second, and at 100 pages 1,005 of 1,040 signals needed none. The longest wait was 0.3 s and none expired.
So the speed of the bench's database hardly matters for signals any more. The change to it that missed its mark (`13350745`) is in this branch, and all four ways use it alike.

**What it still cannot say:** what an overloaded page does, how long messages take on a bad network, and anything compared with a browser above 30 pages. The server's work beside its database takes no time in it.

## Two readers of the code

- **The first found that E said `acknowledged` for a player who had left without the message.** The server's receipt for a listed send waits for nobody outside the room, and the trial took it for everybody it had sent to. Now only the recipients that the receipt names count. The runs before that are set aside.
- **It also found** retries to the server without end; E now hands over once, as T does. And the tests' own server was kinder than the real one.
- **The second read EQ** and found no loss and no wrong end. Mended: a lost ask was not repeated, a refused answer was not tried again, a gap that a copy from the server showed was asked for late, and resends were noted for the wrong recipients.
- **Left as limits:** the first message of a sender's stream cannot be asked for, since a page cannot tell it from the time before it joined; a new gap that opens while an older one waits is asked for a little early.
- **Each rule has a test that fails without it:** 88 tests. One choice is only held in the ledger's own test: that a page does not confirm the server's copy over RTC as well.

## Stage 2: what is run and how it is judged

Written and committed before the first judging run. Nothing of the ways, their times or the bench is changed after that; if a fault makes it necessary, the runs so far are set aside and said to be.

**What stage 2 decides: traffic, the busiest page and truth.** It states how late messages are and names no winner on it: the bench shows too few late messages, and 5 rounds hold too few joins and leaves. That needs browsers.

### The runs

The good network, 200 bytes a message, 90 s of sending and 32 s after it. In every cell the whole room sends about one message a second: one page each second, or each of N pages every N seconds. All ways run on the same rounds. The code is that of the commit which adds the option for the fairness runs below, and O is that commit with `ddc4113b` merged.

| Pace   | Mean stay  | One join or one leave every, at 30 / 50 / 100 / 200 pages |
| ------ | ---------- | --------------------------------------------------------- |
| LOW    | 30 minutes | 30 / 18 s                                                 |
| MEDIUM | 10 minutes | 10 / 6 / 3 / 1.5 s                                        |
| HIGH   | 90 seconds | 1.5 / 0.9 / 0.45 s                                        |

| Part | Pace   | Pages | Who sends | Ways        | Rounds                                |
| ---- | ------ | ----: | --------- | ----------- | ------------------------------------- |
| A    | MEDIUM |    30 | one       | T, O, E, EQ | 40000 to 40004                        |
| A    | MEDIUM |    30 | all       | T, O, E     | 40010 to 40014; EQ in the first two   |
| A    | MEDIUM |    50 | one       | T, O, E, EQ | 40100 to 40104                        |
| A    | MEDIUM |    50 | all       | T, O, E     | 40110 to 40114; EQ in the first two   |
| A    | MEDIUM |   100 | one       | T, O, E, EQ | 40200 to 40204                        |
| A    | MEDIUM |   100 | all       | T, O, E     | 40210 to 40214; EQ in the first two   |
| B    | LOW    |    30 | one, all  | all; EQ one | 41000, 41001; 41010, 41011            |
| B    | LOW    |    50 | one, all  | all; EQ one | 41100, 41101; 41110, 41111            |
| B    | HIGH   |    30 | one, all  | all; EQ one | 42000, 42001; 42010, 42011            |
| B    | HIGH   |    50 | one, all  | all; EQ one | 42100, 42101; 42110, 42111            |
| B    | HIGH   |   100 | one       | all         | 42200; stopped after 90 minutes a run |
| C    | MEDIUM |   200 | one       | all, T last | 43000; each alone                     |

Dropped first if it takes too long: C for EQ, then LOW at 30.

**The order was changed after 75 runs had been started (2026-12-30), and nothing else.** First 100 pages with one sender for all five ways, round by round, then 100 pages with all sending, then what is left at 50 and 30, then B and C. The limit and O against EB are judged at 100 pages. One round gives one run, whenever it is run, so the order changes no result.

**A round is void** when a run of it ends with an error or its room does not form. It is then void for every way and replaced once by the next number after the cell's last one (40005 and so on). A run that the machine ended for memory, or that was stopped from outside, says nothing about the way: it is run again on the same round, since one seed gives one run.
A page that fails to join voids nothing and is counted. In part C a way that does not fit in the memory is reported as that. A run of part C is stopped after 5 hours and reported as not run; that was set on 2026-12-31, while the first of them had run for an hour and a half without a result. That first run, of O, was ended by the machine for memory a few minutes later: it held 8.8 GB after 91 minutes and was still growing, and a recording and a test beside it took the rest. So it says nothing about O. The runs at 200 pages now come last, after the check in Chromium, each alone; they decide nothing, and the check does.

### What is counted

- **A pair** is a message and a player on its list, when both the sender and that player stay 9 s after the send. Missed: the player never got it. Twice: the application was given it twice.
- **Wrongly `acknowledged`:** a pair was missed and the sender was told so.
- **Told undelivered though all had it**, in two parts: every player on the list stayed until the end was told; or **someone on it had left**. The second is stated apart, by way and size, since the maintainer ruled that a recipient who left is counted apart ([D1406](../../docs/decisions/alm/d962-onwards.md#d1406)).
- `acknowledged` though a player who left has no record of it is looked at one by one, with the 68 ms in which a closed page still runs.
- **The busiest page** is the one with the most data and confirmation bytes for each message sent while it was in the room, of those that were there for at least half of the messages. That is its upload in kB a second at one message a second. Headers below the data channel are not in it, about 5 to 10 %.
- **RTC bytes** and **confirmation frames** a message over all pages, **server copies** a message, the median time to `acknowledged`, pairs later than 0.5, 3 and 5 s. For each run also its joins, leaves and failed joins.
- A figure for a cell is the mean over its rounds with the lowest and highest round.

### The marks

The six of [the plan](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed), as this bench can judge them:

1. **Truth.** Against T in the same rounds: no pair missed or given twice, no wrong end that T does not have. Given in **two readings**: (a) without the messages told undelivered because someone left, as D1406 counts them apart; (b) with them, where a way holds if it tells no more of them than T in the cell. Every missed pair, repeat and wrong `acknowledged` is traced.
2. **Lateness:** stated, not judged.
3. **Load.** The busiest page's bytes and all RTC bytes are in no round more than a quarter above T's, and the server's copies no more than a quarter above T's or half a copy more.
4. **Better somewhere, worse nowhere.** Better at a size and load: the busiest page's bytes below T's in all five rounds, and by more than a tenth in the mean. Worse: the same the other way round.
5. **Between two ways that both hold 1 and 3**, one is lighter in a cell when its busiest page is lighter in all five rounds; chance gives that once in 32. Otherwise they are close there, and where they are close everywhere the simpler one is preferred, by the plan's way of judging simplicity.
6. "Undecided" and "none is good enough" are answers.

**Which figure decides at which size:**

| Pages | Decides                                                                                                                                                                                   |
| ----: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|   100 | The busiest page with one sender, against the limit of 94 kB a second: past it when it is over in all five rounds, under it when it is under in all five, else on both sides. Then mark 5 |
|    50 | The same                                                                                                                                                                                  |
|    30 | The busiest page against T's, with both loads. The limit is far away                                                                                                                      |
|   200 | Nothing. One round says whether the trend goes on                                                                                                                                         |

- Part B judges nothing by itself, with two rounds: it says whether the order of the ways at MEDIUM also shows at LOW and HIGH. The paces are never pooled.
- EQ has two rounds with all sending, so no mark 5 there.
- EQ stays at 2 s. The verdict says what an end that names who left as gone would change; it is not built.
- **The simulator limits all of it:** no figure above 30 pages was compared with a browser, and an overloaded page does not show.
- **EB came after part A had begun**, and its marks are [with its description](#joining-confirmations-at-the-relays-the-way-eb). It takes E's place in parts B and C.

### Fairness, on tuning rounds and before part A

How much of E's earlier arrival could today's design take over by its times alone? O with a resend at 0.5 and 1 s and the hand-over at 1.5 s, against O as it is and E, on the tuning rounds 30100, 30101 (7 pages) and 30150 (15). These times are a setting: a send may carry its own wait and number of resends (`qos.ack` and `qos.retry`). It judges nothing.

**Result: on the good network E's earlier arrival comes from its times and not from its design.** With a resend at 0.5 and 1 s and the hand-over at 1.5 s, today's design has no pair later than 3 s either, at the same traffic. It is a setting of each send and takes no code.

| Rounds 30100, 30101 (7 pages), 30150 (15) | T as shipped     | T, E's times     | O as built       | O, E's times     | E                |
| ----------------------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ---------------- |
| Pairs later than 3 s, %                   | 0.40, 0.94, 0.42 | 0, 0, 0          | 0.36, 0.82, 0.44 | 0, 0, 0          | 0, 0, 0          |
| Pairs later than 0.5 s, %                 | 1.87, 2.55, 0.61 | 1.67, 2.63, 0.59 | 1.51, 2.04, 0.59 | 1.63, 1.69, 0.67 | 1.35, 1.80, 0.58 |
| RTC kB a message                          | 25.7, 30.4, 93.5 | 26.0, 30.7, 93.7 | 21.8, 22.5, 64.5 | 20.5, 22.0, 65.8 | 25.2, 27.4, 90.9 |
| Server copies a message                   | 0.11, 0.12, 0.26 | 0.16, 0.12, 0.27 | 0.13, 0.11, 0.26 | 0.16, 0.12, 0.25 | 0.09, 0.06, 0.17 |

- **So lateness is no reason to prefer E's design on a good network.** What stays its own is the traffic in rooms of 30 and more, the relays without state, and a wait that follows the round trip.
- **The last matters on a bad network, where this says nothing.** A fixed 2 s in place of 4 s, and 8 s in place of 15, did harm there in the [earlier check](alm-edge-reliable-rtc-cache-network-check.md), so 0.5 s for everybody is not proposed. The adjustment to look at is today's design with a wait that follows the round trip, which needs code.
- The wait of a send also reaches its relays and the server's leg, so it is not only the sender that repeats sooner. One round for each cell; nothing missed, given twice or wrongly told.
- Part A runs T and O as they are, as set above.

### Why E needs twice the confirmation frames in some rounds

Found while part A ran, and traced afterwards on one of its rounds. **The code was not changed**, so the judged figures hold it.

At 100 pages with one sender E sends from 342 to 929 confirmation frames a message, and in round 40202 its busiest page needs 113 kB a second, past the limit of 94. Round 40110 (50 pages, all sending) shows the same: 295 frames, where the other rounds have 144 to 156. It was run again with a note at each confirmation frame, and gave the same 295.

- **120 of its 4,033 confirmations, 3 %, make 44 % of the frames**: about 93 each, up to 157, where the others take 3.6.
- **All of them ran while a page held two layouts**, as each does for 15 s after a change of the layout, and all but one within 6 s.
- **The one-path rule gives up there.** A copy that got between the two layouts goes from page to page, mostly 7 to 20 of them, until no open way is left that avoids those it visited. The rule then answers "no path", and the send falls back to every neighbour, at every page that gets it.
- **It belongs to the way a confirmation travels, not to the ledger of the two ends.** EB and EQ use the same rule and can meet it too.
- **An adjustment for the plan, not built:** where a confirmation finds no way that avoids the pages it visited, drop it and let the sender's resend ask again. If the 120 had taken as many frames as the others, the round would have had about 170 frames a message; that is calculated. Whether dropping them brings more resends was not measured.
- Round 40202 itself was not traced. That it has the same cause is likely and not shown.

## Stage 2: results

### 100 pages, one sender, a mean stay of 10 minutes

All five rounds, 40200 to 40204, for all five ways: 25 runs, 450 messages and 43,687 pairs a way, 70 joins and 75 leaves. No round was void.

| Busiest page, kB a second | 40200 | 40201 | 40202 | 40203 | 40204 | Mean | Of T, mean by round | Limit of 94               |
| ------------------------- | ----: | ----: | ----: | ----: | ----: | ---: | ------------------: | ------------------------- |
| T                         |   129 |   107 |   151 |   170 |   138 |  139 |                   1 | past it in all five       |
| O                         |    58 |    46 |    58 |    62 |    56 |   56 |                0.41 | under it in all five      |
| E                         |    76 |    68 |   113 |    88 |    68 |   83 |                0.60 | on both sides (one round) |
| EB                        |    54 |    49 |    64 |    56 |    51 |   55 |                0.40 | under it in all five      |
| EQ                        |    46 |    41 |    58 |    45 |    42 |   46 |                0.34 | under it in all five      |

| Mean of the five rounds                     |     T |     O |     E |    EB |    EQ |
| ------------------------------------------- | ----: | ----: | ----: | ----: | ----: |
| Missed, given twice, wrongly `acknowledged` |     0 |     0 |     0 |     0 |     0 |
| Told undelivered, all had it, one had left  |     0 |     0 |     0 |     0 |    93 |
| Told undelivered though all stayed          |     0 |     0 |     0 |     0 |     0 |
| RTC kB a message, all pages                 | 3,855 | 2,527 | 2,606 | 2,416 | 2,021 |
| Confirmation frames a message               | 1,802 |   499 |   566 |   276 |   249 |
| ms to `acknowledged`, median                |    86 |   195 |    93 |   161 | 2,043 |
| Pairs later than 3 s (stated, not judged)   |    53 |    51 |     0 |     0 |     0 |

The truth rows and the last row are sums over the five rounds.

**By the marks, in this cell:**

- **Today's `main` is past the limit in every round.** All four others are lighter than T in all five rounds.
- **O and EB are close.** EB / O by round is 0.93, 1.07, 1.11, 0.89, 0.91: neither is lighter in all five.
- **E is heavier than O in all five rounds** (1.23 to 1.94 times), and EB is lighter than E in all five (0.57 to 0.74). So without the joining, E loses to O here.
- **EQ is lighter than EB in all five** (0.81 to 0.90) and than O in all five, but in round 40202 only by 0.2 %. **It holds the truth mark in the first reading only:** 93 of its 450 messages, about one in five, were told undelivered because a player left, where T has none.

**What speaks against each:**

- **O:** 51 pairs came later than 3 s, as in T. With E's times today's design had none [on the tuning rounds](#fairness-on-tuning-rounds-and-before-part-a), and that was not run at this size.
- **E:** it went past the limit in round 40202, [probably for the reason traced on another round](#why-e-needs-twice-the-confirmation-frames-in-some-rounds).
- **EB:** its joining exists only in the harness, and it uses the same one-path rule as E.
- **EQ:** the 93 wrong ends, and `acknowledged` after 2 s.
- **All:** no figure at this size was compared with a browser, and this is one load at one pace.

### Part A and EB: all six cells

**141 runs, none failed and no round void.** A mean stay of 10 minutes, five rounds a cell. T, O, E and EB have 2,682 messages and 154,276 pairs each, with 250 joins and 260 leaves. EQ has 1,877 messages, since it ran two rounds with all sending.

| Truth, summed over the cells                  |   T |   O |  E | EB |           EQ |
| --------------------------------------------- | --: | --: | -: | -: | -----------: |
| Missed, given twice, wrongly `acknowledged`   |   0 |   0 |  0 |  0 |            0 |
| Told undelivered though all stayed            |   0 |   0 |  0 |  0 |            0 |
| Told undelivered, all have a record, one left |   0 |   0 |  0 |  0 | 194 of 1,877 |
| Told undelivered, a leaver has no record      |   6 |   8 | 12 | 13 |            5 |
| – of these the leaver very probably had it    |   0 |   2 |  7 |  8 |            2 |
| `acknowledged`, a leaver has no record        |   7 |   6 |  2 |  0 |            0 |
| Pairs later than 3 s (stated, not judged)     | 148 | 147 |  0 |  0 |            0 |

- **The first reading of the truth mark all five hold. The second EQ does not, and E and EB do not hold it cleanly either.** EQ's 194 are 18, 37 and 93 of 450 with one sender at 30, 50 and 100 pages, and 5 of 178, 14 of 175 and 27 of 174 with all sending.
- **E and EB also tell a few more senders "undelivered" than T, about a player who left.** A closed page still runs for 68 ms and can take a message after its record was read. Counted with that, E has 2 and 5 and EB 2 and 6 such ends at 30 and 100 pages with all sending, where T has none and O has 2 at 100. That is 8 of EB's 2,682 messages. The arrival is estimated from the slowest delay seen on each link. **The cause is the wait before confirming**, [tested below](#why-e-and-eb-tell-more-undelivered-about-a-leaver).
- **The 15 `acknowledged` without a record at a leaver were looked at one by one**, and again by a second reader together with part B's. In each the player left between 54 ms before the send and 4 ms after it, inside the 68 ms. None speaks against a way.
- **With one sender the zeros say little about leavers.** Sends and leaves both fall on whole-second steps, so in one run nearly all leaves lie equally far from a send. The 15 rounds are 15 draws and not 130 leaves. The late pairs of T and O come in the same clumps.
- Share of messages that ended `acknowledged` at 100 pages with all sending: T 99.3 %, O 98.9, E 98.2, EB 98.0, EQ 81.0.
- E has one pair more than the others: the first message of a page in round 40214 already had a player on its list who had just joined.

**The busiest page, kB a second**, mean and lowest to highest round:

| Pages, who sends | T             | O          | E           | EB         | EQ                     |
| ---------------- | ------------- | ---------- | ----------- | ---------- | ---------------------- |
| 30, one          | 51 (42–57)    | 25 (21–27) | 31 (24–38)  | 23 (19–27) | 19 (16–22)             |
| 50, one          | 78 (58–106)   | 34 (29–43) | 46 (32–66)  | 33 (25–44) | 27 (20–36)             |
| 100, one         | 139 (107–170) | 56 (46–62) | 83 (68–113) | 55 (49–64) | 46 (41–58)             |
| 30, all          | 31 (29–32)    | 21 (21–22) | 18 (17–18)  | 16 (15–17) | 21 (21–22), two rounds |
| 50, all          | 44 (40–46)    | 27 (25–29) | 25 (21–33)  | 22 (19–28) | 30 (28–31), two rounds |
| 100, all         | 76 (68–89)    | 41 (38–46) | 42 (34–61)  | 32 (30–34) | 50 (47–54), two rounds |

**Between two ways, by round.** "Lighter" needs all five rounds.

| Pages, who sends | EB / O                                | E / O                                 | EB / E       | EQ / EB      |
| ---------------- | ------------------------------------- | ------------------------------------- | ------------ | ------------ |
| 30, one          | 0.91 0.78 1.11 1.01 0.91: close       | 1.17 1.03 1.57 1.35 1.20: E heavier   | 0.70 to 0.78 | 0.79 to 0.88 |
| 50, one          | 1.07 0.92 0.89 1.23 0.72: close       | 1.44 1.22 1.27 1.83 0.93: close       | 0.67 to 0.77 | 0.81 to 0.87 |
| 100, one         | 0.93 1.07 1.11 0.89 0.91: close       | 1.32 1.50 1.94 1.40 1.23: E heavier   | 0.57 to 0.74 | 0.81 to 0.90 |
| 30, all          | 0.74 0.74 0.72 0.78 0.73: **lighter** | 0.79 0.84 0.80 0.86 0.85: **lighter** | 0.85 to 0.94 | 1.29, 1.38   |
| 50, all          | 0.98 0.74 0.78 0.76 0.78: **lighter** | 1.14 0.84 0.88 0.83 0.88: close       | 0.86 to 0.91 | 1.12, 1.37   |
| 100, all         | 0.76 0.89 0.72 0.70 0.79: **lighter** | 0.85 1.02 0.82 0.85 1.59: close       | 0.50 to 0.89 | 1.53, 1.57   |

**One round is not one room for all five ways (found on 2026-12-31, after the judging).** T and O share a room, and so do E, EB and EQ. Between those two groups the seed is the same, but small differences in time while the room forms make it drift: of the 15 who leave at 100 pages, 3 to 8 are the same. So EB / O and E / O by round are ratios of two rooms of one kind, not of one room. Read without pairing, by whether all rounds of one way lie below all rounds of the other:

- **Unchanged:** O, EB and EQ are lighter than T in every cell. O and EB are close with one sender. EB is lighter than O with all sending at 30 and 100 pages. E is heavier than O with one sender at 100. EB against E and EQ is within one group.
- **Weaker:** EB lighter than O with all sending at 50 pages (28 at the most against 25 at the least), E heavier than O with one sender at 30 (24 against 27), and E lighter than T with one sender at 50 (66 against 58). Each overlaps.

**By the marks, for part A:**

- **O, E, EB and EQ are all lighter than T in every round of every cell**, and none breaks the load mark. T is past the limit of 94 at 100 pages with one sender and on both sides of it at 50.
- **O against EB, which decides most:** EB is lighter in the three cells where all send and close in the three with one sender. It is heavier in none. The figure that decides at 50 and 100 pages is the one with one sender, and there **the two are close**. At 30 both loads decide, and EB is ahead.
- **So O and EB are close where it decides**, at the place where a page is nearest its limit. EB is ahead by 19 to 26 % where all send, and there no page of either is above 46. Both stay far below 94 everywhere: at most 64 for EB and 62 for O.
- **E alone does not beat O.** It is heavier with one sender at 30 and 100 pages and lighter only at 30 with all sending. What makes it level or better is the joining, which is lighter than E in all 30 rounds.
- **EQ is the lightest with one sender in all 15 rounds** (against O at 50 and 100 pages in one round each only by 0.2 %). With all sending it was heavier than EB in all six rounds it ran; two rounds a cell judge nothing.

**What speaks against this:** EB was added after part A had begun. "Lighter in all five rounds" was asked in six cells and of several pairs, so chance gives it somewhere more often than once in 32. The bench does not show an overloaded page, a bad network was not run, and no figure above 30 pages was compared with a browser. EB's worst rounds were milder than E's, but it uses the same one-path rule, and five rounds do not show how rare its bad case is.

### Does `acknowledged` ever hide a leaver who got nothing?

**Not in any run read, in 114 cases of parts A and B** (T 52, O 52, E 2, EB 2, EQ 6) where a player who left has no record and the sender was told `acknowledged`. A second reader, who did not build the bench, looked for the opposite.

- **98 of them were read first; 16 came with the round at 100 pages and 90 seconds.** In all 16 a neighbour had sent the message before the leaver's page stopped, and 15 ended after about 8 s. Their server logs were not read, so the next point holds for the 98.
- **Shown:** each player left between 54 ms before the send and 17 ms after it, and a neighbour sent the message to that player while the page still ran. Eight cases of T and O ended only about 8 s after the send, at the hand-over to the server. In all eight the server was asked about somebody else, so the leaver's confirmation had come before. Five more ended after 2 or 4 s, with a resend. In the logs read, the server never closed a message by striking a leaver from the list.
- **The counter-test:** 143 times in T and O no frame was sent to the leaver in time. All 143 ended `expired`, none `acknowledged`.
- **Likely, not shown:** that the leaver's own signed confirmation arrived in each of the fast cases. No run recorded confirmations one by one.
- **Not read:** the server logs of the four runs of T and O at the high pace with 30 pages all sending, and of E, EB and EQ.

**An open question about today's code, from reading only.** When the server has taken a message and a player on its list leaves before confirming, the server may record the player as outside the audience. `compute-al-delivery-lifecycle.ts` then reads the message as `acknowledged` once nobody else is missing. Both are on purpose: the ruling S4-R9 ([D532](../../docs/decisions/alm/d477-d681.md#d532)) records a session the server did not send to as outside and not as unconfirmed. So a sender in T and O could read `acknowledged` for a player who left without the message. No run showed it. It would need a test before any change. E, EB and EQ count only the players the server names as having confirmed.

### Why E and EB tell more "undelivered" about a leaver

**Because they wait before confirming.** T confirms at once, E after 50 ms, and in EB a relay holds a confirmation up to 25 ms more. A page that closes runs on for 68 ms, so the confirmation often comes too late.

In 13 of the 15 cases at MEDIUM the 50 ms ended only after the leaver's page had stopped. The other two are EB's in round 40214, where E has neither. Two rounds that hold such cases were run again with the 50 ms set to 0 (`--ack-delay 0`), and E also with its 50 ms at the high pace, where it had not run. Five runs, 30 pages, no code changed:

| Round, load, pace                | Figure                             |    T |    O | E, 50 ms | E, 0 | EB, 50 ms | EB, 0 |
| -------------------------------- | ---------------------------------- | ---: | ---: | -------: | ---: | --------: | ----: |
| 40012, all, 10 minutes (87 sent) | Told undelivered, leaver no record |    0 |    0 |        2 |    0 |         2 |     0 |
|                                  | Busiest page, kB a second          | 31.0 | 21.3 |     17.0 | 16.8 |      15.2 |  15.1 |
|                                  | Confirmation frames a message      |  288 |  124 |       76 |   77 |        49 |    49 |
|                                  | ms to `acknowledged`, median       |   37 |   88 |       77 |   30 |       121 |    75 |
| 42001, one, 90 seconds (90 sent) | Told undelivered, leaver no record |    0 |    0 |        3 |    2 |        29 |     2 |
|                                  | Busiest page, kB a second          | 47.0 | 22.1 |     33.3 | 33.3 |      26.0 |  26.5 |
|                                  | Confirmation frames a message      |  282 |  114 |       76 |   76 |        49 |    52 |
|                                  | ms to `acknowledged`, median       |   42 |  104 |       77 |   29 |       121 |    71 |

- **Without the 50 ms the wrong ends are gone in both rounds.** The two that stay are true: no frame was sent to that player before the page was gone. In T another neighbour had sent one.
- **They became `acknowledged`, as T and O say it.** In round 42001 E and EB without the 50 ms told that 27 times about a leaver without a record, where T has 29 and E with 50 ms has 26. In 40012 E and EB without it told it twice each, as T.
- **In round 42001 it is the two waits together:** E with 50 ms alone tells 3, EB with 50 and up to 25 tells 29. All leaves there fall 1 ms after a send, so that is one coincidence and not 29 events.
- **The 50 ms save nothing here:** the traffic is the same without them. The room sends one message a second, so there is seldom a second message to confirm with the first. In a room that sends more they may save something; that was not run.
- **Adjustments for the plan, not built:** confirm at once, or after a wait that only starts to count when messages come thick. A page that sends on `pagehide` what it holds would help in the same place, for its own confirmations and those it holds for others; whether a browser still sends it then was not tried.
- **Against it:** two rounds, chosen because they hold such cases. The judged figures of E and EB stay those with 50 ms.

### Part B: players who stay 30 minutes, or 90 seconds

**The order of part A shows at both paces, and it is clearer with many joins and leaves.** 60 runs, no round void. Two rounds a cell at 30 and 50 pages and one at 100, so **this judges nothing by itself**. E did not run here. EQ ran only with one sender.

T at 100 pages was stopped once by the machine for memory, with two other runs beside it. It was run again alone on the same round. EB's first start there was taken out by hand to make room, and repeated in the same way.

**The busiest page, kB a second**, each round:

| Stay, pages, who sends |       T |      O |     EB |     EQ | EB / O     |
| ---------------------- | ------: | -----: | -----: | -----: | ---------- |
| 30 minutes, 30, one    |  49, 34 | 24, 21 | 20, 17 | 16, 14 | 0.82, 0.83 |
| 30 minutes, 30, all    |  33, 33 | 21, 21 | 16, 16 |      – | 0.78, 0.78 |
| 30 minutes, 50, one    | 88, 113 | 41, 48 | 29, 26 | 25, 21 | 0.71, 0.55 |
| 30 minutes, 50, all    |  38, 42 | 25, 27 | 21, 22 |      – | 0.83, 0.80 |
| 90 seconds, 30, one    |  53, 47 | 24, 22 | 20, 26 | 16, 21 | 0.84, 1.17 |
| 90 seconds, 30, all    |  29, 35 | 20, 22 | 15, 17 |      – | 0.76, 0.76 |
| 90 seconds, 50, one    | 136, 91 | 53, 36 | 38, 27 | 23, 22 | 0.70, 0.76 |
| 90 seconds, 50, all    |  46, 49 | 30, 26 | 24, 24 |      – | 0.79, 0.90 |
| 90 seconds, 100, one   |     211 |     89 |     59 |     41 | 0.67       |

- **At 100 pages and 90 seconds O comes close to the limit of 94, with 89.** T is at more than twice the limit. EB has 59. One round.
- EB is lighter than O in 16 of 17 rounds. In part A the two were close with one sender; here EB is lighter in eight of nine such rounds. That is a sign and not a judgement.
- **Not in everything:** over all pages together EB sends more than O in that round at 100 pages, 3.0 MB a message against 2.6. Its load is spread better there, and not smaller.

**Truth.** Nothing was missed, given twice or wrongly `acknowledged` in any run.

| Players stay 90 seconds                   | Pages, who sends |         T |         O |       EB |         EQ |
| ----------------------------------------- | ---------------- | --------: | --------: | -------: | ---------: |
| Ended `acknowledged`, %                   | 30, one          |        83 |        83 |       67 |         43 |
|                                           | 50, one          |        90 |        90 |       94 |         32 |
|                                           | 100, one         |        83 |        76 |       62 |         11 |
|                                           | 30, all          |        94 |        95 |       96 |          – |
|                                           | 50, all          |        88 |        88 |       92 |          – |
| Told undelivered, all have a record       | 30, one          |         0 |         0 |        0 |         49 |
|                                           | 50, one          |         0 |         0 |        0 |        109 |
|                                           | 100, one         |         0 |         0 |        4 |         52 |
|                                           | 30, all          |         0 |         0 |        0 |          – |
|                                           | 50, all          |         0 |         0 |        1 |          – |
| Pairs later than 3 s (stated, not judged) | 30, one          |        24 |        21 |        0 |         16 |
|                                           | 50, one          |        78 |        78 |       17 |         64 |
|                                           | 100, one         |       159 |       174 |      106 |        137 |
|                                           | 30, all          |        23 |        23 |        0 |          – |
|                                           | 50, all          |        74 |        76 |        0 |          – |
| ms to `acknowledged`, median, by round    | 50, one          | 2022, 218 | 2058, 307 | 802, 751 | 2581, 2562 |
|                                           | 100, one         |      8332 |      8338 |     3524 |       4080 |

180 messages a way with one sender at 30 and 50 pages and 90 at 100; 171 and 164 with all sending. The rest of the messages mostly ended undelivered about a leaver who has no record.

- **EQ hardly ever says `acknowledged` when players leave often**: 10 of 90 at 100 pages. While it waits 2 s, almost always somebody on the list leaves.
- **EB tells more "undelivered" than T at 30 and at 100 pages with one sender**, [by its waits](#why-e-and-eb-tell-more-undelivered-about-a-leaver). At 30 pages 29 of its 59 are the coincidence of one round.
- **T and O need about 8 s to end a message at 100 pages**, which is their hand-over to the server.
- **The 9 s rule hides something at this pace, in favour of T and O.** Players who stayed up to 9 s after a message, left, and have no record of it are not in the pairs. At 30 and 50 pages that is T 14, O 16, EB 2, EQ 4 (the second reader's count). None of those messages was told `acknowledged`.
- At a stay of 30 minutes almost nothing happens: 1 to 4 late pairs in T and O, none in EB. Undelivered about a leaver: EB 3, EQ 3, T and O none.

### Would joining help EQ?

**By calculation only.** Taken is the share of the confirmation bytes that joining saved on E's busiest page in the same round, put on EQ's confirmation bytes.

| Busiest page, kB a second | 30, one | 50, one | 100, one | 30, all | 50, all | 100, all |
| ------------------------- | ------: | ------: | -------: | ------: | ------: | -------: |
| EQ, measured              |      19 |      27 |       46 |      21 |      30 |       50 |
| EQ with joining           |      16 |      22 |       35 |      19 |      25 |       41 |
| EB, same rounds           |      23 |      33 |       55 |      16 |      24 |       32 |

The second reader gets 42 in place of 41 in the last column. It would help, and would not change the picture: lighter still with one sender, and with all sending still heavier than EB. It takes for granted that EQ's confirmations meet at the relays as often as E's, and the wrong ends for leavers stay.

### What EB costs over E, and what stays of E's gain

- **Lines:** 192 in the harness in two files, comments included, and 272 of tests. They replace the page's data channel functions, which a product cannot do.
- **State at a relay:** the frames held for up to 25 ms, and whose messages it passed on since it last confirmed to them. No row, nothing stored, nothing that decides an end.
- **Timers:** one for each link that holds something, at most 25 ms.
- **It does give the relays a job again.** What stays is that the job decides nothing: when a relay leaves with what it holds, the sender asks again. In T and O the relay's rows and receipts are part of the answer.
- **E's gain in code to delete stays whole**, about 1,900 lines and four kinds of stored row, on the condition stated [above](#what-each-way-costs). EB needs none of today's relay receipt code, and O's 534 lines go with it.
- **A shipped form needs in `packages/shared`, beside all that E needs:**
  - the hold in the RTC carrier's send path, where a frame's next link is known;
  - a frame type of its own, with its limits of size and number checked where it arrives, before any part is used;
  - the parts given to the same check of signature and room as single ones;
  - the hold dropped when a link closes or the page stops;
  - the routing case in which a confirmation finds no path, since [E's worst rounds](#why-e-needs-twice-the-confirmation-frames-in-some-rounds) come from it.
- That code was not written, so its number of lines is not known. The 192 are a lower bound.

## One busy page in real Chromium: what is run and how it is judged

Written and committed before its first counted run. The bench takes no time for work, so it cannot say whether a page's processor keeps up. This does, for one page.

**How.** The trial's own page runs in real Chromium with real signatures, a real WebSocket and real data channels to a second page in its own process. It gets the frames that one page of a judged bench run received, whole and at their times. Nothing is joined or made up by the replay. Replaced in the measured page: the clock (moved to the recorded time), the random ids, the signing key and the handshake.

**A trial of the method came first**, on round 40002 with 30 pages (page p24), and judges nothing. The page gave the application all 90 messages once in each way and sent the same data as on the bench. T and O sent the same confirmation frames, within 6 of 488. EB sent 289 frames in place of 448 with the same number of confirmations, since a real page takes time to check them and so more meet in one frame.

| Pages | Round | T's busiest page | O's | EB's | The same page for all |
| ----: | ----: | ---------------- | --- | ---- | --------------------- |
|    30 | 40000 | p5               | p6  | p5   | p5                    |
|    50 | 40100 | p28              | p30 | p45  | p45                   |
|   100 | 40200 | p16              | p16 | p29  | p16                   |

The first judged round of each size, one sender, one message a second. The busiest page is the one with the most bytes among those in the room from the first message to the end. The last column has the highest sum of shares of each way's highest.

**Then higher rates**, on the common page, each from a bench run of its own at that rate with about 100 messages: 10 and 20 a second at 30 pages, 5 and 10 at 50, 4 at 100. No recording is played faster than it was made.

**Counted, three runs each, the ways in turn, nothing else running on the machine:** the main thread's share, the share of all threads of the page's process, ms from a message's arrival to its last confirmation sent, and tries refused by a full channel. For EB also the frames its joining sends although the channel is over the product's limit: it holds frames above the native channel, so the product's check does not see them.

**Marks:**

1. **A page keeps up** when, in at least two of three runs, 95 % of the confirmations due are sent while messages still come and half of the messages have their last one within 500 ms.
2. **A way is lighter for the processor** than another at a size when both its main thread and its whole process are lower in all three runs, by more than a tenth in the mean. If the two figures disagree, that is said and neither is lighter.
3. A way whose busiest page does not keep up at one message a second at a size is **not good enough at that size**.
4. Higher rates are stated as "kept up" or "did not", and are no mark: nobody has set a rate that must be reached.

**What it cannot show:** one page, one machine, one round a size; the neighbours answer as on the bench and take no time to work, which makes EB and O join too little; no limit on the network's upload; no phone and no game beside it. EQ is not run.

**Added on 2026-12-31, after uncounted practice and before the first counted run:**

- **"EB with the limit" runs beside the judged EB.** It took 28 lines, off by default: what the joining holds counts as unsent, so the product's own check refuses the next frame. The judged EB is unchanged; its runs were made again with that code switched off and are equal. It is fed with EB's recordings, so its neighbours act as EB's.
- **At 50 pages the higher rates are read on p28 and not on p45.** In those short runs p45 is almost a leaf and sends 5 to 9 kB a message, against 24 to 42 at p28. At one message a second p45 stays.
- **Not due** are EB's own confirmations that the sender no longer asks for, and, in all ways, a confirmation that the bench sent more than 1 s after its message. Both numbers are printed. A message without its last confirmation counts as late.
- All nine recorded runs at one message a second equal the judged runs.
- Processor and bytes are not added up to one score. The verdict says for each way at which size and rate a page first stops keeping up.

### What the counted runs gave

111 runs on 2026-12-31, all finished, nothing else running. Raw figures: [`chromium.csv`](alm-edge-reliable-rtc-large-room-comparison-runs/chromium.csv). [How to repeat the check](../../tests/playwright/alm/edge-reliable-rtc/chromium-replay/README.md) has the commands. That tool was written again in TypeScript after the runs; from the same 111 replays it gives the same file. The machine's speed changes through the day: T at 30 pages with one message a second, 13.9 to 14.4 % of the main thread in the counted runs, took 11.5 % some hours later with either tool, and 14.0 % an hour after that. So compare ways only within one series.

**The reading tool was corrected after the runs.** A confirmation that is not due was left out of the count but not out of the time to the last one. The rule above leaves it out, so now both do. It changes the answer in one cell, 50 pages with 5 a second, for EB and for EB with the limit: their middle time was 3.2 s and "did not keep up", and is now 0.14 s and keeps up. The correction applies to every way and favours EB, which had 374 such confirmations there and O two at most. Both readings are in the raw figures.

**One message a second.** Main thread and whole process are means of three runs, in % of one processor.

| Pages | Page            | Way               | Keeps up, runs | Main | Process | Half of messages, ms | Tries refused, a run |
| ----: | --------------- | ----------------- | -------------: | ---: | ------: | -------------------: | -------------------: |
|    30 | p5, common      | T                 |         3 of 3 | 14.1 |    18.1 |              119-138 |                12-13 |
|       |                 | O                 |         3 of 3 |  8.1 |    10.9 |                86-97 |                    0 |
|       | p5 is EB's own  | EB                |         3 of 3 |  8.3 |    11.0 |              115-128 |                    0 |
|       |                 | EB with the limit |         3 of 3 |  8.2 |    11.0 |              114-128 |                    0 |
|       | p6, O's own     | O                 |         3 of 3 |  8.3 |    11.3 |               91-101 |                    0 |
|    50 | p45, common     | T                 |         3 of 3 | 21.4 |    26.8 |                57-63 |          2,149-3,566 |
|       |                 | O                 |         3 of 3 | 10.8 |    14.4 |              107-138 |                    0 |
|       | p45 is EB's own | EB                |         3 of 3 | 13.4 |    17.0 |              180-190 |                  0-4 |
|       |                 | EB with the limit |         3 of 3 | 13.1 |    16.7 |              172-185 |                0-104 |
|       | p28, T's own    | T                 |         3 of 3 | 20.0 |    25.2 |              135-155 |              771-924 |
|       | p30, O's own    | O                 |         3 of 3 | 10.5 |    14.1 |              119-129 |                    0 |
|   100 | p16, common     | T                 |     **0 of 3** | 58.2 |    68.2 |          4,474-8,828 |        45,519-51,577 |
|       | p16 is O's own  | O                 |         3 of 3 | 17.2 |    22.0 |              161-196 |                13-20 |
|       |                 | EB                |         3 of 3 | 13.0 |    16.6 |              149-151 |                    0 |
|       |                 | EB with the limit |     **1 of 3** | 13.9 |    17.8 |              147-180 |              126-228 |
|       | p29, EB's own   | EB                |         3 of 3 | 23.4 |    28.3 |              227-267 |                    0 |
|       |                 | EB with the limit |         3 of 3 | 23.7 |    28.7 |              229-262 |                 8-19 |

**Higher rates**, on the common page. "Keeps up" in runs of three, then the main thread in %:

| Pages | A second | T       | O       | EB      | EB with the limit |
| ----: | -------: | ------- | ------- | ------- | ----------------- |
|    30 |       10 | 2, 84.4 | 3, 48.2 | 3, 65.3 | 3, 58.8           |
|    30 |       20 | 0, 92.3 | 2, 70.8 | 3, 65.8 | 3, 68.9           |
|    50 |        5 | 3, 50.2 | 3, 41.6 | 3, 36.8 | 3, 33.9           |
|    50 |       10 | 3, 71.4 | 3, 57.9 | 3, 48.7 | 3, 49.5           |
|   100 |        4 | 0, 98.2 | 3, 47.2 | 2, 73.4 | 0, 87.2           |

**By the marks:**

1. **T does not keep up at 100 pages with one message a second, so it is not good enough at that size.** It keeps up at 30 and 50.
2. **O and EB keep up at every size with one message a second.** T is heavier than both everywhere, by 60 to 350 % on the common page.
3. **O against EB, one message a second:** at 30 pages neither is lighter. At 50 O is lighter: EB's main thread has 24 % more and its process 18 % more. **At 100 it depends on the page.** On the common page, which is O's busiest, EB has 24 % less. Each on its own busiest page, O has 17.2 % and EB 23.4 %. The mark did not say which page counts when they differ, so neither is called lighter at 100.
4. **EB with the limit does not reach the mark on p16 at 100 pages.** It does on p29, EB's busiest.

**Where a page first stops, of what was run:** T at 100 pages with 1 a second, and at 30 pages between 10 and 20. O nowhere; its weakest place is 30 pages at 20 a second, with one run of three behind. EB nowhere by the rule; its weakest is 100 pages at 4 a second, with one run of three behind and two at 267 and 405 ms. EB with the limit at 100 pages with 1 a second on p16, and with 4.

**A second reader, who did not build it, recounted all 111 runs** and gets the same processor figures, refused tries and answers to the marks. The reader also found what follows.

**A fault of the replay, for every way on p16 at 100 pages.** Late in the run one link never opens in the measured page: the neighbour's recorded answer was not played, and why is not known. The replay then holds back what came over that link. Without the confirmations that came only over it:

| p16, 100 pages, 1 a second | Sent in time, %, as counted | Without the dead link       |
| -------------------------- | --------------------------- | --------------------------- |
| T                          | 97, 97, 97                  | 98, half still 1.7 to 3.9 s |
| O                          | 95.2, 95.2, 95.3            | 99.8, 99.8, 99.9            |
| EB                         | 97.5, 97.5, 97.2            | 99.3, 99.3, 98.9            |
| EB with the limit          | 92.5, 92.8, 97.5            | 94.9, 94.5, 99.1            |

- **No answer changes, but two change weight.** O is not close to the mark. EB with the limit misses it by half a percent, in two runs.
- **Those two runs are explained for the most part, and the limit is not shown to be the cause.** The extra 45 to 50 belong to four or five messages in a row, in seconds when the page answered `not-yet-in-sync`: a message named a newer room than the page had. The page then sent no copy to one or two neighbours, and the replay kept back all confirmations behind them. A real sender would have sent again; the replay's cannot.
- That answer came in four of six runs with the limit, one of six of the judged EB, two of three of O and three of three of T. That is too few to say that the limit makes it more likely. The third run on p16 had the most refused tries, 228, and kept up.

**Messages that the page refused and never got again.** On p16 at 100 pages, of 90 messages at 1 a second and 100 at 4:

| Not given to the application | T          | O | EB      | EB with the limit |
| ---------------------------- | ---------- | - | ------- | ----------------- |
| 1 a second, by run           | 5, 5, 5    | 0 | 0, 0, 1 | 0, 0, 1           |
| 4 a second, by run           | 47, 25, 40 | 0 | 1, 1, 1 | 2, 5, 1           |

EB's were refused as `not-yet-in-sync`, and the page did not confirm them. For three of those with the limit no refusal was found. **This shows no loss in the product**, since the sender in the replay cannot send again. It does show how far T's page lags.

**What speaks against these results:**

- **On the common page the two do not have the same work**, since the rooms of two ways take different shapes. T and O confirm twice for a player, `accepted` and `subtree-complete`, so the numbers due do not compare. By player and message O's p16 has 3,457 at 100 pages and EB's 940, and EB's own p29 has 2,949. At 50 pages O has 2,032 on p45 and EB 1,414, and O is still the lighter one there.
- **One rule excuses EB alone:** its own confirmations that the sender no longer asks for. That is up to 80 a run at 100 pages with 4 a second, and up to 68 at 30 pages with 20, and they are late because the page was slow. Counted as due, one answer changes: EB with the limit keeps up in 2 of 3 and not 3 at 30 pages with 20 a second.
- **The neighbours take no time to work**, so less meets in one frame. That costs EB more, which checks each confirmation inside the frame.
- **The main thread alone favours EB**, whose signature checks run on other threads. The whole process is therefore beside it.
- **"With the limit" counts the held confirmations at their size before joining**, which is more than the joined frame needs. A shipped form could count less and would refuse less.
- One page, one machine, one round a size, a free link, no game beside it. The runs of one cell differ by up to 43 %.

**Processor and bytes say different things, and are not added up.** Bytes are [lower for EB with all sending and close with one sender](#part-a-and-eb-all-six-cells). With one message a second the processor is even at 30 pages, lower for O at 50 and open at 100. At higher rates it goes both ways: O is lower by 26 % at 30 pages with 10 a second and by 36 % at 100 with 4, and EB by 16 % at 50 with 10.

### An adjustment for every way, not built: a full channel is asked again and again

T's page at 100 pages falls behind although its main thread has only 54 to 60 %. In uncounted practice at 30 pages and 10 a second this was traced. No single task was long: 2,464 message tasks stood in a queue, 13 ms each and 111 at most, and no timer ran for up to 12.8 s. The page reads its stored outbound work again and again while the channel is full. `al-outbound-held-send-deadlines.ts` set 149,000 timers in that run, and 58 of them fired.

- **What it suggests:** wait for the channel to say that it has room, and then try once.
- **Counted for T only.** The code is shared, so O, E, EB and EQ would do the same behind a full channel. EB had up to 3,114 refused tries at 100 pages and 4 a second, and with the limit up to 20,617.
- **Not proved:** that the refused tries make the messages slow. It is likely, and no run without them was made.
- **Chromium tells the unsent bytes in coarse steps.** For larger bursts the number stands until about 100 kB more have left. On a slow link the limit can then refuse while there is room. This is from practice, and WebRTC's source was not read.

## 200 pages: a short form, and how it is read

Written and committed before its first run. A full run at 200 pages does not fit: O held 8.8 GB after 91 minutes and grew on, which by calculation needs about 15 GB, and the machine has 15.

**The short form:** 25 messages in place of 90, one sender, one a second, and then the same 32 s after the last one. Pace, options and code are those of the judged runs. T, O, EB and EQ run alike.

**First at 100 pages**, rounds 40200 and 40201, against the judged long runs of the same rounds. What is compared is the busiest page's kB a second, by the same count.

- **Near** means that the short figure is within 15 % of the long one, in both rounds, for that way. The gap is given for every way.
- A way that is not near gets its figure at 200 pages all the same, with its gap at 100 beside it. Nothing is corrected by a factor.
- The order of the ways is given for both forms.

**Then one round at 200 pages**, 43000, each way alone on the machine, stopped after 5 hours. Order: EQ, EB, O, T, so that the heaviest comes last.

- Those figures carry the words "short form, one round, judges nothing". No figure above 30 pages was ever compared with a browser.
- A run that does not fit is reported as that, with the memory it held and what it would need by its growth.

### The short form at 100 pages

Eight runs on 2026-12-31. Nothing missed, given twice or wrongly `acknowledged`.

| Busiest page, kB a second | 40200, short | Long |   Gap | 40201, short | Long |  Gap | Near, by the rule |
| ------------------------- | -----------: | ---: | ----: | -----------: | ---: | ---: | ----------------- |
| T                         |          163 |  129 | +27 % |          114 |  107 | +7 % | **no**            |
| O                         |           66 |   58 | +14 % |           49 |   46 | +7 % | yes               |
| EB                        |           58 |   54 |  +7 % |           50 |   49 | +3 % | yes               |
| EQ                        |           52 |   46 | +15 % |           43 |   41 | +4 % | yes, just (14.9)  |

- **The short form gives more in all eight**, so a figure at 200 pages is more likely too high than too low. Over 25 messages one page stays the busiest, and over 90 the load moves with the layout.
- **The order of the ways is the same** in both forms in both rounds.
- **All RTC bytes of EB and EQ do not carry over.** In round 40200 the short form has 40 and 43 % more, by [confirmations that find no path](#why-e-needs-twice-the-confirmation-frames-in-some-rounds) in all likelihood: one such event weighs more in 25 messages than in 90. The other six are within 1 %.

### One round at 200 pages: short form, one round, judges nothing

Round 43000 on 2026-12-31, each way alone on the machine. All four fitted. No figure of this size was ever compared with a browser.

| At 200 pages, one sender, one a second                   |         T |         O |       EB |        EQ |
| -------------------------------------------------------- | --------: | --------: | -------: | --------: |
| **Busiest page, kB a second** (limit 94)                 |   **453** |   **167** |  **120** |    **95** |
| Its gap to the long form at 100 pages, 40200 / 40201     | +27, +7 % | +14, +7 % | +7, +3 % | +15, +4 % |
| Pages above 94                                           |        14 |         3 |        2 |         1 |
| The page in the middle, kB a second                      |        56 |        43 |       34 |        32 |
| All RTC bytes a message, MB                              |      11.3 |       7.7 |      6.4 |       5.8 |
| Confirmation frames a message                            |     4,620 |     1,033 |      394 |       351 |
| Missed, given twice, wrongly `acknowledged`, 4,897 pairs |   0, 0, 0 |   0, 0, 0 |  0, 0, 0 |   0, 0, 0 |
| Pairs later than 3 s                                     |         4 |         5 |        0 |         5 |
| Told "undelivered", of 25 messages                       |         2 |         2 |        5 |        13 |
| Of those, wrong: the leaver had it                       |         0 |         0 |        0 |         6 |
| Middle time to `acknowledged`, ms                        |       116 |       259 |      178 |     2,060 |
| Time to run, minutes; memory at the most, GB             |   60; 7.7 |   51; 6.0 |  50; 6.1 |   48; 6.0 |

- **No way is under the limit in this round.** T is nearly five times past it, O and EB are clearly past it, and EQ is at it. The short form gave too much every time at 100 pages. A gap like those at 100 would not bring T, O or EB under 94; for EQ it could, so EQ is open.
- **The order is the one of 100 pages**: T, O, EB, EQ.
- **It is a few pages, not the room.** The page in the middle is far under the limit for every way. The busiest page passes on for others, it is not the sender, and most of its bytes are confirmations in all four ways.
- **Every late pair is the first message to a page that had just joined.**
- **The other "undelivered" ends are true**: they name a player who left 0.3 s before the message was sent, which the sender did not know yet.

**What it suggests, and does not show:** with one sender at one message a second, none of the four ways as built has room to spare at 200 pages. What would have to change is what the busiest page passes on, and nothing here has tried that.

**What fills the busiest page**, asked afterwards by the coordinating session, from the same records. That page sends no message of its own, so all its message bytes are passed on.

| At 200 pages, kB a second | Confirmations | Of all | As frames a message    | Messages passed on | As copies a message |
| ------------------------- | ------------: | -----: | ---------------------- | -----------------: | ------------------- |
| T                         |           421 |   93 % | 318 of 1.3 kB          |                 32 | 3.6 of 8.8 kB       |
| O                         |           135 |   81 % | 16 of 8.4 kB, bundled  |                 32 | 3.6 of 8.8 kB       |
| EB                        |            93 |   77 % | 8.7 of 10.7 kB, joined |                 28 | 3.4 of 8.2 kB       |
| EQ                        |            69 |   72 % | 41 of 1.7 kB           |                 27 | 3.0 of 8.7 kB       |

- **Confirmations grow with the number of players whose confirmations go through the page.** It is not its own that count, at most a few a message. T's went from 83 frames a message at 100 pages (round 40200, long) to 318 here.
- **Messages passed on do not grow in number**, 3 to 4 copies at every size, since a page has few neighbours. **Each copy grows with the room:** 2.8 kB at 30 pages, 3.7 at 50, 5.3 at 100 and 8.8 at 200, for 200 bytes of content. In the frames recorded at 100 pages 3.5 of the 5.3 kB is the list of all recipients, about 35 bytes a player.
- **T and O say the same thing more than once.** On p16 in round 40200, 7,470 of T's confirmations are 4,216 different ones and 9,346 of O's are 5,239, so nearly half are repeats. [Why](#why-t-and-o-repeat-confirmations) was looked at afterwards. EB repeats none: its 1,102 there are 940 different ones, 162 of them sent to two neighbours.

**Smaller confirmations or spreading the relaying?** By arithmetic on this one round, with the messages as they are, a page is under 94 once its confirmations shrink to: a seventh for T, just under half for O, seven tenths for EB; EQ is there. So smaller confirmations could be enough for O and EB at 200. They would still grow with the room, so that moves the limit and does not remove it. Spreading would act on what makes them grow, and has room to: the busiest page has 3 to 8 times what the middle page has. Neither was built or run.

**Recounted** from the raw files by a sub-agent that built none of it: all counts agree. It found the next point, which I had not written.

**T and O ran in one room, EB and EQ in another.** Send times, leave times and the number of joins are the same for all four, but who leaves is not: of the 8 leavers, T and O share only one or two with EB and EQ, whose rooms also formed 5.2 s later. The busiest page is p31 for T and O and p63 for EB and EQ. So O against T, and EQ against EB, are compared in nearly the same room; O against EB is not, and one round cannot say which of the two is lighter at 200 pages.

**What speaks against it:** one round is one room layout, and at 100 pages the five rounds of one way lay 32 to 60 % apart, lowest to highest. 25 messages are few. All senders sending, long stays, a faster pace and the processor of a page were not looked at at this size. A long run was not made, and would still not fit for O by the calculation above.

The raw figures of the twelve short runs are in [short-form.csv](alm-edge-reliable-rtc-large-room-comparison-runs/short-form.csv).

### Why T and O repeat confirmations

Asked by the coordinating session on 2026-12-31. Read from the recordings of round 40200 (100 pages), 40100 (50) and 40000 (30), one sender, and from new recordings of the same rounds with the sender's page and middle pages. **Nothing was changed.** All figures are the bench's, one round a size, and were [recounted](#the-recount-of-the-repeats) by somebody else, which corrected the first version.

**What "the same" means.** The count above took message, player and status, and not the receiver. With the receiver it is the same for O and 62 of 7,470 fewer for T, so these are repeats to the same neighbour. It missed the words about one player that differ only in their status. They tell the sender nothing new either, so they are counted here.

**Every confirmation that p16 sent, at 100 pages.** A confirmation is told apart by its signature.

| Cause                                                                         | T, number | T, kB | Share | O, number | O, kB | Share |
| ----------------------------------------------------------------------------- | --------: | ----: | ----: | --------: | ----: | ----: |
| First word about this player to this neighbour                                |     2,987 | 3,949 |  40 % |     3,458 | 1,424 |  39 % |
| Second neighbour: a further word that the player signed for another neighbour |     2,188 | 2,896 |  29 % |     3,166 | 1,159 |  32 % |
| Resend: a word sent again, or p16's own signed again, to answer a resend      |     2,205 | 2,920 |  30 % |     2,632 | 1,021 |  28 % |
| p16's own second word                                                         |        90 |   119 |   1 % |        90 |    51 |   1 % |
| **All**                                                                       |     7,470 | 9,885 |       |     9,346 | 3,655 |       |

So six tenths of the bytes tell the sender nothing new, about half for each of two causes.

**1. The second neighbour: in every round.** A player gets 2.2 copies of a message in the mesh and signs a word for each neighbour that brought one, so that this neighbour can finish. Each word goes on to the sender. Traced on every page at 30 pages, over the 31 messages that were not sent again: 1,029 further copies, 1,029 further words at the sender. At the sender that is 1.36 further words a player at 30 pages and 1.58 at 50 and 100.

**2. Resends: only where somebody joins just before a send.**

- **The message names the newcomer, whose links open about 0.7 s after it** (traced at 30 pages). In all 30 judged rounds of T and O with one sender, every message that was sent again had lacked a page that had just joined, but for one of O's at 100 pages.
- **The sender lacks one page and nearly always asks all its neighbours**, after 2, 4 and 6 s. In a mesh every neighbour leads to the missing page, so all are chosen (`computeMissingRecipientRepair`). Each has finished and sends every word it holds again. In the traced message no resend got past the five neighbours.
- **At the sender's page 5,946 confirmations came back after resends in the first 30 s at 100 pages (T 2,931, O 3,015), and none told it anything new.** At 30 pages 1,494 came back in 90 s (T 750, O 744), none new.
- **180 newcomers waited in those rounds:** 24 got the message by the first resend after 2.0 s, for 18 of them through a relay, which is the repair of D1161 at work. 156 got it from the server after 8 s.
- **How often a round has it is chance:** 4 of 90 messages at 30 pages, 0 or 7 at 50, 0 or 14 at 100. Sends come every second and joins at fixed times, so in one round nearly every join hits or none does.

**At other sizes and on a middle page**

| Repeats as first counted, of all confirmations sent |       T |       O | Of them after a resend |
| --------------------------------------------------- | ------: | ------: | ---------------------- |
| 100 pages, p16                                      |    43 % |    44 % | two thirds             |
| 100 pages, p29                                      |    36 % |    35 % | more than half         |
| 50 pages, p28, p30, p45                             | 10–18 % | 10–19 % | none in this round     |
| 30 pages, p5                                        |    26 % |    19 % | a third; an eighth     |
| 30 pages, p6                                        |     7 % |     6 % | none                   |
| Middle pages, 30 and 50 pages                       |   2–5 % |   2–3 % | none                   |
| Middle pages, 100 pages, first 30 s                 |   2–6 % |   2–5 % | none                   |

So it is a matter of the busy pages near the sender. Nothing was sent again to the middle pages.

**Is it plain waste?** Both causes follow from rules that were decided:

- **Every differently signed word goes to the sender** by D596 and D601, as amended by D606: a relay checks no signature, so it must not choose. D601 reckoned with one more word a player. Here it is 1.4 to 1.6 at the sender, one for each further copy.
- **The resend that stops at a finished relay is a stated limit** (D1161, D1175, ruled in D1215: "State it as a limit"). The question gave 10 of 5,879 messages missed on plain RTC, and 8 to 9.6 s late with the fallback; they came from rooms of 7 pages. What it costs a large room in bytes was not known then. The place is `toParentAnswer` in `packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts`: a complete row answers from its store and passes nothing on, unless the newcomer is directly below that relay.
- **No failing test was added**, since it would contradict D1215. A passing test shows the limit's price at one relay: `rtc-relay-late-placed-child-receiver-repair.test.ts`, "each resend that stops at the relay brings the origin the confirmations it already has, and none it lacks".

**What could be saved on p16, by arithmetic only.** The page has 129 kB/s in T and 58 in O.

| What falls away                                                     |                     T |                    O |
| ------------------------------------------------------------------- | --------------------: | -------------------: |
| The second and third resend, as the first reaches the newcomer      | 22 kB/s, to about 107 |  7 kB/s, to about 51 |
| Every old word after a resend                                       |  32 kB/s, to about 97 | 11 kB/s, to about 47 |
| Every further word after one that p16 already sent about the player |  32 kB/s, to about 96 | 13 kB/s, to about 45 |
| Both of the last two                                                |           to about 64 |          to about 34 |

- **Of these rows only both together bring T clearly under 94 in this round**, and it is T's lightest of the four with resends; the others have 138, 151 and 170.
- **Round 40201 had no resend, and T's busiest page still had 107 kB/s**, O's 46. So the resends alone do not explain why T is past the limit.
- **Stopping the second neighbour's words where they start saves more**, since often such a word is the only one that passes p16: see form F [below](#the-newcomer-the-sender-lacks-eb-how-often-and-forms-of-a-repair).
- **Not counted:** the copies that a passed-on resend costs.

**What speaks against it:** one round a size; joins and sends at fixed times; T and O of a round share their joins, so the 10 judged runs at 100 pages are 5 cases. That a resend stops at the first neighbours was traced for one message at 30 pages; at 100 pages it is read from the answers. That the further words come from second neighbours was traced at 30 pages; on p16 it follows from the rule, and from as many `subtree-complete` words stopping there as `accepted` ones came (110 in T, 129 in O).

#### The recount of the repeats

By a sub-agent with its own counting code. Every count agreed. It corrected the reading: the first version gave "another status" as a cause of its own and called the resends the larger part. It also found the fixed times of joins and sends, and round 40201.

### The newcomer the sender lacks: EB, how often, and forms of a repair

Asked by the coordinating session on 2026-12-31, for the question to the maintainer. **On paper only: nothing here was built.** The counts are from the judged runs with a good network, where a page got a message more than 0.4 s late and had joined less than 3 s before it was sent.

**How often**

| Mean stay                 | Pages | One join or leave every | One sender: messages with such a newcomer | All sending |
| ------------------------- | ----: | ----------------------: | ----------------------------------------: | ----------: |
| 30 minutes                |    30 |                    30 s |                             1 of 180, 1 % |    1 of 178 |
| 30 minutes                |    50 |                    18 s |                             4 of 180, 2 % |    2 of 171 |
| 30 minutes                |   100 |                         |                                   not run |     not run |
| 10 minutes                |    30 |                    10 s |                            20 of 450, 4 % |   12 of 442 |
| 10 minutes                |    50 |                     6 s |                            14 of 450, 3 % |   25 of 443 |
| 10 minutes                |   100 |                     3 s |                           56 of 450, 12 % |   39 of 447 |
| 90 seconds, a stress case |    30 |                   1.5 s |                           31 of 180, 17 % |   35 of 171 |
| 90 seconds, a stress case |    50 |                   0.9 s |                           97 of 180, 54 % |  100 of 164 |
| 90 seconds, a stress case |   100 |                  0.45 s |                            72 of 90, 80 % |     not run |

Way T; O is the same within a few. The whole room sends about one message a second. It takes a send in the second or so between a join and the newcomer's first link, so it grows with joins and with messages, and the size of the room matters through the number of joins. **With one sender the times of joins and sends are fixed, so a round is hit or not;** the column in which all send varies more and is the better guide. At 100 pages and 30 minutes' stay a third of the joins suggest 3 to 4 %; that is a calculation.

**What T and EB do for that newcomer**

| Mean stay, all sizes and both kinds of sender | T: cases | by a resend, 2 to 6 s | by the server, 8 s | not at all | EB: cases | by a resend | by the server | not at all |
| --------------------------------------------- | -------: | --------------------: | -----------------: | ---------: | --------: | ----------: | ------------: | ---------: |
| 30 minutes, 30 and 50 pages                   |        8 |                     1 |                  7 |          0 |         9 |           9 |             0 |          0 |
| 10 minutes, 30 to 100 pages                   |      166 |                    16 |                149 |          1 |       169 |         169 |             0 |          0 |
| 90 seconds, 30 to 100 pages                   |      425 |                    61 |                330 |         34 |       420 |         360 |            45 |         15 |

- **EB reaches the newcomer with its own resend**, 0.5 to 1.2 s after the send at 10 minutes' stay, in the middle 0.5 to 0.7 s. It waits 0.5 s in place of 2, and the last neighbour holds the copy until the newcomer's link opens. At 90 seconds' stay the middle is 1.1 s and the longest 7.4 s.
- **"Not at all":** in every case the newcomer or the sender left within 8 s.
- **EB's resend is a new message that names only who is missing.** No neighbour has finished it, so each passes it on, by one way through the mesh.

**The cost of one such case**, both traced on every page at 30 pages, message p1-11, the same newcomer:

| After the first wave | Copies of the message | Confirmations | Together | Newcomer has it after |
| -------------------- | --------------------- | ------------- | -------: | --------------------: |
| T                    | 15, 41 kB             | 189, 250 kB   |   291 kB |  8.0 s, by the server |
| EB                   | 6, 11 kB              | 4 hops, 6 kB  |    17 kB |                 0.8 s |

T's hand-over to the server adds about 5 kB. T and EB have different rooms in general; here the newcomer has the same name and joined at the same time.

**Forms of a repair in today's way**

Judged against the code and the decisions by the sub-agent that recounted, which found faults in the first version of A, C, D and F and added G and H. None was built or run.

| Form                                                                                                                | What it would do                                                                                                                            | Rule it touches                                                                         | What could go wrong                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. A finished relay passes a resend on** toward the player it has no word from                                    | The resend walks to the newcomer, and the second and third fall away                                                                        | D1215, whose option A it is. D686 must be amended, since the relay's own send has ended | **Not alone in a large room: a flood.** A relay in a mesh lacks a word from most players, as only some words pass it: 9 to 28 of 29 in the traced case. It needs the list of D and one shortest way for each player. It also stops at a relay that got the first copy from somebody else: that one answers and passes nothing on. The message id stops a second delivery          |
| **B. A relay gives what it got in the last 10 s to a player newly placed below it**                                 | No resend is needed if the newcomer confirms within 2 s. It also helps a player that moves                                                  | D1215, whose option B it is. D686 stays                                                 | More copies to players who have the message: about 6 % more confirmations in the test at 7 pages. The relay must check the message's proof again. Memory for 10 s                                                                                                                                                                                                                 |
| **C. The resend goes to one neighbour**, first the one on the shortest way to the missing player, then another      | One neighbour repeats its words and not five                                                                                                | D25, the choice of the neighbours                                                       | The newcomer gets nothing sooner. 18 of the 24 whom a resend did reach got it through a relay; the wrong neighbour loses those                                                                                                                                                                                                                                                    |
| **D. The resend says whom the sender lacks**, and a relay repeats only the words about those, and its own last word | Nearly every needless repeat after a resend falls away                                                                                      | D587 and the clause of D596 that a resend is answered with every stored word            | One more field. It lies outside what is signed, so a false list can hold words back until the next resend. **All pages must have the change:** an older one refuses a message with a field it does not know. A relay must pass on the list it just got and not its stored copy                                                                                                    |
| **E. A relay passes on one word a player**                                                                          | The words for a second neighbour, and half of the repeats after a resend                                                                    | **D587, D596 and D601 directly**                                                        | A relay checks no signature, so a false word could stand in for the true one. That is what D596 was made against. Not advised                                                                                                                                                                                                                                                     |
| **F. A player marks the word for a further neighbour**, and a relay holds it back until a resend comes              | The words for a second neighbour, in every round                                                                                            | D587 and D596: such a word no longer goes up at once                                    | If the mark meant "never pass on", a message could end as failed although the player has it: when the first neighbour leaves before it passed the word on. So it must go up after a resend. The mark is a field and not a status, and all pages must have the change. The sender itself must count a marked word, and a player whose first copy came from the server needs a rule |
| **G. Hand over to the server sooner**, when all neighbours have finished and somebody is still missing              | The newcomer has the message after 2 to 4 s and not 8. Two thirds of the repeats after a resend fall away, or all if the resend is left out | D56, when the hand-over happens; without the resend also D25                            | Helps only where the server stands behind RTC. Little more for the server at 10 minutes' stay: 149 of 166 cases go there already. It needs no change at a relay and no new field                                                                                                                                                                                                  |
| **H. The resend as a new message that names only the missing**, as EB does                                          | It goes one way to the newcomer (D1370) and meets no finished relay                                                                         | D1215                                                                                   | The new message id must not lead to a second delivery, and the newcomer's word must count for the old message                                                                                                                                                                                                                                                                     |

**By arithmetic on p16 in round 40200**, kB a second, today 129 in T and 58 in O:

| Form                        |  T |  O |
| --------------------------- | -: | -: |
| D                           | 97 | 47 |
| E                           | 80 | 39 |
| F, held back until a resend | 84 | 41 |
| D with F                    | 52 | 30 |

A, B, C, G and H were not calculated: they act on resends only, so none saves more than about 32 in T and 11 in O.

- **For the newcomer:** B, G and H bring the message sooner, and A only together with D. H, or A with D and one way, comes nearest to what EB does. **G is the smallest.**
- **For the bytes:** the larger and steadier saving is F, or E, which is not advised. It is needed in rounds without joins too.
- **T's heavier rounds, 138 to 170 kB/s, were not calculated.** So it is open whether F or D with F brings every round under 94.
- **The gain of A and B was measured at 7 pages and not shown:** 3 of 5,861 and 3 of 5,974 missed, against 10 of 5,879. The misses left had mostly another cause, the relay's sweep after 60 s. In a large room the case is frequent enough for the bench to show a gain or none.
- **None writes to the server's database by itself**, as far as the code was read. What an earlier hand-over (G) lets the server write was not looked at.

## Does the verdict hold on the `main` of 2027-01-01?

Asked by the coordinating session on 2027-01-01, as `main` took changes since 2026-12-28 that can move both limits. **The rules were written and committed before the first counted run.** The judged results above stay as they are.

**What is run**

- **New T:** this branch with `main` at `e83ba0ea3` merged into it. So the changes of `main` since `a4edea742` are all that differs from T as judged. One import had to follow a moved file. The bench got one line, since a page now asks its document for its build.
- **New O:** the same with `bd3f759b4` merged, the head of the draft pull request #1612.
- **Bytes:** 100 pages, one sender, a mean stay of 10 minutes, the long form of 90 s, rounds 40200, 40201 and 40203. In T as judged these are an ordinary round, the lightest and the heaviest.
- **Processor:** the page of round 40200 by the rule of the [earlier check](#one-busy-page-in-real-chromium-what-is-run-and-how-it-is-judged), chosen from the new runs, in Chromium at one message a second. New T, new O and old T on its old page p16 run in turn, three times each. Old T is there as a measure of the machine, whose speed changes through the day.

**The rooms are not the same as before**, even with the same round number: pages now draw fewer random numbers, so ids, layout and links fall out differently. A round compares with the spread of the old rounds and not with its namesake.

**Marks for T at 100 pages**

| Mark      | Good enough                                                                                                                                  | Not good enough                        | Undecided                                                                                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bytes     | The busiest page is under 94 kB a second in all five rounds, 40200 to 40204. The last two run only if the first three do not all lie past 94 | Past 94 in all three rounds            | Anything else                                                                                                                                              |
| Processor | In at least two of three runs 95 % of the confirmations due are sent in time and half of the messages have their last one within 500 ms      | Not so in at least two of three runs   | The page carries fewer than three quarters of old p16's confirmations. Then the busiest page of T's heaviest new round is replayed too, and both must hold |
| Truth     | No pair missed or given twice, none wrongly `acknowledged`                                                                                   | One such case that the change explains | One such case without an explanation                                                                                                                       |

**T is good enough only if it is so on all three, and not good enough as soon as one says so.** Otherwise it is undecided.

**O stays good enough** by the same three marks. If one of its three rounds is past 94, the other two run as well.

**EB and EQ are run again** if the mean of new T's rounds lies outside the old rounds' 107 to 170 kB a second. Inside it, a difference cannot be told from the chance of the rooms.

**Which change moved what** is said only where a figure shows it: the size of one confirmation and one copy, their number, and the processor time. If T's processor answer changes, `main` is replayed at points in between.

### Result on the `main` of 2027-01-01

**The verdict on T and O stands: at 100 pages T is not good enough and O is.** T fails clearly by its bytes, now in eight of eight rounds over both versions. By its processor it fails too, as the marks read it, but only just. For EB and EQ nothing was measured here.

**Bytes and truth**, 100 pages, one sender. The limit is 94 kB a second:

| Way | Round | Busiest page, kB a second | Pages past 94 | RTC kB a message | Confirmation frames a message | Missed, twice, wrongly `acknowledged` |
| --- | ----: | ------------------------: | ------------: | ---------------: | ----------------------------: | ------------------------------------: |
| T   | 40200 |                       195 |             4 |            4,282 |                         2,010 |                               0, 0, 0 |
| T   | 40201 |                       117 |             1 |            3,887 |                         1,704 |                               0, 0, 0 |
| T   | 40203 |                       193 |             4 |            4,099 |                         1,890 |                               0, 0, 0 |
| O   | 40200 |                        70 |             0 |            2,640 |                           496 |                               0, 0, 0 |
| O   | 40201 |                        45 |             0 |            2,550 |                           485 |                               0, 0, 0 |
| O   | 40203 |                        58 |             0 |            2,589 |                           494 |                               0, 0, 0 |

- **T: 168 in the mean, against 107 to 170 in the single old rounds.** So EB and EQ are not run again, by the rule as written. That rule was weak: it holds a mean of three against single rounds. No three of the five old rounds have a mean above 153, and the same three had 135.
- **O: 58 in the mean, against 56 before.** Its 70 is the highest seen at this load; the old rounds had at most 62.
- **One message ended `expired` in both ways in round 40203, and no mark counts it.** Its receiver joined 0.4 s before the send and left 2 s after it without the message, so the end is true. In the old round the same player got it 40 ms before leaving.
- **Late pairs are as before:** 13 past 3 s in rounds 40200 and 40203 and none in 40201, in both ways. Old T had 14, 13 and 0.

**Processor**, p29 by the rule, one message a second, three runs of each in turn. It carries 5,292 confirmations due in T, more than old p16, so no second page was asked for:

| Series that judges | Keeps up | Main thread, % | All threads, % | Half of the messages: ms to the last confirmation |
| ------------------ | -------: | -------------: | -------------: | ------------------------------------------------: |
| New T, p29         |   1 of 3 |      54.5-59.8 |      65.3-71.9 |                                     463, 562, 607 |
| New O, p29         |   3 of 3 |      17.2-20.0 |      21.6-24.8 |                                     204, 225, 235 |
| Old T, old p16     |   0 of 3 |      55.1-62.0 |      65.4-73.0 |                               3,810, 4,777, 6,597 |

**What moved it.** A second series of 15 runs, chosen after the first was read. It changes no mark. The second and third row take the same recording as the first, with one change of `main` taken out:

| Series on the cause     | Confirmations due | Keeps up | Main thread, % | Half of the messages: ms | 95 % of the messages: ms | Tries the connection refused |
| ----------------------- | ----------------: | -------: | -------------: | -----------------------: | -----------------------: | ---------------------------: |
| New T, p29, again       |             5,292 |   3 of 3 |      53.0-54.4 |            447, 448, 461 |              2,888-4,460 |                  8,008-8,395 |
| The same without D1481  |             5,292 |   0 of 3 |      77.4-77.9 |      6,178, 6,231, 6,418 |                    never |                90,461-93,641 |
| The same without D1451  |             5,292 |   2 of 3 |      53.6-55.1 |            462, 470, 517 |              2,992-3,527 |                  7,814-8,054 |
| New T, its busiest, p63 |             5,391 |   3 of 3 |      54.2-55.9 |            477, 481, 499 |              2,270-2,501 |                10,762-11,335 |
| Old T, old p29          |             3,045 |   0 of 3 |      35.2-36.2 |      1,354, 1,443, 1,889 |                    never |                27,920-28,589 |

"Never" means that more than one message in twenty had no last confirmation by the end.

- **D1481 (#1562, a page judges its neighbours' messages in turn) moved T's processor**, shown for p29 at one message a second. Half of the messages are done after half a second and not after six, and the main thread has 24 points less to do, 53.5 against 77.7 %.
- **The slow end stays slow.** In all six runs of new T on p29 the 95 % value is 2.9 to 5.4 s. New O's is 334 to 485 ms.
- **D1451 (#1524): at most a small gain here, which three runs cannot tell from chance.** All three runs without it were slower than all three with it, by 1 to 70 ms. But the same code differed by more between the two series. Its own measurement was with `live` values, which are not stored.
- **D1475 (#1554, an id names its sender) made one confirmation 66 bytes larger**, 1,323 to 1,389: the id stands in it twice. T's traffic is 5.2 % higher than in the same three old rounds: 3.2 points are these bytes, 1.2 points 2 % more confirmations, and 0.8 points more and slightly larger copies, 5,821 bytes against 5,790. The numbers of both can be the chance of the rooms.
- **#1574 (one random id) and D1476 (#1555): no figure here shows an effect of either**, and neither was taken out on its own.

**What speaks against it**

- **T's processor is on its mark, with no margin to either side.** Over both series new T kept up in 7 of 9 runs, on p29 in 4 of 6, and **on its own busiest page p63 in 3 of 3**. The rule judges the common page of the first series, and that says no. Had the second series been the judged one, it would say yes. So T's "no" at 100 rests on the bytes.
- **Small choices of the reader decide it too.** It takes the 45th of 90 times as the half. With the mean of the 45th and 46th, p63 would keep up in 1 of 3. As the reader first counted, the judged series would be 2 of 3.
- **The two series are not equally fast**: the same work took 54.5 to 59.8 % of the main thread in the first and 53.0 to 54.4 in the second. Old p16 in the first took about what it took in the earlier check. On a slower device than this one T would fall behind sooner.
- **The price of D1481 cannot show here.** Its decision says that on a slowed page more of a leaving player's last messages are missed, 34 of 900 in place of 2. The bench gives a page all the processor time it wants, so its zeros say nothing about that.
- **Three rounds, and other rooms than before.** That 195 and 193 lie above every old round does not show that `main` became heavier.
- **Not run again:** EB and EQ, 30 and 50 pages, all sending, other stays and higher rates. The processor figures for these, among them EB's doubt at 100 pages with the limit for a full channel and the points where T first stops, are from before D1481 and may be out of date. O kept up before D1481 as well.
- **The `main` without one change is a version that never existed.** It was used in place of the points in between that the rules name for a changed answer, since the answer did not change. Both were taken out with `git revert` in a throwaway checkout and type checked; the tests were not run there.
- All of it is one page on one machine, on the good network, and above 30 pages the bench was never compared with a browser.

Raw figures: [`main-2027-01-01.csv`](alm-edge-reliable-rtc-large-room-comparison-runs/main-2027-01-01.csv) for the six rounds and [`chromium-main-2027-01-01.csv`](alm-edge-reliable-rtc-large-room-comparison-runs/chromium-main-2027-01-01.csv) for the 24 replays. One background command reached its time limit during T's round 40203; that piece was thrown away and the round run again in full. Two further rounds of T were started by a misreading and stopped; nothing of them is used.

## The complete edge version beside T, O and M2: what is run and how it is judged

Asked by the coordinating session on 2027-01-01. **Written and committed before the first counted run.** The counted runs begin when #1626 is called frozen; its commit is then named here, and nothing of the ways or the bench is changed after that.

| Way    | Product code, all on `main` at 3393a5016                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T**  | That `main` and nothing else                                                                                                                                        |
| **O**  | With #1612 at bd3f759b4                                                                                                                                             |
| **M2** | With `claude/alm-resend-wait-trial` at afa204caa and its `m.patch`: O, whose resend goes only to who is missing, after 0.5 s and the round trip, and ends after 8 s |
| **X**  | With #1626, its setting `rtc.edgeDelivery` at its own default. The two ends own delivery, as in EB, finished as product code                                        |

- **One harness for all four:** the one of this branch. It got one option, which gives the page's `connect` the value of that setting, and it counts X's frames as copies and confirmations. Every way sends with the same arm, `today-fallback`.
- **T is not quite the T judged before.** That one held this branch's rule of one path (D1370), which `main` does not have.
- If a corrected M2 comes before its first counted run, it takes M2's place. If it comes later, it gets a part of its own.

**The code of the counted runs, set on 2027-01-02 before the first of them:**

- **X is #1626 as frozen, 4e5b622a8,** merged into that `main`. Its tests and those of its neighbours pass after the merge, 10,218.
- **M2+ takes M2's place,** as the rule above says. It is `main` with the four patches `o`, `step`, `m2` and `path-rule` of `claude/alm-resend-wait-trial` at c780d22d8, and the settings that trial gives it with a server: 0.5 s at least, 8 s at most, its end after 8 s. "M2" below means M2+. The step, which holds a first copy that finds no way, changes nothing here by that trial's reading, since the server takes such a copy.
- **M2+ holds an earlier form of O than #1612.** 37 tests of `main` fail on it, as the patch is product alone. With #1612's tests in their place all pass but six files, which name parts that only #1612 has.
- **Product sources by hash,** the first 12 places over `packages/shared`, `shared-web`, `shared-server`, `shared-graph` and the API: T bc84582ddd91, O 8951ca9f6df0, M2+ 9c905fe52182, X 8b2fbcb30860.
- **How late the pages were** was asked for by X's session, as a page that stands still moves X's end. On this bench they are not late: time there is simulated, and a slow machine makes a run longer and no page later. In Chromium the replay tells it.
- **None of the rounds is among those that X was tuned on.** That session named them.
- **Wrong `acknowledged` is told for each way and cell.**

**Runs.** 200 bytes, 90 s of sending and 32 s after it, a mean stay of 10 minutes, the whole room about one message a second unless said. All ways on the same rounds, which none of them has run before:

| Cell | Network     | Pages | Who sends             | Rounds                               |
| ---- | ----------- | ----: | --------------------- | ------------------------------------ |
| 1    | Good        |   100 | one                   | 40205 to 40207, then 40208 and 40209 |
| 2    | Good        |   100 | all, each every 100 s | 40215 to 40217                       |
| 3    | Mobile-like |    30 | all, each every 30 s  | 40015 to 40017, then 40018 and 40019 |
| 4    | Mobile-like |    30 | one                   | 40005 to 40007                       |

Round by round, and in a round the ways in an order that turns by one. First the three rounds of every cell, then the others. A void round is replaced as in stage 2.

**Chromium:** the common page of the first round of cell 1, by the rule used before (the highest sum of each way's share of its highest), all four ways in turn, three runs each, the machine otherwise idle. If that page is not among the two busiest of a way, that way's own busiest page is replayed too, and told beside it.

**Marks**

1. **Truth.** No pair missed or given twice, and no wrong `acknowledged`, in any round. A case is traced before it is held against a way.
2. **The limit:** the busiest page under 94 kB a second in every round of cells 1 and 2. Past it in every round of a cell: not good enough there. Else: on both sides.
3. **The processor:** in at least two of three replays 95 % of the confirmations due are sent in time and half of the messages have their last one within 500 ms.
4. **A way holds at 100 pages** when 1, 2 and 3 say so.
5. **Lighter:** of two ways one is lighter in a cell when its busiest page is lighter in every round, in all five where there are five, and by a tenth or more in the mean. With three rounds it is called "lighter in three rounds", since chance gives that once in four. Else they are close. RTC bytes of the whole room are told beside it in the same way.
6. Lateness is told and not judged. On mobile-like the bench has the network's delay and loss but no slow processor.
7. Where two ways hold and are close, the plan's rule for the simpler one applies. This page does not judge simplicity.

**What it cannot say:** above 30 pages the bench was never compared with a browser; the good network's rooms say nothing about bad ones at 100; one page in Chromium is one page.

### Result: the complete edge version beside T, O and M2

**O, M2+ and X hold at 100 pages on the good network, and T does not. By bytes X is the lightest of the four in every one of the 16 rounds; by processor it is not.** 64 runs in four cells and 12 replays. No round was void.

| Mark                                               | T                                        | O           | M2+         | X           |
| -------------------------------------------------- | ---------------------------------------- | ----------- | ----------- | ----------- |
| 1 Truth, all four cells                            | clean                                    | clean       | clean       | clean       |
| 2 Under 94 kB a second, one sender (five rounds)   | **past it in all five: not good enough** | in all five | in all five | in all five |
| 2 Under 94 kB a second, all sending (three rounds) | on both sides: 94.8, 73.8, 77.1          | in all      | in all      | in all      |
| 3 Processor, replays that keep up                  | **0 of 3**                               | 3 of 3      | 3 of 3      | 3 of 3      |
| **4 Holds at 100 pages**                           | **no**                                   | **yes**     | **yes**     | **yes**     |

**Truth.** 88,647 pairs were due in each way, and in every way none was missed and none given twice. **Wrong `acknowledged`: T 0, O 0, M2+ 0, X 0, in each of the four cells.** So this round did not meet T's known wrong `acknowledged`. It does not show that the fault is gone: rooms with a real browser and server found it, and this bench with its simulated time may not make it.

**The busiest page**, kB a second, by round, read as [counted before](#what-is-counted): its bytes for each message sent while it was there, of the pages there for at least half of the messages:

| Cell                                | Way | Rounds                            |  Mean | RTC kB a message, mean |
| ----------------------------------- | --- | --------------------------------- | ----: | ---------------------: |
| 1: good, 100 pages, one sender      | T   | 150.7, 170.1, 200.7, 195.9, 111.1 | 165.7 |                  3,995 |
|                                     | O   | 72.1, 62.1, 72.8, 50.4, 54.5      |  62.4 |                  2,609 |
|                                     | M2+ | 60.2, 62.1, 67.0, 46.7, 54.5      |  58.1 |                  2,607 |
|                                     | X   | 46.2, 43.8, 53.9, 35.6, 39.2      |  43.7 |                  1,901 |
| 2: good, 100 pages, all send        | T   | 94.8, 73.8, 77.1                  |  81.9 |                  3,764 |
|                                     | O   | 43.6, 40.3, 41.0                  |  41.6 |                  2,466 |
|                                     | M2+ | 43.1, 41.1, 43.0                  |  42.4 |                  2,520 |
|                                     | X   | 28.0, 28.7, 29.3                  |  28.7 |                  1,827 |
| 3: mobile-like, 30 pages, all send  | T   | 35.9, 34.8, 37.8, 33.5, 34.0      |  35.2 |                    614 |
|                                     | O   | 29.6, 27.1, 27.7, 27.5, 28.9      |  28.2 |                    511 |
|                                     | M2+ | 32.3, 31.1, 32.9, 31.4, 33.6      |  32.3 |                    590 |
|                                     | X   | 18.1, 16.9, 17.6, 19.3, 18.9      |  18.2 |                    334 |
| 4: mobile-like, 30 pages, one sends | T   | 55.9, 52.0, 64.0                  |  57.3 |                    697 |
|                                     | O   | 33.6, 29.6, 62.1                  |  41.7 |                    538 |
|                                     | M2+ | 40.9, 30.5, 48.4                  |  40.0 |                    543 |
|                                     | X   | 27.0, 22.5, 34.3                  |  27.9 |                    361 |

**Lighter, by mark 5.** The share is of the means of the busiest page. Cells 2 and 4 have three rounds, so there it reads "lighter in three rounds".

| Of two ways | Cell 1            | Cell 2            | Cell 3                | Cell 4            |
| ----------- | ----------------- | ----------------- | --------------------- | ----------------- |
| X to O      | X lighter, 0.70   | X lighter, 0.69   | X lighter, 0.64       | X lighter, 0.67   |
| X to M2+    | X lighter, 0.75   | X lighter, 0.68   | X lighter, 0.56       | X lighter, 0.70   |
| X to T      | X lighter, 0.26   | X lighter, 0.35   | X lighter, 0.52       | X lighter, 0.49   |
| M2+ to O    | close, 0.93       | close, 1.02       | **M2+ heavier, 1.15** | close, 0.96       |
| O to T      | O lighter, 0.38   | O lighter, 0.51   | O lighter, 0.80       | O lighter, 0.73   |
| M2+ to T    | M2+ lighter, 0.35 | M2+ lighter, 0.52 | close, 0.92           | M2+ lighter, 0.70 |

By the RTC bytes of the whole room every one of these answers is the same.

- **X's gain is its confirmations.** At 100 pages with one sender it sends 168 confirmation frames of 1,820 bytes a message. O sends 491, of 1,390 bytes alone or 2,920 bundled.
- **The copies are as many in all ways at 100 pages, but not on mobile-like.** Copies a message of T, O, M2+ and X: 70, 71, 85 and 81 in cell 3, and 81, 75, 77 and **95** in cell 4. X is the lightest there all the same.
- **M2+ beside O in cell 1:** two of the five rounds are the same to the byte, since nothing was resent. On mobile-like with all sending its 85 copies against 71 make it the heavier. Sooner resends are the likely reason; nothing here isolates it.

**Lateness, told and not judged**

| Figure                                                         | T                 | O                 | M2+               | X                 |
| -------------------------------------------------------------- | ----------------- | ----------------- | ----------------- | ----------------- |
| Cell 1, half of the messages `acknowledged` after, ms by round | 69-84             | 160-184           | 160-208           | 114-128           |
| Cell 2, the same                                               | 90-91             | 182-186           | 183-190           | 126-128           |
| Cell 3, the same                                               | 1,516-1,860       | 1,445-1,550       | 1,477-1,589       | 1,558-1,764       |
| Cell 4, the same                                               | 8,533 3,723 8,547 | 1,814 1,332 8,481 | 3,448 1,269 2,428 | 1,886 1,606 1,621 |
| Cells 1 and 2, pairs later than 5 s, of 68,661                 | 49                | 48                | 0                 | 0                 |
| Cells 1 and 2, the slowest pair, ms                            | 8,135             | 8,134             | 1,508             | 1,801             |
| Cell 4, `expired` of 270 messages                              | 40                | 16                | 11                | 12                |
| Of these, every player had the message                         | 29                | 6                 | 1                 | 2                 |

- **Who waits 8 s in T and O joined less than 0.6 s before the send** and was on its list. Every one of these 97 got the message over the WebSocket after 8.0 to 8.1 s. M2+ and X brought it over RTC within two seconds.
- **The `expired` ends where somebody lacked the message** are about a player who left at most 0.3 s before the send, or after it without the message. So they are true ends, and no mark counts them. In one of them, round 40207, a player left 7.9 s after the send and still lacked the message in T and O, as its second try comes after 8 s. In M2+ and X that player had it. The others are honest but too careful, as every player had the message. In cell 4 they are 29 in T, 6 in O, 1 in M2+ and 2 in X. In cell 3 only X has any, 2 of its 14. Their cause was not looked for.
- **Two messages ended open, one in T and one in M2+, both in cell 3.** Each sender left 2.2 and 2.5 s after sending, before the confirmations were in, and all had the message.
- **`acknowledged` though a player who left has no record: 15 cases**, three in each way in cell 2, two more in X, one more in T and in M2+. In each a neighbour had sent the message before the leaver's page stopped. They are probably true; no run shows the leaver's own confirmation.

**Processor**, page p75 of round 40205, the busiest page of all four ways there, so one page serves for all:

| Way | Keeps up | Main thread, % | All threads, % | Confirmations due, sent in time | Half of the messages: ms to the last confirmation | 95 %, ms      |
| --- | -------: | -------------: | -------------: | ------------------------------- | ------------------------------------------------: | ------------- |
| T   |   0 of 3 |      56.0-62.7 |      66.8-74.5 | 5,814; 5,492 to 5,557           |                                     730, 776, 861 | never         |
| O   |   3 of 3 |      19.1-21.7 |      23.5-26.7 | 6,236; all                      |                                     190, 190, 210 | 407, 431, 473 |
| M2+ |   3 of 3 |      14.2-17.3 |      18.0-21.5 | 6,346; all                      |                                     163, 164, 164 | 305, 562, 571 |
| X   |   3 of 3 |      22.1-25.9 |      26.2-30.7 | 2,891; all                      |                                     203, 222, 246 | 367, 381, 412 |

- **The confirmations due are not to be compared across ways.** T, O and M2+ send two for each player behind the page, and X one. "Keeps up" means the same for all: the time to the last confirmation of every player behind the page.
- **T's "never" is partly the replay's doing.** In two runs about 480 recorded frames of neighbours were not released at the end. Without the confirmations that were never sent, half of T's messages take 598 to 778 ms, which still does not keep up.

**X moves the checking of signatures from the sender to the relays.** Checked in round 40205:

| Page                    |      T |      O |    M2+ |     X |
| ----------------------- | -----: | -----: | -----: | ----: |
| p75, the relay replayed |     90 |     90 |     97 | 2,944 |
| p1, the only sender     | 27,729 | 27,797 | 25,215 | 8,848 |

So mark 3 was answered on a busy relay, the kind of page where X has more to do than the others; only one relay there checked more in X, 3,127. The sender's page, where the other three check about three times as much as X, was not replayed by any way. I tried it after reading the result: the replay follows messages that reach a page and cannot replay one that sends them itself. **Whether a sender's page keeps up at 100 is open for all four.**

**What speaks against it**

- **X's known weakness is not in this round: it does not recover from a slow relay.** After a relay's page was slow for 30 s, its own session counts that X recovered in 0 of 16 rounds and today's way in 1 of 16, with 83 % of pairs late against 38. Pairs of other pages lost were 168 against 4. No page on this bench is ever slow.
- **The comparison trial has since counted that case for all four ways on one machine** ([20 rounds, at 470e4995d of `claude/alm-resend-wait-trial`](https://github.com/intact-software-systems/ar-eye-hunter/blob/470e4995d/plans/active/alm-edge-reliable-rtc-joint-trial.md#the-counted-rounds-the-slowed-page-third-test)). T recovered in 15 rounds, O+ in 18, M2+ in 20 and X in none. Of about 100,200 pairs among the other pages, T lost 0, O+ 4, M2+ 0 and X 0. So the missing recovery is seen on both machines, and the 168 lost pairs on one only. T, O+ and M2+ gave 4, 6 and 13 wrong `acknowledged` about the slowed page, and X none. X wrote 16.3 rows a message at the server, T 11.8. I read that page and did not recount it. Its O+ and M2+ are the trial's own builds.
- **X is heavier for the processor of a relay than O and M2+.** On p75 it takes 22 to 26 % of the main thread, O 19 to 22 and M2+ 14 to 17. By the [mark used before](#one-busy-page-in-real-chromium-what-is-run-and-how-it-is-judged) O is lighter than X in all three runs, 0.86 in the mean, and M2+ more so. That mark is not among the seven of this round and decides nothing here.
- **X is not the quickest.** T is quicker on the good network. In cell 3 O is quicker than X in all five rounds, by 36 to 216 ms of about 1,600, and M2+ in four. In cell 4 O is quicker in two of three and M2+ in one.
- **O is already under the limit**, 72.8 at most of 94. So X's gain over O is room to spare, not a pass against a fail.
- **Above 30 pages the bench was never compared with a browser**, and no room of 100 was run on a bad network.
- **Cell 4 swings:** O goes from 29.6 to 62.1 between rounds. Three rounds are few for its means, and O and M2+ may not be told apart there.
- **The replay is one page on one machine.** The main thread's share fell from the first run to the third in every way.
- **M2+ is a trial and not product code.** It is measured with patches on `main` and holds an earlier form of O.

**What it means for shipping, as advice and not as a result.** O and X both pass where today's way fails. X needs about a third less upload than O at the busiest page. Against that stand the slowed relay, its greater work at the relays and its size: about 3,300 lines by its own page, O about 530. This round does not say that X should ship before O. The slowed relay is now counted for all four ways, as told above: there X is the only one that never recovers, and the only one that lost nothing and told nothing wrongly `acknowledged`. Two checks stay open: the sender's page in Chromium, and 100 pages on a bad network. Mark 7, the simpler of two close ways, is not reached between X and the others, since X is lighter in every cell.

**Adjustments on the way**

- M2+ took M2's place, by the rule written before.
- **The busiest page was first read over 90 s**, among pages there throughout. The recount showed that the rule counts it for each message. T in cell 2 went from 92.7, under the limit in all three rounds, to 94.8, on both sides of it. No other answer changed. The csv holds both readings.
- The lanes stopped taking new runs after 65 minutes, so that none met the time limit of a command. No run was cut off and none was repeated.
- T took 43 to 86 minutes of computing for one run of cell 4, where the others mostly took 3 to 6, and O 27 in its slow third round. Time on the bench is simulated, so no figure moves by it. Why T takes so long was not looked for.

Raw figures: [`four-ways-2027-01-02.csv`](alm-edge-reliable-rtc-large-room-comparison-runs/four-ways-2027-01-02.csv) for the 64 runs and [`chromium-four-ways-2027-01-02.csv`](alm-edge-reliable-rtc-large-room-comparison-runs/chromium-four-ways-2027-01-02.csv) for the 12 replays. One sub-agent that did not build the round counted everything again from the raw files and found the truth, the ratios and the answers as told here; its corrections are in.
