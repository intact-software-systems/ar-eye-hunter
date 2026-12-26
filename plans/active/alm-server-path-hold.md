# A switch to the server path that holds: the comparison

Slice 3 of [Adaptive ALM](alm-adaptiveness.md). A player whose uplink is full keeps losing `live` messages over `rtc`,
because each message goes out once for every neighbour. The pilots in
[the baseline's report](../../playground/alm/alm-severe-baseline.md) say that moving what has a fallback to the server, and
leaving it there for a while, brings most of the game back. This plan builds that and compares it fairly with today and
with simpler ways (D1378).

**Nothing here merges as a default before the maintainer has seen the comparison.** This page was committed before any code
and any run of the comparison. A later change to a rule below is dated and says why.

## The ways compared

| Name | What a send with a fallback does                                                                                                                   |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | Today. A `live` send goes to the server only while every next hop of it holds 64 KiB unsent                                                        |
| H    | Hold. Once any peer link holds 64 KiB unsent, all such sends go to the server for 60 s; then the links are looked at again                         |
| S    | Switch, as piloted. As H, but it returns only when every link holds under 8 KiB, and a return that fails within 10 s doubles the wait, up to 120 s |
| W    | Always over the server                                                                                                                             |
| B    | Today's circuit breaker, open for longer. Judged by its code and a test first; it is run only if it can leave `rtc`-only sends and receipts alone  |
| R    | Sending less, as the game's own choice: a reference in AR Eye Hunter only, never a rule of the platform                                            |

A send over `rtc` alone is never touched by any of them. Each way is a build of its own from the same `main` commit, in the
code quality it would ship in. No build has a switch between ways.

## What is measured

**The named measure:** the share of the `live` copies sent by the player with the full uplink that reach a player in time,
over the whole bad time, its first seconds included. In AR Eye Hunter it is the share of the director's positions that
arrive within 1 s.

**The smallest gain worth having: 10 percentage points** over A. The pilots saw 40 to 70.

**Watched beside it:** `command` copies that missed their 30 s; messages given to the application twice; messages told
`failed` that everyone had; the median and 95th percentile of age; what the other players receive from each other; the time
spent on the server path; the server's processor time and bytes.

## The conditions

Each player has a network of its own in the operating system. All its traffic, TCP and UDP together, passes one simulated
link with a rate, a delay, a loss share and a queue. So the peer links and the server path share one uplink and lose packets
on it together, as on a phone. The pilots could not do that.

| Id | Condition                                                                                             | Players      | Ways            |
| -- | ----------------------------------------------------------------------------------------------------- | ------------ | --------------- |
| C1 | One publisher's uplink holds 1.5 times one copy of what it sends                                      | 2, 3, 5, 7   | A, H, W; S at 3 |
| C2 | A relay's uplink holds 1.5 times one copy of what it sends itself; another publisher's copies pass it | 7            | A, H            |
| C3 | C1 with 2 % loss each way, and with 5 %                                                               | 3            | A, H, W         |
| C4 | C1, then the uplink is free again; watched for 150 s more                                             | 3            | A, H, S         |
| C5 | Both paths too small: the uplink holds 0.5 times one copy                                             | 3            | A, H            |
| G1 | Good network                                                                                          | 3, 7, 15, 30 | A, H, W         |
| G2 | Good network, one page's main thread stalls for 2 s every 15 s                                        | 3            | A, H            |
| E1 | AR Eye Hunter, the director's uplink at 1.0 and at 1.25 Mbit/s                                        | 3            | A, H, S, W, R   |
| L1 | The ALM lane's own cells over `rtc-with-ws-fallback`                                                  | 2, 3         | A, H            |

- Two players publish in every room, five `live` and one `command` message a second each, of about 1.2 kB of numbers that do
  not compress away. The rest receive. The uplink has 25 ms delay each way and a queue of 300 ms.
- A room of 2 to 4 is a star, 5 to 15 a tree, from 16 a mesh. Browser pages end at about 30 on this machine.
- **The range:** a result holds for the sizes it was run at. The gain is measured up to 7 players and the server's cost up to
  30. Nothing is claimed for 200; what the code says about larger rooms is stated as reading, not as a result.
- PostgreSQL in its own process, a fresh database and server for each run, and one run at a time on the machine.

## The runs and their order

- Five seeds for each condition, room size and way (D1347). All ways of one seed run in a row on one machine. Their order
  turns by one place from seed to seed, and is reversed for even seeds, so that drift of the machine does not favour one.
- Two ways are compared seed by seed. A difference is **clear** when the mean of the five differences is further from zero
  than 2.78 times their standard deviation divided by the square root of 5. Where the named measure is close or a watched
  one is clearly worse, each seed is run once more in reversed order, its two differences are averaged, and that judgement
  is final. What is still close is reported as not shown.
- A run is void only for a cause written down before its figures are read: a room that did not form, a page that crashed, or
  a machine more than 85 % busy. Void runs are listed, and run again.

## What decides

**The switch (H or S) is not taken if any of these holds:**

1. In C1 at 3 players or in E1, the gain over A is not clear, or is under 10 points.
2. In any condition the application gets a message twice, or more messages are told `failed` that everyone had, or more
   `command` copies miss their 30 s than under A, clearly.
3. On the good network (G1) `live` arrives clearly less, by more than 1 point; its median age is clearly higher, by more than
   20 ms; or the switch trips at all in a run without a stall.
4. With a stalled page (G2) `live` arrives clearly less, by more than 1 point.
5. In C2, C3 or C5 the named measure is clearly worse than under A by more than 10 points.
6. R alone comes within 10 points of the best way in E1: then the game sends less, and the platform stays as it is.

**S is taken over H** only if it is clearly better than H by at least 5 points of the named measure in C1, C4 or E1. Otherwise
the simpler H wins, whatever the pilots favoured.

**W is taken over the switch** if on the good network its server uses at most 1.25 times A's processor time for the same
messages at every size, and `live` is not clearly older by more than 20 ms. It would then be the simplest way of all. If it
costs more, it stays what it is today: the choice of an application that names `ws`.

**C2 can only narrow the claim.** Reading says that a relay forwards by a path that no way here touches. If the runs agree, the
result says that the switch does not help what others send through a weak relay.

**How simple each way is** is stated beside its figures and counts when two are close: added and removed lines of product
code, what a session remembers, constants, timers, the places touched, and the rules a reader must know to say where a
message goes.

**"None" is a possible answer,** and so is "only in these conditions".

## Adjustments seen on the way

Noted with their evidence when they show up. None is built here without its own decision.
