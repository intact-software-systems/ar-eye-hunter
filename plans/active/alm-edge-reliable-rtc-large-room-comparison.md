# Which way of reliable delivery holds in rooms of 30, 50, 100 and 200?

The comparison in large rooms of [the search for the best way](alm-edge-reliable-rtc.md#the-search-for-the-best-way-proposed). The maintainer was asked on 2026-12-28 "Shall I prepare and run the large-room comparison, for measurement only?" and answered "Run the comparison".
A fourth way was added the same day ("Add it to the comparison"). **Measurement only.** No product code changes, nothing here is approved to ship, and no pull request belongs to it.

**Status: stage 1 is running.** The ways are built and tuned; the runs at 200 pages are not in yet. These rounds judge nothing. Stage 2, the judging runs, waits for a go.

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

**They judge nothing: one round each, and above 30 pages never compared with a browser.** 58 runs, [each in the raw figures](alm-edge-reliable-rtc-large-room-comparison-runs/stage-1.csv); the runs before a mend of the code were set aside.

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

### Joining confirmations at the relays, for E

**Not built; by calculation it matters with one sender at 100 pages.** There 47 of the 69 kB of E's busiest page are 29 confirmation frames for each message. If a relay joined those that leave over one link within 25 ms, as O does, about 2 frames would stay. At about 0.33 kB for each further confirmation, as O's frames need, the page would send about 35 kB in place of 69, less than O.
Over the whole room 53 % of the frames would go; at 30 and 50 pages 39 and 35 %. **It needs new code at the relay**, which today forwards such a send unread. It keeps no state beyond the 25 ms. So it is a variant of its own and a question for the coordinating session.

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
