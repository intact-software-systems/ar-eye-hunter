# A `command` is kept while it has time: the rules of the comparison

A part of [Adaptive ALM](alm-adaptiveness.md), for weaknesses 1, 2 and 5 of
[the baseline](../../playground/alm/alm-severe-baseline.md): over `rtc` a `command` is given up while most of its 30 s are
left, and its sender is told `failed` when it arrived. **This is a trial.** It does not merge before the maintainer has seen
the comparison: ruling 4 of the plan and D1346, which keeps today's limit for ALM 1.0, are in force.

**This page was committed before any product code.** A later change is dated here and says why.

## What is known

One run of a seed says what happens and proves no size. "Poor" over `rtc`, three players, `main` at 664c41f6, one development machine,
2026-12-28. The commands of the bad minute:

| Seed                                                         | 1        | 3        |
| ------------------------------------------------------------ | -------- | -------- |
| Commands sent, and copies due                                | 118, 236 | 118, 236 |
| Copies that never arrived                                    | 6        | 8        |
| Told `failed`, 8 to 15 s after sending                       | 67       | 72       |
| of these, every player had it when the sender was told       | 43       | 48       |
| of these, the last player got it later, inside its 30 s      | 18       | 16       |
| of these, a player never got it                              | 6        | 8        |
| Tries charged                                                | 317      | 325      |
| of these, no copy left the page for any player still waiting | 117      | 149      |
| of these, a copy left for some of them only                  | 80       | 78       |

- **The cause of the charges, read in code.** The rule "a try whose copy is still queued charges nothing" exists
  (`computeALOutboundAttemptDeadline`). It holds only while _every_ copy of the _first_ try is queued
  (`readALOutboundReceiptDeadline`). So one copy that left for a healthy player makes each deadline charge the player
  whose channel is full too, and from the second try on every deadline charges, whether or not a copy left.
- **The receipts were late, not lost.** In the two runs 46 receipts missing at a false `failed` still waited in the receiver's full
  channel, 47 were under way, and for 4 the receiver's page records no more than that they came later. None failed to
  come. Their age was 0.8 to 1.0 s at the median, 10.5 to 11.4 s at the 95th percentile and 16 s at most.
- So a wait of about 8 s in all is too short for this path, and a second copy cannot make a receipt come sooner that waits in a queue.

## The ways compared

Built in this order. A later one is built only for what the earlier ones leave over, on top of B.

| Name | What the sender's page does with a receipted send over `rtc`                                                                                                                                           |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A    | Today                                                                                                                                                                                                  |
| B    | The plain correction. A deadline charges a try only if, since the last deadline, a copy left the page for a player it still waits for. No second copy is queued for a neighbour while one waits for it |
| L    | B, and after the last try has ended the page sends nothing more but goes on listening for the receipt until the message's deadline, and tells the sender then                                          |
| T    | B with a longer, fixed receipt wait: 7.5 s, the 30 s lifetime over the first copy and three tries                                                                                                      |
| P    | B with a receipt wait that follows the measured path, between 2 s and 7.5 s                                                                                                                            |

- **Not changed by any way:** the deadline, the number of tries, the receipt mode, and that a sender whose message was not confirmed is
  told so in a typed value (ruling 3). A way that tells a sender `acknowledged` when a player did not confirm is out.
- L and T move the time at which a sender learns of a true failure, from about 8 s to at most 30 s. That is a price. It is measured, and the
  maintainer's to weigh.
- With fallback, today's end of the tries is what hands a message to the server. L, T and P leave that time as it is, so they act on sends over `rtc` alone.
  For B it is an open question of the build, and the fallback rows judge it.
- P is adaptive. D262 found no gain for an adaptive retry and #1415 none for anything adaptive, so P is built only if neither L
  nor T reaches the gain below, or if both do harm that P can avoid.
- **The simpler way wins.** In the order B, L, T, P, a later way is chosen only when it is better on a named measure by at least 5 points
  of the commands, clearly, than the one before it.

## What is measured

**Named measure of the charge (B against A): `command` copies that did not reach a player within their 30 s,** of the copies due
in the bad time. **Smallest gain worth having: half of what A misses.**

**Named measure of the false word (each later way against B, and the chosen one against A): commands whose sender was told `failed` or
`expired` although every player got the message within its 30 s,** of all commands of the bad time. **Smallest gain worth having: half
of what the way it is compared with has.** In the profile the word is derived from the page's own log: the receipt's timer ran past its last try and the
receipt was not complete. The derived number of seed 1 is that of the page's own counter, 67. In the room runs the message's handle says it.

**What may not get worse.** A limit is broken when the difference is clear and larger than the figure here. A difference
beyond the figure that is not clear gets the second run of section 7 of the plan. If its interval still reaches past the figure, "no harm" is not shown,
and that is said.

| No. | What                                                                                                         | Limit                            |
| --- | ------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| 1   | A sender told `acknowledged` for a message a player did not confirm; a message handed to an app twice        | None, in any run                 |
| 2   | Share of `command` copies that arrive within 5 s; a copy that never arrives counts as late                   | 3 points                         |
| 3   | Share of `live` copies that arrive in time, all pairs; in rooms with one weak player the healthy pairs apart | 2 points; healthy pairs 5 points |
| 4   | `command` copies missed between healthy players                                                              | None that A does not have too    |
| 5   | With fallback: copies missed, and the 95th percentile of the age of a `command`                              | None missed; 500 ms              |
| 6   | On the good network: any command not `acknowledged`, and the 95th percentile of its age                      | None; 25 ms                      |
| 7   | Runs of the page's outbound work a second, and its time                                                      | 20 % more                        |
| 8   | Bytes on the peer links                                                                                      | 10 % more                        |
| 9   | Hop-ordered commands: lost, handed over out of order, or skipped as given up                                 | None that A does not have too    |

Reported beside them: tries charged with and without a copy that left, second copies received, when the sender was told, how late
the word was for a message truly lost, and the copies held at the worst moment.

## The places

| Id | Place                                                                                                | Players | Instrument | Runs of each way | Role                            |
| -- | ---------------------------------------------------------------------------------------------------- | ------- | ---------- | ---------------- | ------------------------------- |
| D1 | "Poor" over `rtc`                                                                                    | 3       | Profile    | 5 seeds          | **Decides both named measures** |
| D2 | A lossy network with stalls for every player, over `rtc`: a tree, with relays                        | 5       | Room       | 5 blocks         | Named for both; not deciding    |
| D3 | One player with a narrow path, the others healthy, over `rtc`: does one full channel hold up others? | 5       | Room       | 5 blocks         | Limits 2, 3, 4, 7, 8            |
| D4 | D3 with a hop-ordered `command` a second from the weak player and from a healthy one                 | 5       | Room       | 3 blocks         | Limit 9                         |
| H1 | Good, over `rtc`                                                                                     | 3       | Profile    | 5 seeds          | Limits 1, 3, 6                  |
| H2 | "Poor" with fallback                                                                                 | 3       | Profile    | 5 seeds          | Limit 5                         |
| H3 | "Narrow" over `rtc`, "narrow" with fallback, "mobile-like" over `rtc`                                | 3       | Profile    | 3 seeds each     | Described as a range            |
| H4 | "Poor" over `ws`                                                                                     | 3       | Profile    | 1 seed           | Shows that `ws` is untouched    |
| H5 | The ALM conformance lane, full scope, `rtc` and fallback                                             | 2 to 4  | Lane       | once             | Must pass, for the chosen way   |

- **D1 decides.** D2 is named because three players form a star: from five on the server builds a tree, and only there does a page pass on
  another's message. If D2 contradicts D1, no gain is claimed for rooms of five and more.
- "Profile" is the severe-environment profile as `main` has it. "Room" is `playground/alm/command-kept/room/`, the harness of #1415 without
  its switches: real pages, each in a network of its own in the operating system. It can cap a path, lose packets and stall. **It cannot delay
  packets,** because this kernel has no `netem`; what delay there is comes from the capped path's own queue. Its loss is drawn at random and not
  seeded, so its pairs are blocks run one after the other and share no schedule but the stalls'.
- The figures of D2 to D4 are set by a calibration of A alone, and written here before the first counted run: D2 has to show both weaknesses under A, and in D3
  the weak channel has to be full.

## The runs

- All ways are builds of one `main` commit, 664c41f6, in the quality they would ship in, with no switch between them.
- One run at a time on the machine. All ways of one seed or block run in a row, and the order turns by one place from seed to seed.
- **Clear** is as section 7 of the plan has it: the mean of the five differences is further from zero than 2.78 times their standard
  deviation divided by the square root of 5. Where a named measure is close, or a limit looks broken, each seed is run once more in
  reversed order, its two differences are averaged, and that judgement is final.
- **Void:** a run the profile refuses, a room that did not form, or a machine more than 85 % busy. The seed is then run again for all its
  ways. A page that crashes after the room has formed is a result.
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

## What the result can say

- A gain holds for the sizes and networks it was run on. Nothing is claimed for a real phone.
- If B does not halve what A misses, that is the result, and D1346 stands with better figures.
- If no way halves the false word without breaking a limit, that is the result.

**Database writes outside AppInbox: none planned.** The page's own stores are in the browser. The outbound code is shared with the WebSocket server, so the
build shows that the server writes no row more or oftener; if it would, the work stops and the orchestrator is told.
