# A switch to the server while an upload is full: the comparison

Slice 3 of the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md), decided as D1378: "We can build the switch and gather evidence
and then have a fair comparison." The rules were committed before any code and are in [the comparison's plan](../../plans/active/alm-server-path-hold.md).
**Nothing of this is merged or on.** The switch exists on the branch of #1413 only.

## In short

1. **AR Eye Hunter does not need the platform for this.** When its director sends less, 96 to 100 % of its positions arrive within a second on a full
   upload; today it is 31 to 53 %. The best way of all reaches 100 %. The price is fewer positions: 4 in time a second for each player, not 7.5.
2. **The switch works where it was meant to.** With one full upload and three players, `live` in time goes from 35 % to 96 %.
3. **The switch as built must not merge.** It breaks rules set beforehand: it comes on without need, and it loses more `command` copies when the server path is
   silent. Both have a likely correction, and neither correction is built or measured.
4. **Always using the server delivers best and costs the server most:** 4 to 7 times the processor work of today on a good network. An app can choose it today by naming `ws`.
5. **The switch makes the server write more database rows outside AppInbox,** 40 to 44 inserted a second for each weak player in the rooms measured. That needs the maintainer's
   answer before anything merges.
6. **If a switch is wanted, moving only `live` looks better.** `live` is what is lost today. `command` arrives anyway, only slower, costs as much processor time with a fifth of the
   messages, and is what the switch loses. That is a follow-up to build and measure, not a result.

## The ways

| Name | What it does                                                                                                                   | Product code                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| A    | Today. A `live` message goes to the server when every link it would use holds 64 KiB unsent                                    | none                                              |
| H    | The switch. One link with 64 KiB unsent sends everything that has a fallback to the server for 60 s; then the page looks again | about 80 lines, one remembered time, one constant |
| S    | H with a cleverer way back: it waits for quiet links, and waits longer after a failed return                                   | about 100 lines, more state and constants         |
| W    | Always over the server                                                                                                         | none                                              |
| R    | AR Eye Hunter alone: the director's own position is not sent twice, and positions go out 5 times a second, not 10              | 6 lines in the game                               |

**Today already switches sometimes, by accident.** Eleven refusals within ten seconds open the circuit breaker of `rtc`, and for 10 s everything with a fallback goes over the
server. So A is not "no switch". All-server stretches of 9 to 11 s are in three of five runs of the game at 1.0 Mbit/s and in two of five at 1.25, and those
of 78 to 88 s at 7 players. That they are the breaker is concluded from their length; its state is not recorded.

## When is an upload full?

A player sends each message once for every neighbour, so the need grows with neighbours: 2 with three players, up to 5 in larger rooms.

| What is sent                       | Two neighbours                                         | Five neighbours (calculated) |
| ---------------------------------- | ------------------------------------------------------ | ---------------------------- |
| AR Eye Hunter's director, as today | 1.5 Mbit/s, measured                                   | 3.8 Mbit/s                   |
| The same when it sends less (R)    | 0.9 Mbit/s, measured                                   | 2.3 Mbit/s                   |
| The same over the server           | 0.04 Mbit/s, measured, plus 0.5 of what stays on `rtc` | not calculated               |

- Below those speeds the upload is full all the time. That happens on a weak mobile signal, on a slow home line, and on any line that something else fills: a video call, a backup, another player in the house.
- Ofcom reports that 20 % of 4G upload tests were below 1 Mbit/s (Mobile Matters 2024, from a search extract; the report itself was not opened).
- How often the players of these games meet it is **not known**. Nothing in the product records it.
- A link can also be full for a moment on a good network: a large message, the burst when a link opens, or a receiver that stopped answering.

## `live` within a second

The share of the weak player's copies that arrive in time, mean of five seeds. The change is against today, with its 95 % interval. The rows at 7 players,
the narrowest upload and the good network were run a second time in reversed order, as the rules ask; their figures join both.

| Condition                                                            | A     | H     | S    | W     | H - A      |
| -------------------------------------------------------------------- | ----- | ----- | ---- | ----- | ---------- |
| 3 players, upload full                                               | 35 %  | 96 %  | 97 % | 100 % | +62 ±3     |
| the same, both senders weak                                          | 47 %  | 96 %  |      |       | +49 ±1     |
| the same, with 2 % loss                                              | 34 %  | 95 %  |      | 99 %  | +62 ±4     |
| the same, then free again: the bad time                              | 33 %  | 96 %  | 96 % |       | +63 ±5     |
| the same, server silent for 30 s                                     | 29 %  | 64 %  |      |       | +33 ±8     |
| the same, peer links silent for 60 s                                 | 79 %  | 97 %  |      |       | +18 ±1     |
| the same, 30 small messages a second more                            | 56 %  | 67 %  |      |       | +11 ±25    |
| upload narrower than any way needs                                   | 0 %   | 1 %   |      |       | +1 ±1      |
| 5 % loss, no cap                                                     | 100 % | 100 % |      | 98 %  | 0          |
| one receiver with a full download                                    | 51 %  | 94 %  |      | 100 % | +43 ±2     |
| 2 players, upload full for two                                       | 100 % | 100 % |      |       | 0          |
| **7 players,** upload of a relaying player                           | 36 %  | 50 %  |      | 100 % | +14 ±20    |
| the same, the other sender's copies                                  | 41 %  | 80 %  |      | 100 % | +39 ±22    |
| **7 players,** one receiver with a full download, from its neighbour | 3 %   | 75 %  |      | 100 % | +72 ±19    |
| the same, from a sender behind a relay                               | 2 %   | 15 %  |      | 100 % | not judged |
| AR Eye Hunter, 1.0 Mbit/s                                            | 31 %  | 96 %  | 94 % | 100 % | +66 ±11    |
| AR Eye Hunter, 1.25 Mbit/s                                           | 53 %  | 95 %  | 95 % | 100 % | +42 ±5     |

- **S is out.** It is nowhere clearly better than H by 5 points, and it is more to understand.
- **Peer links that fall silent while they look open are bad today, even on a healthy sender:** for a minute nothing of the other publisher's `live`
  reached the weak player under A (67 % in time over the whole time, against 98 % under H), and one in twenty of its `command` copies took over 8 s. H helped only because the links then filled.
- **At 7 players the switch does not solve it.** A player's hold covers its own sends. What it passes on for others still fills its upload, and a sender cannot see
  that a relay's link is full. To one weak receiver behind a relay 1 to 3 % arrived under H in 8 of 10 runs, as under A, and about 65 % in the two others.

## The rules, one by one

| Rule                                                  | H                                                                                                                                                                                                                                                                                                                                   | W                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 1. A gain of 10 points or more                        | **holds**                                                                                                                                                                                                                                                                                                                           | **holds**                                         |
| 2. No harm on a good network                          | **broken:** it came on in 1 of 10 runs of the game without a cap, in 2 of 10 before the cap began, and in 5 of 5 with one 60 kB message every 10 s. Time and age are inside their limits, but for the median age in the bench, which cannot be shown (below)                                                                        | `live` holds; the median age is not shown (below) |
| 3. No harm elsewhere                                  | holds, except three rows where it is **not shown**: a relaying player at 7 (low end -5.6 points, the limit is -5), 30 small messages a second more (-14), and `rtc`-only messages on the narrowest upload                                                                                                                           | holds where it was run                            |
| 4. No more lost, doubled or falsely reported messages | **broken:** `command` copies missed 24 to 106 of 900 while the server path is silent; also 4 of 900 against 0, and 6,500 against 2,600 of 31,000 small ones, when a page sends 37 messages a second. More messages told `failed` that everyone had: 105 against 89 a run for a relaying player at 7 players, not a clear difference | holds where it was run                            |
| 5. The conformance lane                               | not run, because H fails before it                                                                                                                                                                                                                                                                                                  |                                                   |

What the switch does **not** harm: no message arrived twice in any run, and ordered messages kept their order and lost none in 10 runs in which the switch came on and,
in 5 of them, went back (510 and 210 ordered copies a run).

**When it comes on without need,** nothing is lost, but the server does the work: 335 ms of processor a second against 87, and a `command` takes 142 ms, not 67.
One player that vanishes without closing puts every other player on the server for a minute, in 5 of 5 runs.

**Why more small messages are lost:** the server takes 20 messages a second from one session. A page that sends 37 a second loses what is over the limit once it all goes there. Today the peer
links have the same limit of 20, so today's way splits the load over both.

**The median age is a poor measure here.** Ages fall into two groups, near 60 to 115 ms and near 160 ms, and the median jumps between them: in the bench at 3 players H is 8 ±51 ms below A
and W 6 ±35 ms below, after two rounds. The limit of 20 ms was set for the median and is not changed. The mean age, looked at afterwards, differs by -2 ±4 ms for H and by +7 ±4 ms for W. In the game the
median differs by +2 ±7 ms for H, inside the limit.

## What it costs the server

Processor time of the server and its database together, milliseconds a second. Two players publish.

| Condition                  | A   | H    | W   |
| -------------------------- | --- | ---- | --- |
| Good network, 3 players    | 79  | as A | 570 |
| Good network, 7 players    | 156 |      | 679 |
| Good network, 15 players   | 206 |      | 784 |
| One of two uploads full, 3 | 162 | 300  | 492 |
| Both uploads full, 3       | 294 | 478  |     |

**By purpose,** on a good network with one purpose moved to the server for both senders (`live` 10 messages a second together, `command` 2). Extra over today:

| Extra a second     | `live`, 3 players | `live`, 7 | `command`, 3 | `command`, 7 |
| ------------------ | ----------------- | --------- | ------------ | ------------ |
| Rows inserted      | 50                | 50        | 30           | 39           |
| Rows updated       | 30                | 30        | 27           | 28           |
| Processor time, ms | 219               | 258       | 217          | 262          |
| Bytes out, kB      | 22                | 67        | 2.5          | 5.9          |

- One `live` message costs 5 inserted rows whatever the room's size. One `command` with receipts costs 15 at 3 players and 19 at 7.
- **By this, one `command` costs the server about five times the processor time of one `live` message.**
- `notification` was not measured on its own. In code a best-effort one takes the same path as `live`, without receipts, so about `live`'s cost for each message is expected.

**Larger rooms, a calculation and not a measurement.** It draws a straight line through 3 and 7 players, for a sender with 5 `live` and 1 `command` a second. Nothing above 15 was run,
and a server near its limit does not follow a straight line.

| Extra a second                    | 10 players    | 50              | 200               |
| --------------------------------- | ------------- | --------------- | ----------------- |
| **One weak player switches**      |               |                 |                   |
| Rows inserted, `live` / `command` | 25 / 22       | 25 / 65         | 25 / 220          |
| Processor ms, `live` / `command`  | 140 / 150     | 340 / 370       | 1,070 / 1,200     |
| Bytes out, `live` / `command`     | 50 / 4 kB     | 270 / 21 kB     | 1,100 / 85 kB     |
| **All send, and all switch**      |               |                 |                   |
| Rows inserted, `live` / `command` | 250 / 230     | 1,250 / 3,200   | 5,000 / 45,000    |
| Processor ms, `live` / `command`  | 1,400 / 1,500 | 17,000 / 18,000 | 215,000 / 240,000 |
| Bytes out, `live` / `command`     | 0.5 / 0.04 MB | 14 / 1 MB       | 220 / 17 MB       |

1,000 ms a second is one processor core in full use. So one weak player is affordable in a large room, and a large room in which everybody sends and everybody switches is not. A cap on how
many may be held at once does not exist in any of the ways.

## What was seen on the way

These are for today's code. None is changed here.

| What                                                                                                    | Evidence                                                                                            |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| A page that sends over 20 messages a second over `rtc` alone, or with it, loses the `rtc`-only ones     | 838 of 900 `rtc`-only copies never arrived in that row under A; the limit takes sends of every kind |
| A peer link that falls silent keeps getting `live` that nobody receives, for a minute and more          | the row "peer links silent"                                                                         |
| Full links make today's code report messages as failed that everyone received                           | 0 to 20 in a hundred, mostly `rtc`-only, at 7 players and with both uploads full                    |
| A page on a very narrow upload loses its session, and `live` sends then throw "Rallar is not connected" | all 10 runs of that row, under both ways                                                            |

## What this does not show

- **Rooms above 15.** The runs with 30 overloaded the machine and are void. The gain is measured to 7 players, the cost to 15.
- **A weak player at 7 that passes nothing on.** The weak one was always a relay at the start.
- **The layouts at 7** were made with about 83 % of the links measured, by the calculation of #1415; this is the same for all ways.
- **Real phones and networks.** Every network is simulated on one machine. The game rows do not record how busy it was.
- **Other games.** The bench stands for an app with `live`, `command` and `rtc`-only messages; the games besides AR Eye Hunter send no `live` message of ALM.

## What can be decided

| Choice                                                     | What it brings                                            | What it costs or leaves open                                                                                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. AR Eye Hunter sends less** (recommended first)        | The game's problem is gone at the uploads measured        | Positions 5 times a second, not 10. How it looks in play was not judged. No platform change, no rows                                                |
| **2. A switch for `live` alone, as a follow-up trial**     | The gain for any app that sends `live`; no `command` risk | To be built, reviewed and measured again. It must not come on for one short burst. Rows outside AppInbox: 25 inserted a second for each weak player |
| **3. Name `ws` for a purpose where delivery matters most** | 99 to 100 % in every row it was run in                    | The server carries the room all the time: 4 to 7 times the work. Possible today                                                                     |
| **4. Nothing**                                             | No cost                                                   | A full upload keeps losing two thirds of `live`                                                                                                     |

Not a choice: the switch as built.

**Two open questions belong to the maintainer** and are put by the orchestrator: whether adaptive behaviour may come before ALM 1.0 (ruling 4), and the database writes:

- **This writes outside AppInbox.** It departs from "AppInbox is mandatory for every incoming database mutation".
- Path: while a switch holds, messages that went from page to page reach the server's WebSocket ingress, which admits each one through the database when the server shares PostgreSQL
  between instances. No writing code is added or changed; existing writes happen more often.
- Rows: `alm-inbound-admission` in `runtime_state_store` and the rows of `resource_inbox` for each message, and `alm-receipt-record` for a `command` with receipts. How many is in the tables above.
- What AppInbox would cost instead: not measured.
- The question, for choice 2: "This writes outside AppInbox. While a player's upload is full, that player's `live` messages go through the server, which inserts about 25 rows a second for each such player
  through the transport stores the registry already holds. May the switch do that?" Options: "Yes, for `live`", "Yes, for everything with a fallback" (40 to 44 rows at 3 to 7 players),
  "Only through AppInbox, and measure that first", "No".
