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
6. Three of these look like plain corrections: retries, second copies, coming back. One looks like it needs behaviour that
   adapts: `live` on a connection that is too full. That is a judgement and was not measured.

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

### 1. `command` copies lost on a poor network over `rtc`

| Condition         | `ws`                   | `rtc`                                   | `rtc-with-ws-fallback` |
| ----------------- | ---------------------- | --------------------------------------- | ---------------------- |
| Good, mobile-like | 0                      | 0                                       | 0                      |
| Poor              | 0                      | **10, 16, 17, 15 and 23 of 236 to 240** | 0                      |
| Narrow            | 22 to 23 of 240, see 6 | 0                                       | 0                      |

- **Known, from one earlier run whose log was read:** the channel to the recipient was full (64 KiB unsent), each copy
  held back was charged as a try, and the message ended after 8 to 10 s of its 30 s. No copy had left the page for that
  recipient. In this baseline every lost copy left no trace at its receiver, which agrees with that and does not prove it.
- **Judgement: a plain correction.** Do not charge a try for a copy that never left. D1346 kept the limit for ALM 1.0.

### 2. Messages reported failed that had arrived

- Poor over `rtc`: 55 to 77 of about 120 commands ran out of retries. **At least 70 to 87% of those had reached both other
  players.** With fallback it was 0 or 1 message a run.
- Everywhere else 0, except 2 messages in one narrow run over `rtc`. The trial before the baseline had 25 there, so that
  condition can vary more than these five runs show.
- **Known:** the sender ends a message when its receipt waits run out, and over `rtc` alone it then reports `failed`.
  **Hypothesis:** the receipts wait in the same full channel as the messages.
- **Judgement:** the correction of 1 would remove part of it. How much is not measured.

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

- **Known:** a `live` message lives 1 s, so most of what is sent in a longer stall cannot arrive in time whatever ALM does.
- **What stands out is the time after a stall.** Over `ws` the backlog arrives at once; over `rtc` the losses go on.
  **Hypothesis:** the browser's own retransmission timer has grown during the stall, and its one ordered channel holds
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
- **Known, from one earlier run whose log was read:** `live`, `command`, resends and receipts share one ordered channel over
  `rtc`; it filled in 5 to 6 s and stayed full. **Hypothesis:** a queue about as long as the 1 s lifetime makes nearly every
  message behind it arrive expired, so sending less would let more arrive.
- **Judgement: this is where something adaptive could help,** because the right rate depends on the connection. A plain step
  comes first and is smaller: do not send a `live` message that is already too old, and do not let `live` fill the channel.

### 5. Retries charged for copies that never left the page

- Retries charged by the senders for about 120 commands: poor over `rtc` 261 to 307, with fallback 70 to 84, over `ws` 5 to
  28. Narrow over `rtc` 179 to 222.
- **Not shown by the baseline:** how many of them had no copy behind them. The record cannot tell. The one run whose log was
  read shows that it happens. It is the cause named under 1.

### 6. The server's second copies into a full connection

- Narrow over `ws`: for 120 commands the server published 287 to 299 messages again, 311 to 331 copies. On every other
  condition it was at most 7 messages.
- The page that only receives got 187 to 198 second copies. At 3,900 bytes that is 0.7 to 0.8 MB, against 1.8 MB its
  connection carries in the minute: **about 40%, by calculation, if all came within the minute.**
- That page also lost 22 to 23 of its 120 commands, all because they arrived after 30 s. The other two players lost none.
- **Known:** the copies and the expired commands are counted. **Hypothesis:** without those copies the commands would arrive
  in time. That is not measured.
- **Judgement: a plain correction,** such as waiting for the first copy to leave before sending a second.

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
- **Judgement: a plain correction.**

### What did not fail

- No page lost its connection on "mobile-like", "poor" or "narrow". On "poor" over `rtc` the room still counted as online
  in only 68 to 87% of the seconds, since no `command` got through in time in the others; on "narrow" over `ws`, 80 to 82%.
- **Every lane cell passed:** 300 of 300, for receipts, ordering, carrier hand-over and rejoin after a reload. **No send of any
  cell began during a stall,** so this says nothing of stalls. The figure counts no copy sent again and no send that a stall
  met on its way.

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
