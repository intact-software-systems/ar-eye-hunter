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
- **T is `main` in all that it runs.** Apart from that rule only the test harness was added.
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
- **A probe "I have sent through N" was not built.** It has to name the same audience and travel the same way as a message, so in a room where each page sends now and then it would cost nearly a second first copy for each message. That is calculated and not run. With the slow confirmation at 2 s one pair of 25,386 in the good rounds came later than 3 s.

### What came out of tuning

**E's waits:** first and least wait of 1 or 0.5 s, one or two resends. On the good network they give the same results within a few frames. Chosen: 0.5 s and one resend, because the server then takes over after about 1.5 s, and behind a closed link that keeps a pair within 3 s.
**EQ's slow confirmation**, the median over rounds 30100, 30101 (7 pages), 30150 (15) and 30610 (50 pages, one sender, one message a second):

| Slow confirmation                                               |     E (50 ms) |          1 s |            2 s |               5 s |
| --------------------------------------------------------------- | ------------: | -----------: | -------------: | ----------------: |
| Confirmation frames a message, 7 / 15 / 50 pages                | 10 / 36 / 165 | 5 / 19 / 108 |    3 / 14 / 69 |        1 / 7 / 31 |
| Pairs later than 3 s, 7 / 15 / 50                               |     0 / 0 / 0 |    0 / 0 / 0 | 0 / 0.02 % / 0 | 1.0 / 0.6 / 0.2 % |
| Told undelivered though all had it, since one left, 7 / 15 / 50 |     0 / 0 / 0 |  11 / 15 / 4 |    28 / 31 / 4 |      58 / 73 / 16 |

**Chosen: 2 s.** 5 s breaks the 3 s limit, since a repair by the timer then comes too late. 1 s gives fewer wrong ends and saves less.

## The figures of the tuning rounds

**They judge nothing: one round each, and above 30 pages never compared with a browser.** In all of them no pair was missed, nothing was given twice and nothing was wrongly told `acknowledged`, on the good, the mobile-like and the poor network and with a link closed for 60 s. [All rounds](alm-edge-reliable-rtc-large-room-comparison-runs/stage-1.csv).

| 100 pages, all sending, a mean stay of 10 minutes (round 30310) |      T |      O |     E |    EQ |
| --------------------------------------------------------------- | -----: | -----: | ----: | ----: |
| Confirmation frames a message                                   |  1,752 |    496 |   375 |   519 |
| RTC kB a message                                                |  3,764 |  2,471 | 2,104 | 2,786 |
| Busiest page, kB a second at one message a second; limit 94     |   69.5 |   37.7 |  34.0 |  44.6 |
| Pairs later than 3 s                                            | 0.09 % | 0.09 % |     0 |     0 |

| 50 pages, one sends every second (round 30610) |      T |      O |    E |   EQ |
| ---------------------------------------------- | -----: | -----: | ---: | ---: |
| Confirmation frames a message                  |    680 |    226 |  165 |   69 |
| RTC kB a message                               |  1,358 |    896 |  705 |  545 |
| Busiest page, kB a second; limit 94            |   82.4 |   35.6 | 52.0 | 30.3 |
| Pairs later than 3 s                           | 0.14 % | 0.14 % |    0 |    0 |

- **EQ helps where one page sends often, and costs more than E where many pages send seldom.** At 100 pages with all sending it has 519 confirmation frames a message against 375. Its held confirmation answers several senders at once, and such a frame has to go to each of them.
- **EQ tells more messages undelivered** because a page left before it confirmed: 29 of 101 at 100 pages, and none with E or T. That is the price of the wait.
- **E can say `expired` where T says `acknowledged`.** In round 30100 that were 10 messages against 4. Each had a page in its list that had left 36 to 110 ms before the send and never got it. T takes the list a little later, or lets the server take who is there. E's word is the truer one, and this is no fault of T's delivery.

## What each way costs

|                       | T                                                               | O over T                                                                          | E                                                                                                   | EQ over E                           |
| --------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Lines                 |                                                                 | 534 added and 159 taken away in `packages/shared`, bundling and one step together | about 790 in the trial, comments included, some 100 of them for the relay cache that E does not use | 265 added, 50 taken away            |
| State at the sender   | one receipt row a message                                       | the same                                                                          | one entry in memory a message, three numbers a recipient                                            | when each asker was answered        |
| State at a relay      | up to six rows a message, and a receipt of its own with a timer | the same, one row for a frame                                                     | none                                                                                                | none                                |
| State at a receiver   | its record of the message                                       | the same                                                                          | the ranges of each sender, for 60 s after the last message                                          | two positions and one time a sender |
| Timers                | one for each receipt, at the sender and each relay              | the same                                                                          | one task on the page's shared engine                                                                | the same                            |
| Kinds of confirmation | `accepted`, `delivered`, `subtree-complete`                     | and the bundle                                                                    | one                                                                                                 | the same one                        |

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
