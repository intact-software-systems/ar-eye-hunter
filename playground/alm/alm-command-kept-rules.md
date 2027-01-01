# A `command` is kept while it has time: the rules of the comparison

A part of [Adaptive ALM](../../plans/active/alm-adaptiveness.md), for weaknesses 1, 2 and 5 of
[the baseline](alm-severe-baseline.md): over `rtc` a `command` is given up while most of its 30 s are
left, and its sender is told `failed` when it arrived. **This is a trial.** It does not merge before the maintainer has seen
the comparison: ruling 4 of the plan and D1346, which keeps today's limit for ALM 1.0, are in force.

**The trial has ended** (added on 2026-12-31): by these rules B does not pass, and [D1446](../../docs/decisions/alm/d1446.md) stopped it. [The report](alm-command-kept-trial.md). The rules below are as they stood at `9b3610794`, but for their links. L, T, P and H5 were never run.

**This page was committed before any product code.** A later change is dated here and says why.

- 2026-12-28, before any product code: an independent review found a counting fault in the reader (it dropped charges that a receipt followed: 317 for
  seed 1, where 360 is right), harm that no limit saw, limits that the instruments could not judge, and two thresholds for one choice. The tables, B's window, the limits, the
  void rule and place H4 are corrected.
- 2026-12-28, before any product code and any counted run, at the orchestrator's request: 18 pairs in place of 5 at D1, a number that is not changed later, and D2 must agree
  with D1 where it was only named beside it.
- 2026-12-28, after B was built and reviewed, before any counted run: B's limits are stated. Limit 1 leaves hop-ordered messages to limit 9, because a calibration of A had two that
  were `acknowledged` after the receiver had given their gap up.

## What is known

"Poor" over `rtc`, three players, `main` at 664c41f6, one development machine, 2026-12-28, one run of each seed. The commands of
the bad minute:

| Seed                                                                        | 1        | 2        | 3        | 4        | 5        |
| --------------------------------------------------------------------------- | -------- | -------- | -------- | -------- | -------- |
| Commands sent; copies due                                                   | 118; 236 | 118; 236 | 118; 236 | 118; 236 | 118; 236 |
| Copies missed                                                               | 6        | 14       | 8        | 10       | 27       |
| Copies that arrived within 5 s                                              | 133      | 132      | 151      | 115      | 115      |
| Told `failed`                                                               | 67       | 78       | 72       | 56       | 61       |
| of these, every player had it when the sender was told                      | 43       | 48       | 48       | 28       | 18       |
| of these, the last player got it later, inside its 30 s                     | 18       | 16       | 16       | 18       | 16       |
| of these, a player missed it                                                | 6        | 14       | 8        | 10       | 27       |
| Tries charged                                                               | 360      | 369      | 365      | 297      | 317      |
| of these, no copy had left for any player still owed, since the last charge | 128      | 162      | 159      | 98       | 116      |
| of these, a copy had left for some of them only                             | 80       | 72       | 76       | 85       | 91       |

- **Both weaknesses show in every seed.** In all, 269 of 590 commands (46 %) were told `failed` although every player got them in time, and 65 of
  1,180 copies were missed. Of 1,708 tries charged, 39 % had no copy behind them for any player still owed, and 24 % only for some of them.
- **How many pairs it takes.** The copies missed lie between 6 and 27, a standard deviation of 8.4 around a mean of 13. Simulated with that spread, a way that
  truly halves them comes out clear in 18 % of comparisons with 5 pairs, 52 % with 10 and 84 % with 18; one that leaves a quarter in 96 % with 10. So the deciding
  place gets 18 pairs. Seed 2 ran twice and missed 14 both times, a hint that much of the spread is the seed's.

- **The cause of the charges, read in code.** The rule "a try whose copy is still queued charges nothing" exists
  (`computeALOutboundAttemptDeadline`). It holds only while _every_ copy of the _first_ try is queued
  (`readALOutboundReceiptDeadline`). So one copy that left for a healthy player makes each deadline charge the player
  whose channel is full too, and from the second try on every deadline charges, whether or not a copy left.
- **The receipts were late, not lost.** When a sender was told a false `failed`, 208 receipts were missing: 106 still waited in the receiver's
  full channel, 88 were under way, and 14 came later from the page that does not record when they left. None was lost. A receipt came
  0.7 to 1.0 s after the message at the median, 10.5 to 13.5 s at the 95th percentile and 24 s at most.
- So a wait of about 8 s in all is too short for this path. A receipt that waits in a queue does not come sooner for a second copy.

## The ways compared

Built in this order. A later one is built only for what the earlier ones leave over, on top of B.

| Name | What the sender's page does with a receipted send over `rtc`                                                                                                                                                                                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | Today                                                                                                                                                                                                                                                                                                                       |
| B    | The plain correction. The wait for a player's receipt runs from the moment a copy left the page for that player. A deadline charges a try only when such a wait has run out. No second copy is queued for a neighbour while one waits for it, and the message is not given up while a copy waits for a player it still owes |
| L    | B, and after the last try has ended the page sends nothing more but goes on listening for the receipt until the message's deadline, and tells the sender then, without being asked                                                                                                                                          |
| T    | B with a longer, fixed receipt wait: 7.5 s, the 30 s lifetime over the first copy and three tries                                                                                                                                                                                                                           |
| P    | B with a receipt wait that follows the measured path, between 2 s and 7.5 s                                                                                                                                                                                                                                                 |

- "Left the page" means handed to the browser's channel, which can hold up to 64 KiB before the network takes it. The page cannot see further.
- **Not changed by any way:** the deadline, the number of tries, the receipt mode, and that a sender whose message was not confirmed is
  told so in a typed value (ruling 3).
- L and T move the time at which a sender learns of a true failure, from about 8 s to at most 30 s. That is a price. It is measured, and the
  maintainer's to weigh.
- With fallback, today's end of the tries is what hands a message to the server. L, T and P leave that time as it is, so they act on sends over `rtc` alone.
  For B it is an open question of the build, and the fallback rows judge it.
- P is adaptive. D262 found no gain for an adaptive retry and #1415 none for anything adaptive, so P is built only if neither L
  nor T reaches the gain below, or if both do harm that P can avoid.

**Limits of B as built, stated before its first counted run:**

- It acts on a page's own `receiver` and `leader` sends over `rtc`, and only for a channel that is open and full. A closed channel, a neighbour the
  layout has replaced, `hop` and `subtree` receipts and the copies a relay passes on keep today's rule (D1359, D1387).
- The three tries stay the message's, not each player's. A silent player can spend them before another's copy leaves, and that copy then gets no second one.
- B itself can move the word on a true failure from about 8 s to the deadline, for a message that a full channel kept. A copy that leaves in the last 2 s before the
  deadline can end without an event; reading the handle or waiting for it still says `expired`, as today when every copy is held.

## What is measured

**Named measure of the charge (B against A): `command` copies that did not reach a player within their 30 s,** of the copies due
in the bad time. **Smallest gain worth having: half of what A misses.**

**Named measure of the false word (L, T and P, each against B): commands whose sender was told `failed` or `expired` although every
player got the message within its 30 s,** of all commands of the bad time. **Smallest gain worth having: half of what B has.** In the
profile the word is derived from the page's own log: the receipt's timer ran past its last try and the receipt was not complete by then. For seed 1
that gives 67, which is the page's own counter. In the room runs the message's handle says it.

- A command that the page refused to take counts as sent, and its copies as missed.
- **The simpler way wins.** Of the ways that reach their gain and break no limit, the first of B, L, T, P is chosen, unless a later one has at least 5 points of
  the commands fewer false words, clearly.

**What may not get worse, at every place.** Against A:

| No. | What                                                                                                                                      | Limit                                            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 1   | A sender told `acknowledged` for a message that a player did not get (a hop-ordered one counts under 9); a message handed to an app twice | None, in any run                                 |
| 2   | Share of `command` copies that arrive within 5 s; one that never arrives counts as late                                                   | 3 points                                         |
| 3   | Share of `live` copies that arrive in time; where one player is weak, the healthy pairs apart                                             | 2 points; healthy pairs 5 points                 |
| 4   | `command` copies missed between healthy players, or on the good network, or with fallback                                                 | No more than A in all runs of the place together |
| 5   | Commands the page refused to take                                                                                                         | No more than A in all runs of the place together |
| 6   | On the good network: commands not `acknowledged`                                                                                          | None                                             |
| 7   | Runs of the page's outbound work a second, and its time                                                                                   | 20 % more                                        |
| 8   | Bytes on the peer links                                                                                                                   | 10 % more                                        |
| 9   | Hop-ordered commands: missed, told `acknowledged` though missed, handed over out of order, or skipped as given up                         | No more than A in all runs of the place together |
| 10  | Over `ws`: copies missed, and second copies sent by the server                                                                            | No more than A's highest run                     |

- Limits given as a count are plain counts. The others are broken when the difference is clear and larger than the figure.
- A difference beyond the figure that is not clear gets the second run of section 7 of the plan, except at D1 and D2. If the interval then still reaches past the figure,
  "no harm" is **not shown**. A way with a harm not shown is not proposed for merging: it goes to the maintainer as open, with the interval.

Reported beside them: tries charged with and without a copy that left, second copies received, when the sender was told, how late
the word was for a message truly missed, the 95th percentile of the age, and the copies held at the worst moment.

## The places

| Id | Place                                                                                                | Players | Instrument | Runs of each way                                   | Role                            |
| -- | ---------------------------------------------------------------------------------------------------- | ------- | ---------- | -------------------------------------------------- | ------------------------------- |
| D1 | "Poor" over `rtc`                                                                                    | 3       | Profile    | 18 seeds for A and B, the first 10 for a later way | **Decides both named measures** |
| D2 | A lossy network with stalls for every player, over `rtc`: a tree, with relays                        | 5       | Room       | 10 blocks                                          | **Must agree with D1**          |
| D3 | One player with a narrow path, the others healthy, over `rtc`: does one full channel hold up others? | 5       | Room       | 5 blocks                                           | Limits                          |
| D4 | D3 with a hop-ordered `command` a second from the weak player and from a healthy one                 | 5       | Room       | 3 blocks                                           | Limit 9                         |
| H1 | Good, over `rtc`                                                                                     | 3       | Profile    | 5 seeds                                            | Limits                          |
| H2 | "Poor" with fallback                                                                                 | 3       | Profile    | 5 seeds                                            | Limits                          |
| H3 | "Narrow" over `rtc`, "narrow" with fallback, "mobile-like" over `rtc`                                | 3       | Profile    | 3 seeds each                                       | Described as a range            |
| H4 | "Narrow" over `ws`, whose server shares the code                                                     | 3       | Profile    | 3 seeds                                            | Limit 10                        |
| H5 | The ALM conformance lane, full scope, `rtc` and fallback                                             | 2 to 4  | Lane       | once                                               | Must pass, for the chosen way   |

- **D1 decides, and D2 must agree.** Three players form a star; from five on the server builds a tree, and only there does a page pass on another's message. A
  way passes only if at D2 the mean difference of its named measure favours it too, and nothing is clearly worse there, at any size. Otherwise it does not pass, whatever D1 says.
- **The number of pairs is fixed.** None is added at D1 or D2 after a figure is seen, and the second run of section 7 is not used there.
- "Profile" is the severe-environment profile as `main` has it. "Room" is [`playground/alm/command-kept/room/`](https://github.com/intact-software-systems/ar-eye-hunter/tree/9b3610794/playground/alm/command-kept/room), the harness of #1415 without
  its switches: real pages, each in a network of its own in the operating system. It can cap a path, lose packets and stall. **It cannot delay
  packets,** because this kernel has no `netem`; what delay there is comes from the capped path's own queue. Its loss is drawn at random and not
  seeded, so its pairs are blocks run one after the other and share no schedule but the stalls'.
- **The figures of D2 to D4, fixed on 2026-12-28 before the first counted run,** from calibrations of A, which are not counted. In each, every sender offers five `live` and one
  `command` a second, each of 256 bytes of random letters. 10 s settled, 60 s bad, then 31 s, so that every command ends. The server is on PostgreSQL and
  re-plans a layout at its default age of 15 s.
  - D2: three senders. Every player's whole path carries 30 kB/s each way, holds 1 s of traffic, loses 5 % of the packets and passes nothing in the stalls of "poor". One run of A missed 103 of
    720 `command` copies and told 87 of 180 senders a false `failed`. Without the cap it missed none, since lost packets are repaired quickly where nothing is delayed.
  - D3: three senders, one of them the weak player, whose path carries 8 kB/s and loses nothing. One run of A missed 144 of 360 copies to or from the weak player and 38 of 360 between the healthy ones.
  - D4: two senders, one of them the weak player, each with an ordered `command` a second beside the others.
- **One run in a row for all places:** the places take turns, so that a slow change of the machine falls on all of them. For A and B the order within a pair changes from seed to seed.

## The runs

- All ways are builds of one `main` commit, 664c41f6, in the quality they would ship in, with no switch between them.
- One run at a time on the machine. All ways of one seed or block run in a row, and the order turns from seed to seed.
- **Clear** is as section 7 of the plan has it: the mean of the five differences is further from zero than 2.78 times their standard
  deviation divided by the square root of 5. For another number of pairs the factor is that of its own 95 % interval. At the other places, where a limit looks broken, each seed is run once more in
  reversed order, its two differences are averaged, and that judgement is final.
- **Void:** a run the profile refuses, a room that did not form, or a disturbance from outside the run. The seed is then run again for all its
  ways. A page that crashes after the room has formed is a result, and so is a processor that a way itself keeps more than 85 % busy: the share is given for each way.
  Voids are listed for each way.
- The runs above and the calibrations are not counted. A is run again beside the others.
- The machine is a container with 4 processors (Intel Xeon, 2.1 GHz). The browser is Chromium 1243, and not the 1254 that the repository's
  Playwright names. It is the same for every way.

## What the build has to answer

1. What holds the copy meanwhile, and how much memory it can take.
2. What keeps one full channel from holding up the others, now that a copy can wait 30 s and not 8 s. #1415 found that a page's outbound work
   is full at about 1,300 tries a second and that a held copy asks for 20 a second.
3. What a relay does with a copy it holds for another's message.
4. What changes for the hand-over to the server with fallback.
5. For 2 to 200 players, what was run and what is only calculated.

6. Whether a sender can be told of a true failure before the deadline in a case where it is certain, for L and T.

## What the result can say

- A gain holds for the sizes and networks it was run on. Nothing is claimed for a real phone.
- If B does not halve what A misses, that is the result, and D1346 stands with better figures.
- If no way halves the false word without breaking a limit, that is the result.

**Database writes outside AppInbox: none planned.** The page's own stores are in the browser. The outbound code is shared with the WebSocket server, so the
build shows that the server writes no row more or oftener; if it would, the work stops and the orchestrator is told.
