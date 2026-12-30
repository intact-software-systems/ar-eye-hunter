# A switch to the server while an upload is full: the comparison

Slice 3 of the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md), decided as D1378: "We can build the switch and gather evidence
and then have a fair comparison." The rules were committed before any code and are in [the comparison's rules](alm-server-path-hold-rules.md).
**Nothing of this is merged or on.** The switch exists at `162361e75` only, on the branch of [#1413](https://github.com/intact-software-systems/ar-eye-hunter/pull/1413), which is closed without merging.

**Since then:** the trial is finished and nothing of it is built. A second form, for `live` alone, is on trial in [#1514](https://github.com/intact-software-systems/ar-eye-hunter/pull/1514) (D1448). What the report says of `main` holds for the commits it names.

## In short

1. **AR Eye Hunter may not need the platform for this, but at 1.0 Mbit/s sending less only just fits.** When its director sends less, all of its positions arrive within a second on an upload of 1.25 Mbit/s. At 1.0 Mbit/s it was 91 to 100 %, mean 96 %,
   on a busy machine that sent below the game's full rate. On a machine with time to spare it is less: see [the edge](#the-game-rows-ran-on-a-busy-machine). Today it is 31 % and 53 %. The best way of all reaches 100 %. **The price:** every player gets about 4 positions a second
   instead of 8 (at the full rate 5 instead of 10), on every network. On an upload of 1.0 Mbit/s they are also half a second old, against a quarter of a second with the switch.
2. **The switch works where it was meant to.** With one full upload and three players, `live` in time goes from 35 % to 96 %.
3. **The switch as built must not merge.** It breaks rules set beforehand. It starts on a good network, after one large message or when one player vanishes. And it loses more
   `command` copies when the weak player's own connection to the server is silent. A correction looks possible for both; none is built or measured.
4. **Always using the server delivers most on a full upload:** 99 to 100 %, unless a page sends more than the server accepts or the upload is too narrow for any way. It costs the server 4 to 7 times the
   processor work of today on a good network. **It breaks a rule too:** when one player's connection to the server is silent, that player is cut off, and `command` copies to and from that player are lost more
   often than today or with the switch. An app can choose it today by naming `ws`.
5. **Today's way can use either path for each message, and that has a value of its own.** A way that moves everything to the server depends on that one connection.
6. **The switch makes the server write more database rows outside AppInbox.** That needs the maintainer's answer before anything merges.
7. **A switch for `live` alone may be the better one,** and is not built or measured. `live` is what is lost today. One `command` costs the server about as much as five `live` messages, and
   `command` is what the switch loses. Against it: the switch also makes `command` faster, by a lot when a peer link falls silent.

## The ways

| Name | What it does                                                                                                                   | Product code                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| A    | Today. A `live` message goes to the server when every link it would use holds 64 KiB unsent                                    | none                                              |
| H    | The switch. One link with 64 KiB unsent sends everything that has a fallback to the server for 60 s; then the page looks again | about 80 lines, one remembered time, one constant |
| S    | H with a cleverer way back: it waits for quiet links, and waits longer after a failed return                                   | about 100 lines, more state and constants         |
| W    | Always over the server                                                                                                         | none                                              |
| R    | AR Eye Hunter alone: the director's own position is not sent twice, and positions go out 5 times a second, not 10              | 6 lines in the game                               |

**Today already switches sometimes.** So A is not "no switch". In the game all of `live` went over the server for 9 to 11 s in three of five runs at 1.0 Mbit/s and in two of five at 1.25. That is
probably the circuit breaker of `rtc`: eleven refusals in ten seconds, with no success between them, open it for 10 s. Its state is not recorded there. At 7 players all of the weak player's `live` that
arrived came over the server, for up to 88 s at a time, because all its links stayed full; the breaker does not explain that.

## When is an upload full?

A player sends each message once for every neighbour, so the need grows with neighbours: 2 with three players, up to 5 in larger rooms.

| What is sent                       | Two neighbours                                                               | Five neighbours (calculated) |
| ---------------------------------- | ---------------------------------------------------------------------------- | ---------------------------- |
| AR Eye Hunter's director, as today | 1.5 Mbit/s, measured                                                         | 3.8 Mbit/s                   |
| The same when it sends less (R)    | 0.9 Mbit/s, measured                                                         | 2.3 Mbit/s                   |
| The same over the server           | 0.04 Mbit/s, measured. Another 0.5 stays on `rtc`, so the links are not free | not calculated               |

- The figures of the game were measured below its full rate; at the full rate they are about 2.0 and 1.0 Mbit/s, calculated.
- Below those speeds the upload is full all the time. That happens on a weak mobile signal, on a slow home line, and on any line that something else fills: a video call, a backup, another player in the house.
- Ofcom reports that 20 % of 4G upload tests were below 1 Mbit/s (Mobile Matters 2024, from a search extract; the report itself was not opened).
- How often the players of these games meet it is **not known**. Nothing in the product records it.
- A link can also be full for a moment on a good network: a large message, the burst when a link opens, or a receiver that stopped answering.

## `live` within a second

The share of the weak player's copies that arrive in time, mean of five seeds. The change is against today, with its 95 % interval. The rows at 7 players and
the narrowest upload were run twice, the second time in reversed order, as the rules ask. Their figures are the mean of both rounds. W joined four rows a day later with runs of today's way beside it: free again, server silent, small messages, and the narrowest upload. Those
runs of A came out as before, but for the small messages (56 and 63 %).

| Condition                                                                     | A          | H     | S    | W     | H - A      |
| ----------------------------------------------------------------------------- | ---------- | ----- | ---- | ----- | ---------- |
| 3 players, upload full                                                        | 35 %       | 96 %  | 97 % | 100 % | +62 ±3     |
| the same, both senders weak                                                   | 47 %       | 96 %  |      |       | +49 ±1     |
| the same, with 2 % loss                                                       | 34 %       | 95 %  |      | 99 %  | +62 ±4     |
| the same, then free again: the bad time                                       | 33 %       | 96 %  | 96 % | 100 % | +63 ±5     |
| the same, the weak player's connection to the server silent for 30 s          | 31 %       | 63 %  |      | 64 %  | +33 ±8     |
| the same, peer links silent for 60 s                                          | 79 %       | 97 %  |      |       | +18 ±1     |
| the same, 30 small messages a second more                                     | 56 to 63 % | 67 %  |      | 65 %  | +11 ±25    |
| upload narrower than any way needs                                            | 0 %        | 0 %   |      | 1 %   | 0 ±1       |
| 5 % loss, no cap                                                              | 100 %      | 100 % |      | 98 %  | 0          |
| one receiver with a full download                                             | 51 %       | 94 %  |      | 100 % | +43 ±2     |
| 2 players, upload full for two                                                | 100 %      | 100 % |      |       | 0          |
| **7 players,** upload of a relaying player                                    | 36 %       | 50 %  |      | 100 % | +14 ±20    |
| the same, the other sender's copies                                           | 41 %       | 80 %  |      | 100 % | +39 ±22    |
| **7 players,** one receiver with a full download; the sender is its neighbour | 3 %        | 75 %  |      | 100 % | +72 ±19    |
| the same; another player passes the message on                                | 2 %        | 15 %  |      | 100 % | not judged |
| AR Eye Hunter, 1.0 Mbit/s                                                     | 31 %       | 96 %  | 94 % | 100 % | +66 ±11    |
| AR Eye Hunter, 1.25 Mbit/s                                                    | 53 %       | 95 %  | 95 % | 100 % | +42 ±5     |

- The two rows of the game hold for a busy machine only: see [below](#the-game-rows-ran-on-a-busy-machine).
- **S is out.** It is nowhere clearly better than H by 5 points, and it is more to understand.
- **A peer link that falls silent is bad today, also for a healthy sender.** After 5 to 8 s the page stops using the silent link, and nothing sends the missing copies another way. So of the
  other publisher's `live` 33 % reached the weak player in time under A, and 97 % under H. Half of its `command` copies to that player took over 8 s under A, and none under H.
  H helped because the silent link filled before it was dropped, which started the hold. The run ended before the hold did, so what happens after it is not known; by the code nothing starts it again.
- **At 7 players the switch does not solve it.** A player's hold covers its own sends. What it passes on for others still fills its upload, and a sender cannot see
  that a relay's link is full. To one weak receiver behind a relay 1 to 3 % arrived under H in 8 of 10 runs, as under A, and about 65 % in the two others.

## The game rows ran on a busy machine

Found on 2026-12-28 by the session that builds the smaller director for AR Eye Hunter, and checked here in the recorded runs. No run was added.

- **How the pages ran:** three pages that painted the game in software, 960 by 540, all on one machine with the servers. Where it was recorded (E0, second round and later) the machine was 79 to 82 % busy over the whole run; for the capped rows it was not recorded.
- **So the director sent below its full rate:** 7.4 to 8.0 position frames a second, not 10, under every way but R (one run of S: 6.7), and 4.2 to 4.5, not 5, under R. Its own position left about 10 times a second, not 20.
- **R stands on the edge at 1.0 Mbit/s, which is 125 kB a second.** It sent 114 to 122 kB a second there, and the more it sent the less came in time:

  | Sent, kB a second | 113.7 | 117.3 | 118.6 | 119.8 | 121.9 |
  | ----------------- | ----- | ----- | ----- | ----- | ----- |
  | Positions in time | 98 %  | 100 % | 98 %  | 94 %  | 91 %  |

  That session's own runs, not checked here: 93 to 100 % on a machine 92 % busy, 65 to 92 % on one 49 % busy (121 to 125 kB a second), and in five counted runs without painting 51 to 87 %, mean 74 %.
- **At the full rate, calculated from the bytes of each kind of message:** A about 250 kB a second, R about 127, W about 100, H about 100 to 105. Not run.

| Conclusion                                     | Flattered by the busy machine?                                                                                                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R at 1.0 Mbit/s: 96 %                          | **Yes.** At the full rate it needs all of the upload                                                                                                                                                           |
| R at 1.25 Mbit/s: 100 %                        | Not by the calculation: 127 of 156 kB a second. The margin is a fifth, not a quarter                                                                                                                           |
| A: 31 and 53 %                                 | Yes, it would be worse                                                                                                                                                                                         |
| The switch (H, S) and W in the game            | Their room was larger than it should be: they used 56 to 78 kB of 125 at 1.0 Mbit/s and would use about 100. By the calculation they still fit, but that was not run. H - A would not be smaller for A's part  |
| H and W against R at 1.0 Mbit/s                | R came out too well against them. "Within 10 points of the best way" is not shown there                                                                                                                        |
| The age limit and "comes on on a good network" | Taken at the lower rate. At the full rate links fill sooner, so the switch would not come on less often                                                                                                        |
| The server's work, and every row of the bench  | No. The bench does not paint, and its weak player sent its 5 `live` messages a second as planned in every row, but for the ones that stall the page (4.3), 7 and 15 players (4.9 at the least) and the void 30 |

## The rules, one by one

| Rule                                                  | H                                                                                                                                                                                                                                                                                                                                                                                             | W                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. A gain of 10 points or more                        | **holds**                                                                                                                                                                                                                                                                                                                                                                                     | **holds**                                                                                                                                                                                                                                                                                                                                                               |
| 2. No harm on a good network                          | **broken:** it came on in 1 of 10 runs of the game without a cap, in 2 of 10 before the cap began, and in 5 of 5 with one 60 kB message every 10 s. Time and age are inside their limits, but for the median age in the bench, which cannot be shown (below)                                                                                                                                  | `live` holds; the age is **not shown**: +21 ±28 ms in the game, limit 20; with stalls, where no limit is set, +44 ±24 ms                                                                                                                                                                                                                                                |
| 3. No harm elsewhere                                  | holds in most rows and is **not shown** in three: a relaying player at 7 (its own `live` could be 5.6 points lower, the limit is 5; the other sender's `rtc`-only copies 23), 30 small messages a second more (14), and the narrowest upload, where the rule cannot be met                                                                                                                    | **broken:** with the weak player's server connection silent for 30 s, the healthy player's `live` in time falls from 99 % to 82 %; all of the loss is at the weak player. Not shown: 30 small messages a second more (its own `live` could be 26 points lower) and `rtc`-only copies on the narrowest upload                                                            |
| 4. No more lost, doubled or falsely reported messages | **broken:** `command` copies missed 24 to 106 of 900 while the weak player's server connection is silent; 6,500 against 2,600 of 31,000 small ones when a page sends 37 messages a second. By totals also more messages told `failed` that everyone had, in three rows: 885 to 1,046 and 28 to 68 at 7 players, 305 to 388 on the narrowest upload. None of these three is a clear difference | **broken:** `command` copies missed 23 to 120 of 900 for the weak player and 8 to 136 of 1,050 for the healthy one, with that connection silent; 8,200 against 2,600 small ones and 18 `command` copies against none at 37 messages a second. By totals, not clear: on the narrowest upload `command` missed 362 to 426, and told `failed` that everyone had 186 to 228 |
| 5. The conformance lane                               | not run, because H fails before it                                                                                                                                                                                                                                                                                                                                                            | needs none, it is today's code                                                                                                                                                                                                                                                                                                                                          |

What the switch does **not** harm: no message arrived twice in any run, and ordered messages kept their order and lost none in 10 runs in which the switch came on and,
in 5 of them, went back (510 and 210 ordered copies a run).

**When it starts on a good network,** nothing is lost, but the server does the work: 335 ms of processor a second against 87, and a `command` takes 142 ms, not 67.
One player that vanishes without closing puts every other player on the server for a minute, in 5 of 5 runs.

**When one player's connection to the server is silent, today's way loses the fewest `command` copies,** because a message that gets no receipt on one path is tried on the other. H sends every attempt of a held message to the server, and
`ws` has no other path. The server and the other players' connections work all the time in this row.

| Of what is measured                                       | A           | H    | W    |
| --------------------------------------------------------- | ----------- | ---- | ---- |
| `command` copies from the weak player missed, of 900      | 23 and 24   | 106  | 120  |
| `command` copies from the healthy player missed, of 1,050 | 5 and 8     | 7    | 136  |
| The weak player's `live` in time during the silence       | 20 to 23 %  | 14 % | 0 %  |
| The same over the whole 90 s                              | 31 and 32 % | 63 % | 64 % |

Under W the healthy player loses only the copies it sends to the cut-off player. Over the whole 90 s, W and H still deliver twice today's share of the weak player's `live`.

**Why more small messages are lost:** the server takes about 20 messages a second from one session, and a little more when they are spread over many streams. In that row 24 to 25 of the 37 a second
got through. Today the peer links have a limit of 20 of their own, so today's way splits the load over both.

**The median age is a poor measure here.** Ages fall into two groups, near 60 to 115 ms and near 160 ms, and the median jumps between them: in the bench at 3 players H is 8 ±51 ms below A
and W 6 ±35 ms below, after two rounds. The limit of 20 ms was set for the median and is not changed. The mean age, looked at afterwards, differs by -2 ±4 ms for H and by +7 ±4 ms for W. In the game the
median differs by +2 ±7 ms for H, inside the limit.

## What it costs the server

Processor time of the server and its database together, milliseconds a second. Two players publish.

| Condition                                      | A   | H   | W   |
| ---------------------------------------------- | --- | --- | --- |
| Good network, 3 players, two rounds            | 74  | 74  | 514 |
| Good network, 7 players                        | 156 |     | 679 |
| Good network, 15 players                       | 206 |     | 784 |
| One of two uploads full, 3                     | 162 | 300 | 492 |
| Both uploads full, 3                           | 295 | 478 |     |
| A relaying player's upload full, 7, two rounds | 429 | 503 | 645 |

**By purpose,** on a good network with one purpose moved to the server. **Two senders together:** 10 `live` or 2 `command` messages a second. More than today by:

| Each second        | `live`, 3 players | `live`, 7 | `command`, 3 | `command`, 7 |
| ------------------ | ----------------- | --------- | ------------ | ------------ |
| Rows inserted      | 50                | 50        | 30           | 39           |
| Rows updated       | 30                | 30        | 27           | 28           |
| Rows deleted       | 23                | 22        | 11           | 9            |
| Processor time, ms | 219               | 258       | 217          | 262          |
| Bytes out, kB      | 22                | 67        | 2.5          | 5.9          |

- One `live` message costs 5 inserted rows whatever the room's size. One `command` with receipts costs 15 at 3 players and 19 at 7.
- **One `command` costs the server about as much processor time as five `live` messages.**
- `notification` was not measured. By its defaults it asks everyone for a receipt, so a normal one should cost about as much as a `command`.
- **For one weak player** that sends 5 `live` and 1 `command` a second, half of this: 25 rows inserted a second for `live` and 15 to 19 for `command`. That is calculated: no run with a hold counted its rows, and repeats could add some.

**Larger rooms, a calculation and not a measurement.** It draws a straight line through 3 and 7 players, for a sender with 5 `live` and 1 `command` a second. Nothing above 15 was run,
and a server near its limit does not follow a straight line.

| Each second, more than today      | 10 players    | 50              | 200               |
| --------------------------------- | ------------- | --------------- | ----------------- |
| **One weak player switches**      |               |                 |                   |
| Rows inserted, `live` / `command` | 25 / 22       | 25 / 65         | 25 / 220          |
| Processor ms, `live` / `command`  | 140 / 150     | 340 / 370       | 1,070 / 1,200     |
| Bytes out, `live` / `command`     | 50 / 4 kB     | 270 / 21 kB     | 1,100 / 85 kB     |
| **All send, and all switch**      |               |                 |                   |
| Rows inserted, `live` / `command` | 250 / 230     | 1,250 / 3,200   | 5,000 / 45,000    |
| Processor ms, `live` / `command`  | 1,400 / 1,500 | 17,000 / 18,000 | 215,000 / 240,000 |
| Bytes out, `live` / `command`     | 0.5 / 0.04 MB | 14 / 1 MB       | 220 / 17 MB       |

1,000 ms a second is one processor core in full use. The five seeds put the figures at 200 players anywhere between half and one and a half times the ones shown, and the straight line itself is a guess. By it one weak player costs
under half a core for each purpose in a room of 50 and about a core at 200, and a room of 50 in which everybody sends and everybody switches would need more than 30 cores. No way limits how many may be held at once.

## What was seen on the way

These are for today's code. None is changed here.

| What                                                                                                            | Evidence                                                                                          |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A page that sends more than 20 messages a second loses most of its `rtc`-only ones                              | 838 of 900 copies never arrived in that row under A; all kinds share the one limit                |
| When a peer link falls silent, the page drops it after 5 to 8 s and nobody sends the missing `live` another way | the row "peer links silent", in every run                                                         |
| Full links make today's code report messages as failed that everyone received                                   | 0 to 20 in a hundred, mostly `rtc`-only, at 7 players and with both uploads full                  |
| A page on a very narrow upload loses its session, and `live` sends then throw "Rallar is not connected"         | the error appeared in all 30 runs of that row, under A, H and W; sends were refused in 14 of them |

## What this does not show

- **Rooms above 15.** The runs with 30 overloaded the machine and are void. The gain is measured to 7 players, the cost to 15.
- **A weak player at 7 that passes nothing on.** The weak one was always a relay at the start.
- **The layouts at 7** were made with about 83 % of the links measured, by the calculation of #1415; this is the same for all ways.
- **Today's `main`.** All ways were built from the `main` of 2026-12-26 (49f0f46690). Later changes to `live` streams (D1381), to receipts (D1390), to late room state (D1373) and to AR Eye Hunter's shots
  and hits (D1391) are in none of them. They touch every way, and what they change in these figures was not measured.
- **Real phones and networks.** Every network is simulated on one machine. The first round of the game rows does not record how busy it was, and the game sent below its full rate.
- **Other games.** The bench stands for an app with `live`, `command` and `rtc`-only messages; the games besides AR Eye Hunter send no `live` message of ALM.

## What can be decided

| Choice                                                     | What it brings                                                                                                            | What it costs or leaves open                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. AR Eye Hunter sends less** (recommended first)        | 100 % of positions in time at 1.25 Mbit/s. At 1.0 Mbit/s it only just fits: 96 % on a busy machine, less at the full rate | About 4 positions a second instead of 8, on every network, and half a second old at 1.0 Mbit/s. How it looks in play was not judged. On a good network they are also older: 174 ms at the median, not 125; that is more than the 20 ms allowed to the platform's ways. No platform change, no rows                                                                                      |
| **2. A switch for `live` alone, as a follow-up trial**     | Expected: the gain at 3 players, for any app that sends `live`                                                            | Not built and not measured. At 7 players the switch showed no clear gain for the weak player. It must not start after one short burst. Rows outside AppInbox: about 25 inserted a second for each weak player while it holds                                                                                                                                                            |
| **3. Name `ws` for a purpose where delivery matters most** | 99 to 100 % on a full upload, unless a page sends more than the server accepts or the upload is too narrow for any way    | The server carries the room all the time: 4 to 7 times the work, and for two senders 80 to 88 rows inserted a second. When one player's connection to the server is silent, no `live` reaches or leaves that player in time, and of the `command` copies sent in that time 40 % of those from that player and 87 % of those to it are lost; the others are not affected. Possible today |
| **4. Nothing**                                             | No cost                                                                                                                   | A full upload keeps losing two thirds of `live`                                                                                                                                                                                                                                                                                                                                         |

The switch as built is not among the choices, because it broke its rules.

**Two open questions belong to the maintainer** and are put by the orchestrator: whether adaptive behaviour may come before ALM 1.0 (ruling 4; open when this was written, answered by the maintainer's words of 2026-12-28 in
[D1378](../../docs/decisions/alm/d1378.md#d1378)), and the database writes:

- **This writes outside AppInbox.** It departs from "AppInbox is mandatory for every incoming database mutation".
- Path: while a switch holds, messages that went from page to page reach the server's WebSocket ingress, which admits each one through the database when the server shares PostgreSQL
  between instances. No writing code is added or changed. The three stores are `approved` for WebSocket frames already; new is that a full upload starts the writes, and how many there are.
- Rows for every message: `alm-inbound-admission` in `runtime_state_store`, and work rows in `resource_inbox`. For a `command` with receipts also `alm-receipt-record`, and `alm-outbound-admission` for the notice that ends
  the receipt. All are inserted, then updated, and deleted later; the numbers are in the tables above.
- Transaction and first guard: the ALM store opens its own transaction, not AppInbox's. Its first statement is the conditional write of the message's fences: insert if absent, or update if the revision matches.
- What AppInbox would cost instead: not measured.
- The question, for choice 2: "This writes outside AppInbox. AppInbox is mandatory for incoming database mutations. While a player's upload is full, that player's `live` messages go through the server. For each such player it
  then inserts about 25 rows a second, updates about 15 and deletes about 12, through transport stores that are already approved. May a switch do that?"
  - "**A (recommended if a switch is wanted at all): yes, for `live` only.** It is then built, measured and brought back before it merges."
  - "**B: yes, for `command` too.** For each such player about 40 to 44 rows inserted, 29 updated and 16 deleted a second in rooms of 3 to 7. This is the switch that lost `command` copies while a player's connection to the server was silent."
  - "**C: only through AppInbox.** Nothing is built until the cost of that is measured."
  - "**D: no.** It stays as it is today."
