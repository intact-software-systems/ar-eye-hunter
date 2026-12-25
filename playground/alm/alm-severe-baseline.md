# How ALM behaves on a bad network: the baseline

The first full run of the severe-environment profile (#1358), on 2026-12-25. It measures ALM as it is today and changes
nothing. The maintainer decides on slice 3 of the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md) with it
(D1356).

## In short

1. **On a mobile-like network ALM holds.** No `command` was lost in 30 runs, and 89 to 98% of `live` arrived.
2. **On a poor network over `rtc` alone it does not.** 7 to 15% of `live` arrived, 4 to 10% of the `command` copies were
   lost, and about half of the commands ran out of retries at the sender, although most of those had reached everyone.
   Over `ws`, and with fallback to `ws`, no `command` was lost there.
3. **Where a connection carries less than it is given, most `live` arrives too late or not at all:** 8 to 33% arrived.
4. **On that narrow network over `ws` the server sends second copies into a connection that is already full.**
5. **After a network that is too slow for 150 s, every page has given up.** One that only receives stays away until
   something on it asks for the connection.
6. **Nothing here shows that ALM needs behaviour that adapts.** Retries, second copies and coming back look like plain
   corrections. `live` on a connection that is too full is open: a plain correction is to be tried first. These are
   judgements; no correction was tried except #1379's, twice.
7. **A gap of the instrument, not a pass:** all 300 lane cells passed, but none began a send during a stall. Receipts,
   ordering, carrier hand-over and rejoin after a reload have not been tested against stalls.
8. **No game of this repository sends `live` or `command` messages of ALM over `rtc`** (read in their code). What is
   worst here is met today by an app built on those channels, and not by the four games.

## What a player would notice, worst first

The order and the costs are judgement. "Small" is one place and its tests, "medium" is several places. Every correction
changes what the product does, so each needs the maintainer's ruling and a comparison against this baseline.

| What the player notices                                            | Who meets it today                                     | Smallest correction                                                                                        | Cost                                              | Weakness |
| ------------------------------------------------------------------ | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------- |
| The network is back, but the room does not come back by itself     | A page that only receives; the games as listed in 7    | #1379 for AR Eye Hunter and Relic Hunters. For every app: a visible page goes on trying, slowly            | #1379 is written; for every app small to medium   | 7        |
| Others freeze or jump most of the time on a poor or a full network | Apps that use `live` channels, with fallback as well   | Hold a `live` message back while more waits than leaves within its lifetime, on the page and on the server | Small on the page, medium with the server         | 4        |
| An action is lost, or is reported as failed although it happened   | Apps that send `command` over `rtc` alone              | Do not charge a try for a copy that never left. Until then: send with fallback, which lost none            | Small, but it reopens D1346. #1373 may replace it | 1, 2, 5  |
| An action comes too late on a narrow connection                    | Apps that send large `command` messages over `ws`      | The server sends no second copy while the first still waits                                                | Medium: the server does not look at what waits    | 6        |
| Others stand still for some seconds after a stall                  | Apps that use `live` over `rtc`, with fallback as well | None can be named: the cause is not known. First one run with the browser's transport log                  | Small, and it only measures                       | 3        |

- **What the games use, from reading:** all four send movement on Rallar's realtime lanes, which are `rtc` channels
  without order or resends. Relic Hunters sends its `command` messages over `ws`; Dropworks and Grumpy Town send their
  control messages over `ws` without receipts. This profile measured none of the realtime lanes.

## Other open work this touches

Named, not decided:

- **#1373 (draft)** plans reliable delivery over `rtc` that the two ends own (D1340). It is about the retries and receipts of
  weaknesses 1, 2 and 5, so a correction there may be replaced by it.
- **#1374 compresses every WebSocket of API-v1, and was merged into `main` after the commit measured here.** The profile
  fills its messages with one repeated letter. By a calculation with zlib a message of 3,900 bytes then takes about 0.1 kB.
  So on today's `main` "narrow" over `ws` would no longer be narrow, and **the `ws` figures of weaknesses 4 and 6 hold only
  without compression.** Real messages shrink too, by less. Before the profile runs again its filler must be one that does
  not compress; the plan now says so.
- **#1379 (draft)** gives AR Eye Hunter and Relic Hunters 15 minutes of tries; see 7.

## What was run

- 90 runs, all recorded, none refused: five conditions over three carriers with seeds 1 to 5, and "mobile-like" once
  more. Each record's condition, carrier, seed, repeat, commit and database were checked against what its job was asked for.
- Commit 9da1c8327, on PostgreSQL. A branch that pointed at that commit pinned both starts, since `main` moved meanwhile.
- GitHub runs 51801966296 (all) and 51801975915 (mobile-like again): 9.5 runner-hours. Two starts before them were
  cancelled after about 0.8 runner-hours, because the workflow's unquoted default seeds were read as the number 12345.
  Nothing of them is used.
- Every figure is in [the summary](alm-severe-baseline-summary.md). The run files stay on GitHub for 30 days.
- A figure below is the lowest and highest of five seeds in the bad phase, unless it says otherwise. "Mobile-like" has ten
  runs for each carrier. Two publishers send five `live` and one `command` message a second to a room of three.

| Condition             | Delay each way | Stalls                       | Datagrams lost | Other                                            |
| --------------------- | -------------- | ---------------------------- | -------------- | ------------------------------------------------ |
| Good                  | none           | none                         | none           |                                                  |
| Mobile-like, 150 s    | 40 to 150 ms   | 0.5 to 2 s, about every 30 s | 2%             |                                                  |
| Poor, 60 s            | 100 to 400 ms  | 1 to 5 s, about every 15 s   | 5%             |                                                  |
| Narrow, 60 s          | 50 ms          | none                         | none           | 240 kbit/s a connection, messages of 3,900 bytes |
| Past the limit, 150 s | 651 ms         | none                         | none           | over the connection limit of 868 ms round trip   |

## Each weakness

**How to read the causes.** _Counted_ is from the 90 records. _Seen in code_ and _seen in a log_ were read; each log is one
run on a development machine, not a run of this baseline. _Inferred_ fits the figures and was not shown. Every
_judgement_ is an opinion that rests on what stands above it.

### 1. `command` copies lost on a poor network over `rtc`

| Condition         | `ws`                   | `rtc`                                   | `rtc-with-ws-fallback` |
| ----------------- | ---------------------- | --------------------------------------- | ---------------------- |
| Good, mobile-like | 0                      | 0                                       | 0                      |
| Poor              | 0                      | **10, 16, 17, 15 and 23 of 236 to 240** | 0                      |
| Narrow            | 22 to 23 of 240, see 6 | 0                                       | 0                      |

- **Seen in one log:** the channel to the recipient was full (64 KiB unsent), each copy
  held back was charged as a try, and the message ended after 8 to 10 s of its 30 s. No copy had left the page for that
  recipient. **Counted here:** every lost copy left no trace at its receiver.
- **Inferred:** that the lost copies of this baseline have that cause.
- **Judgement: a plain correction,** since the log shows tries spent on nothing. Do not charge a try for a copy that never left. D1346 kept the limit for ALM 1.0.

### 2. Messages reported failed that had arrived

- Poor over `rtc`: 55 to 77 of about 120 commands ran out of retries. **At least 70 to 87% of those had reached both other
  players.** With fallback it was 0 or 1 message a run.
- Everywhere else 0, except 2 messages in one narrow run over `rtc`. The trial before the baseline had 25 there, so that
  condition can vary more than these five runs show.
- **Seen in code:** the sender ends a message when its receipt waits run out, and over `rtc` alone it then reports `failed`.
- **Inferred:** the receipts wait in the same full channel as the messages.
- **Judgement: a plain correction in part.** That of 1 would remove some of it. How much is not measured.

### 3. `live` lost in stalls and just after them

Share of the copies that did not arrive, by when they were sent; all runs of a carrier together:

| Condition                | Sent                   | `ws`   | `rtc`   | `rtc-with-ws-fallback` |
| ------------------------ | ---------------------- | ------ | ------- | ---------------------- |
| Mobile-like (first five) | in a stall             | 82%    | 100%    | 100%                   |
|                          | within 3.5 s after one | **0%** | **40%** | **43%**                |
|                          | at another time        | 1%     | 1%      | 1%                     |
| Poor                     | in a stall             | 98%    | 100%    | 100%                   |
|                          | within 3.5 s after one | 4%     | 100%    | 52%                    |
|                          | at another time        | 7%     | 82%     | 53%                    |

- **Seen in code:** a `live` message lives 1 s, so most of what is sent in a longer stall cannot arrive in time whatever ALM does.
- **Counted:** what stands out is the time after a stall. Over `ws` nothing more is lost on "mobile-like"; over `rtc` the
  losses go on.
- **Inferred:** the browser's own retransmission timer has grown during the stall, and its one ordered channel holds
  everything behind the first missing piece. No log of the browser's transport was read.
- **Judgement: open.** The cause decides, and it may lie in the browser and not in ALM.

### 4. `live` that is too old fills the queue it shares

| `live` arrived        | `ws`        | `rtc`        | `rtc-with-ws-fallback` |
| --------------------- | ----------- | ------------ | ---------------------- |
| Good                  | 100%        | 100%         | 100%                   |
| Mobile-like, ten runs | 95 to 98%   | 90 to 95%    | 89 to 94%              |
| Poor                  | 71 to 87%   | **7 to 15%** | 32 to 42%              |
| Narrow                | **8 to 9%** | **9 to 12%** | 25 to 33%              |

- On "poor" over `rtc` most of the loss, 3,019 of 4,961 copies, lies outside the stalls and the seconds after them.
- On "narrow" the page that only receives is offered about twice what its `ws` connection carries, and the publishers' own
  just over what theirs do. Capacity alone would therefore cost about a quarter of the `live` copies, by rough
  calculation. About 92% did not arrive in time.
- **Seen in one log:** `live`, `command`, resends and receipts share one ordered channel over `rtc`; on "poor" it filled in
  5 to 6 s and stayed full.
- **Seen in code: the fixed tools that exist were on, and act too late to help.**
  - The profile's `live` channel keeps only its newest value (`retainNewest: 1`) and hands over at most every 100 ms. It
    publishes every 200 ms, so each value is handed over before a newer one could replace it.
  - A value is held back only when 64 KiB wait unsent in an `rtc` channel, or 256 KiB on a page's `ws` connection. At
    240 kbit/s that is 2.2 s and 8.7 s of waiting, for a message that lives 1 s.
  - The age is checked just before a value is handed to the browser or the server's socket. After that nothing takes it
    back. The server does not look at how much waits on a connection at all.
- **Inferred:** a queue longer than the 1 s lifetime makes nearly every message behind it arrive expired.
- **Would a plain rule remove most of it?** The rule: a `live` value that can no longer arrive in time, or that a newer one
  replaces, takes no queue space. It fits what the code shows, and on "narrow" only about a quarter has to be lost.
  Not known: how much `command`, resends and receipts fill the queue by themselves, and how much on "poor" is the
  browser slowing down after losses.
- **Judgement: open: a plain correction is to be tried first.** One form is a fixed, much lower limit for `live` alone.

### 5. Retries charged for copies that never left the page

- Retries charged by the senders for about 120 commands: poor over `rtc` 261 to 307, with fallback 70 to 84, over `ws` 5 to
  28. Narrow over `rtc` 179 to 222.
- **Seen in one log:** it happens. **Not known:** how many of the tries counted here had no copy behind them. The record cannot
  tell.
- **Judgement: a plain correction,** the one of 1.

### 6. The server's second copies into a full connection

- Narrow over `ws`: for 120 commands the server published 287 to 299 messages again, 311 to 331 copies. On every other
  condition it was at most 7 messages.
- The page that only receives got 187 to 198 second copies. At 3,900 bytes that is 0.7 to 0.8 MB, against 1.8 MB its
  connection carries in the minute: **about 40%, by calculation, if all came within the minute.**
- That page also lost 22 to 23 of its 120 commands, all because they arrived after 30 s. The other two players lost none.
- **Counted:** the copies and the expired commands. **Inferred:** without those copies the commands would arrive in time.
- **Judgement: a plain correction,** such as waiting for the first copy to leave before sending a second. It rests on the
  count alone.

### 7. Pages that give up

- Past the limit every page of all 15 runs gave up by itself, 13 to 30 s before the network returned. With the profile's
  press of reconnect the room was online 1 to 3 s after the return and back to normal after 2 to 7 s.
- **Without that press** (two runs on a development machine, one over `rtc` and one over `ws`, one schedule): the two players
  who send were back after 0.9 to 2.0 s, because their next message reconnected them. **The player who only receives was not
  back after 172 s.**
- **The games, from reading:** AR Eye Hunter, Relic Hunters and Grumpy Town make six attempts and then show the player a way
  to reconnect. Dropworks goes on trying every 1.5 s.
- **What is written:** the API reference says a visible page gets its rooms back "on its next connection". D1165 rules that
  Rallar does not reconnect a page its user had hidden. No text was found that says a visible page which stopped trying stays away.
- **#1379, not merged when this was written, changes this point** for AR Eye Hunter and Relic Hunters: 15 minutes of tries in
  place of six. In the same two runs with its code the page that only receives was back after 1.6 and 2.1 s.
- **Judgement: a plain correction.** It rests on the two runs without the press and the two with #1379's code.

### What did not fail

- No page lost its connection on "mobile-like", "poor" or "narrow". On "poor" over `rtc` the room still counted as online
  in only 68 to 87% of the seconds, since no `command` got through in time in the others; on "narrow" over `ws`, 80 to 82%.

### What was not tested: the lane's cells against a stall

- 300 of 300 cells passed, for receipts, ordering, carrier hand-over and rejoin after a reload. **No send of any cell began
  during a stall.** Whether a copy sent again, or a send already on its way, met one is not counted.
- **Why:** a cell sends within seconds of the change to the bad network, and the first stall comes later.
- **What would close it:** give the cells a schedule of their own whose first stall falls on their sends, and call a cell
  tested only when its record shows a send begun in a stall. That is a small change of the instrument alone, with one new
  run of the cells on "mobile-like" and "poor".

## Is the method sound?

- **Two identical sets should show no clear difference.** "Mobile-like" ran twice on one commit. Of 203 measures that could be
  tested over the three carriers, **4 came out clear; chance alone allows about 10.** They are small: 2 `live` sends fewer
  over `ws`, 1 and 3 ms of median age over `rtc`, 22 ms of the oldest `live` with fallback. Many measures depend on each other,
  so the count is rough. That one in 20 is expected was written down before the runs; the list of measures was not.
- **What one run of each seed can show:** the 95% interval of the worst pair's 95th percentile of `command` is 562 ms to each
  side over `rtc`, 603 with fallback and 89 over `ws`, on values of 1,200 to 3,000 ms and, over `ws`, 320 to 680. For the
  share of `live` that arrived it is 0.2 to 1.1 points. So a change in lost `live` is easy to see, and one in the tail of
  `command` over `rtc` only when it is large.
- **The machines differ.** The 30 jobs ran on seven processor models. In 14 of the 15 doubled pairs the two runs had different
  ones; only `ws` seed 4 had the same. So the intervals above hold the machine's share too. The plan now asks that both builds
  of a pair run in one job.

## What this does not say

- Nothing about real phones, slow devices, larger rooms, or joining a room on a bad network. A slow device is measured next (D1357).
- Nothing about what adaptive behaviour would gain. No mechanism was tried.
- Carriers are not ranked by small differences, since each ran on other machines. The gaps on "poor" are far larger than
  any difference between two identical runs of "mobile-like", the only condition that ran twice.
- Recovery over `ws` is reported and judges nothing (D1351). On the good network two of its five runs read as not back to
  normal at once.
- The stalls are five schedules, not all a network could have.
