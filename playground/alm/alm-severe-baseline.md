# How ALM behaves on a bad network: the baseline

The first full run of the severe-environment profile (#1358), on 2026-12-25. It measures ALM as it is today and changes
nothing. The maintainer decides on slice 3 of the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md) with it
(D1356).

## Read this first

- **No game sends `live` or `command` over `rtc` alone,** the carrier with the worst figures. AR Eye Hunter uses `rtc` with fallback for
  `live` and `command`; the other games send no `live` message of ALM.
- **Lost datagrams touch `rtc` only.** The profile's relay for the server's connections carries TCP, which cannot lose a
  packet. A real network with loss would slow `ws` down too, so "mobile-like" and "poor" are kinder to `ws`, and to
  fallback, than to `rtc`.
- **`main` compresses WebSockets since #1374,** and the commit measured did not. The next part says what that changes.

## After the baseline: what holds on `main`

Local runs of 2026-12-25 and 26 on f9eb799ef7, which contains #1374, or where stated on afc142671a, 8a7124d1bf or ae5320929f; one machine, one or two
runs each. They are no part of the
baseline and claim no clear difference.

**"Narrow" over `ws` is no longer a weakness; with fallback it still is.** Seed 1, one run each. `live` copies that arrived:

| Carrier               | `live` arrived     | Bytes in the minute, of 1.8 MB a link                                  |
| --------------------- | ------------------ | ---------------------------------------------------------------------- |
| `ws`                  | all 1,164          | 0.10 MB to the page that only receives; no second copies               |
| `ws`, compression off | 128 of 1,164       | full, as in the baseline: 296 messages published again                 |
| `rtc` with fallback   | 293 of 1,154 (25%) | each of the publishers' four peer links full; 0.02 MB a page over `ws` |
| `rtc`                 | 125 of 1,120 (11%) | peer links full                                                        |

- The profile's filler is one repeated letter, but that is not the main reason. Two Grumpy Town rounds, recorded with #1356's
  recorder and compressed with zlib, shrink from 8 kB to 290 to 400 bytes a message; the profile's 3,900-byte message
  becomes about 150. By calculation, messages that shrink like the game's would use about 12% of the link.
- So weakness 6, and weakness 4 on "narrow" over `ws`, do not show on `main` in this workload. The server can still send
  second copies into a full connection; no evidence says that anyone meets it now.

**Why so few `live` messages go to the server when the peer link is full.** Read in code, then counted in the log of the
fallback run:

- A message goes over at once when every next hop has 64 KiB or more unsent in ALM's own channel (`compute-rtc-backpressure.ts`, asked once, at admission), when the circuit breaker is open, or past 20 hand-offs a second. Otherwise it goes over after three tries that found the channel full
  (`resolve-al-delivery-fallback-trigger.ts`).
- At 240 kbit/s, 64 KiB is 2.2 s of waiting, and a `live` message lives 1 s. The first one went over about 8 s after the
  network turned narrow.
- 38 of 577 messages went over, and all 76 of their copies arrived, half of them within 0.16 s. Of those sent at once over
  `rtc`, 164 of 704 copies arrived; of those first held back on one link, 53 of 374. 709 copies arrived expired and had used the full link.

**AR Eye Hunter shows it, and worst on a middling link.** Three pages walked in one arena for 60 s a run, with the profile's
relay on their peer links: 50 ms delay, and a cap for each link and direction that holds up to 1 s of traffic. Share of the director's position frames that
arrived within 1 s, at each of the two other players:

| Cap a link | First run   | Second run  | Frames sent over `ws` |
| ---------- | ----------- | ----------- | --------------------- |
| None       | 100, 100%   | 100, 100%   | none                  |
| 750 kbit/s | 100, 100%   |             | none                  |
| 625 kbit/s | 73, 68%     |             | 4%                    |
| 500 kbit/s | **35, 48%** | **41, 48%** | 22 to 27%             |
| 375 kbit/s | 55, 52%     |             | 46%                   |
| 240 kbit/s | 93, 93%     | 90, 90%     | 88 to 91%             |

- On a slow link the queue reaches 64 KiB and the server path takes over. On a middling one it stays below that and is still
  longer than a second.
- Without a cap the director offers each player about 88 kB/s, 0.7 Mbit/s: 55 in position frames, 25 in its own position on a
  realtime lane, 8 in snapshots. The lane has no fallback and was late too: 39 to 53% within 1 s at 500 kbit/s.
- With two others it needs an uplink of about 1.5 Mbit/s without shots, and 2 Mbit/s with them; more with each player. Ofcom reports that 20% of 4G upload
  tests were below 1 Mbit/s (Mobile Matters 2024, from a search extract; the report was not opened).
- **Limits.** The pages were rendered in software, at 7 to 8 frames a second where the game aims at 10. The API kept its data
  in memory. Every link had a cap of its own and the server path had none, which favours fallback.

**One uplink for everything, as on a phone.** The same game with three players, the
director and two others, now with shots, and one cap for the director's WebSocket and all its
peer links together; its few HTTP requests are not capped. The capped path holds up to 1 s of traffic, which was chosen,
as in "narrow". So on a full link messages arrive about 1 s old, close to the limit of 1 s that the shares below use, and
that makes equal runs differ much. At 2.5 Mbit/s f9eb799ef7 got 100% through in both runs.

Lowest and highest over both players and two runs, on afc142671a, which contains #1395, with switches in a throwaway copy
(b0e7025a10, taken back by the next commit):

| What the director's page does                                                 | Uplink      | Positions within 1 s | Events within 1 s | Median age of positions |
| ----------------------------------------------------------------------------- | ----------- | -------------------- | ----------------- | ----------------------- |
| Today                                                                         | 1.0 Mbit/s  | 46 to 51%            | 47 to 53%         | 0.94 s                  |
|                                                                               | 1.25 Mbit/s | 21 to 24%            | 17 to 40%         | 1.24 s                  |
| (a) Names the room by its three ids, not by its whole record                  | 1.0 Mbit/s  | 20 to 45%            | 27 to 43%         | 1.15 s                  |
|                                                                               | 1.25 Mbit/s | 30 to 50%            | 28 to 37%         | 1.06 s                  |
| (b) Its own position once, position frames half as often                      | 1.0 Mbit/s  | 31 to 46%            | 31 to 40%         | 1.06 s                  |
|                                                                               | 1.25 Mbit/s | **99 to 100%**       | **100%**          | 0.47 s                  |
| (a) and (b)                                                                   | 1.0 Mbit/s  | **98 to 100%**       | **99 to 100%**    | 0.46 s                  |
|                                                                               | 1.25 Mbit/s | **100%**             | **100%**          | 0.29 s                  |
| (c) Every message with fallback goes to the server once 16 KiB wait in a link | 1.0 Mbit/s  | 64 to 69%            | 62 to 68%         | 0.83 s                  |
|                                                                               | 1.25 Mbit/s | 43 to 55%            | 40 to 60%         | 0.99 s                  |
| (d) Every message with fallback goes to the server, always                    | 1.0 Mbit/s  | **92 to 100%**       | **94 to 100%**    | 0.38 s                  |
|                                                                               | 1.25 Mbit/s | **99 to 100%**       | **100%**          | 0.28 s                  |

- **Once the traffic fits, everything is on time; before that a saving does not help,** and at 1.0 Mbit/s (a) and (b) alone even look worse than today. What gets through also depends on
  how much crosses to the server: today 68% of the positions did at 1.0 Mbit/s and 33% at 1.25, which fits that the smaller
  uplink does better.
- **The server path is by far the cheaper one for the sender,** since it takes one compressed copy where the peer links take one
  uncompressed copy for each player. Under (d) all positions, all events and 40 to 46% of the snapshots took about 3 to 4 kB/s of the
  uplink, and what stayed on the peer links about 74 to 92 kB/s: the realtime lanes, which have no fallback, among them the
  other snapshots. Without a cap the peer links take about 215 to 236 kB/s today. These are estimates for the 60 s, since the relay
  counted over a longer time.
- **(d) keeps the game as it is,** at its full rate. What it costs was not measured: load on the server, more for each player to
  receive over one connection, and two hops in place of one: without a cap the newest position shown was 0.05 to 0.07 s older at the median and 0.11 to 0.14 s at the 95th percentile, in one run. Here the server stood on the same machine, and neither the
  other players' links nor the server's were capped. **(d) was not tried on a network that loses packets,** nor with more than three
  players.
- **The peer carrier's circuit breaker had a part in all of this.** Ten refusals in a row, a full channel among them, open it for
  10 s (`is-rtc-enqueue-breaker-success.ts`), and then every message goes over at once. Under (d) it did about four fifths of
  the handing over, by calculation. So (c) does not measure a limit of 16 KiB by itself, and today's hand-over probably
  comes partly in bursts of 10 s (inferred). A real rule would choose the server first and not run into it.
- **(a) alone is not the cure:** at 1.0 Mbit/s no more got through than today, and at 1.25 half of the positions were still
  late at best, two runs each.
- **But (a) is waste, and its removal costs the player nothing.** #1407 has repaired it. The game match runtime (`createEnvelope` in
  `packages/shared-web/game/match/rallar-game-match-routing-runtime.ts`) puts the whole room object into every message where its
  type asks for a room reference: name, metadata, who created and changed it. A position message is 2.9 kB with it and 1.4 kB
  without; in one run without a cap the director offered 161 kB/s and not 222 to 242. The object comes in where the room
  state uses a group as a reference (`room-group-state-translation.ts`). The game's own size test expects 1,524 bytes, because
  it passes a plain reference. The wire plan does not list it.
- **(b) has two parts, which were not run apart and not judged by eye.** Sending the director's own position once and not twice is
  probably not noticed: the frame holds it. Half as many frames perhaps is. Positions come 4 times a second and not 7 to 8 here, and the newest one shown is about 0.1 s
  older on a clean link. The director's position goes only in the frame. Offered in one run: 120 kB/s, with (a) 105.

**Rules for the position frames alone are a trade, and not shown to help.** They came first and led to a wrong conclusion: that
the server path cannot help, since it shares the uplink, and that the game must send less. It shares the uplink but is far
cheaper there, and moving the positions alone took the hand-over away from the events. On f9eb799ef7, two runs each, with a limit of 16 KiB unsent in ALM's channel to any one player, or with the rate measured over the last second:

| Rule for position frames | Positions, 1.0 Mbit/s         | Events, 1.0 | Positions, 1.25 Mbit/s        | Events, 1.25 |
| ------------------------ | ----------------------------- | ----------- | ----------------------------- | ------------ |
| Today                    | 22 to 66%                     | 21 to 66%   | 30 to 40%                     | 35 to 41%    |
| 16 KiB, to the server    | 38 to 63%                     | 15 to 22%   | 48 to 72%                     | 14 to 29%    |
| Measured, to the server  | 37 to 68%                     | 16 to 39%   | not run                       | not run      |
| Measured, drop           | 47 to 57%, of a fifth fewer   | 38 to 52%   | 18 to 51%, of a fifth fewer   | 13 to 51%    |
| 16 KiB, drop             | 25 to 66%, of a fifth as many | 6 to 38%    | 31 to 56%, of a third as many | 13 to 23%    |

- At 1.25 Mbit/s the fixed limit brings positions through and events not. Likely, and inferred: with the positions gone the
  channel stays below 64 KiB, so events are no longer handed to the server: 2% of them were, against 39% today. That is why
  (c) moves everything.
- Neither measured rule clearly beat today's build. To drop, the measured rule did better than the fixed one; to hand over,
  it did not. A measured rate is the "doomed send" of the plan's section 5.3 and counts as adaptive.
- The players' shots and hits to the director were not harmed: 97 to 100% arrived within 1 s. They travel the other way. Their
  own positions, on a realtime lane, were on time in 66 to 100% of cases, today and under the rules alike.
- #1395 alone shows no improvement in what gets through. Events offered fell from 28 to about 13 kB/s; the runs before it
  also had more shots.

**A switch that holds brings most of the game back.** On ae5320929f, which contains #1406 and #1407, the repair of (a); three players,
two runs each. The rules are switches in a throwaway copy (500d753ce6, taken back by the next commit). They run on the director's
page only, and leave the circuit breaker out.

**The rule:** once any peer link holds 64 KiB unsent in ALM's channel, today's own limit, every message with fallback goes to the server.
After 15 s in which every link held less than 8 KiB, the peer links are tried again. A try that fails within 10 s doubles the wait, up to 120 s. The first table and the cases below use this wait of 15 s; the one recommended, 60 s, follows after it.

| Uplink, weak 1 to 2 s before the minute | Rule       | Positions within 1 s | Events within 1 s | Seconds of the minute in which most positions were late |
| --------------------------------------- | ---------- | -------------------- | ----------------- | ------------------------------------------------------- |
| 1.0 Mbit/s                              | Today      | 17 to 35%            | 14 to 30%         | 39 to 52                                                |
|                                         | The switch | **86 to 88%**        | **82 to 89%**     | 8 to 9                                                  |
|                                         | Always (d) | 100%                 | 100%              | 0                                                       |
| 1.25 Mbit/s                             | Today      | 49 to 52%            | 43 to 60%         | 28 to 30                                                |
|                                         | The switch | **92 to 95%**        | **92 to 95%**     | 2 to 5                                                  |
|                                         | Always (d) | 100%                 | 100%              | 0                                                       |

- **The late seconds are its price for finding out.** The link has to fill before the switch comes, 3 to 7 s into the measured minute at 1.0 and 12
  to 14 s at 1.25, and again at each try to go back. In the second minute of a weak uplink 0 or 1 second was late.
- **While the uplink stays weak, a first wait of 60 s costs fewer late seconds than one of 15 s,** by about two in two minutes. The way back
  after the uplink is free was not run with it, and comes later by design. Counted over the two minutes that begin with the cap, two runs each, for each of
  the two other players:

| Uplink      | First wait | Positions within 1 s | Until the switch | Late seconds before it | Late seconds from tries | Others |
| ----------- | ---------- | -------------------- | ---------------- | ---------------------- | ----------------------- | ------ |
| 1.0 Mbit/s  | 15 s       | 94 to 95%            | 7 to 8 s         | 2 to 3                 | 3 to 4                  | 0      |
|             | **60 s**   | 95 to 97%            | 4 to 7 s         | 3                      | **1 to 2**              | 0      |
| 1.25 Mbit/s | 15 s       | 94 to 95%            | 11 to 13 s       | 3 to 4                 | 3 to 4                  | 0      |
|             | **60 s**   | 95 to 97%            | 11 s             | 3 to 5                 | **0 to 2**              | 0      |

- **None of the three ways back that were tried comes soon and stays calm.** While only small messages use ALM's channel on a peer link,
  a freed link and a weak one look the same there, so every return is a trial. The uplink was weak for 120 s and then free, two
  runs each; the last row is from the test in which the cap came and went every 60 s:

| Way back                                | Changes in the weak 2 minutes | Back after the uplink was free         |
| --------------------------------------- | ----------------------------- | -------------------------------------- |
| Under 8 KiB for 15 s                    | 13                            | 14 and 16 s                            |
| The same, with the doubling wait        | 5 to 6                        | 1 s, and not within the free 2 minutes |
| Completely empty for 5 s, on 8a7124d1bf | 1 a weak minute               | 11 s, 53 s, or not within the minute   |

- **Staying longer on the server costs little when the server is near:** 5 kB/s into it and 11 kB/s out of it for the room, and
  positions 0.07 s older. The other players then receive 45 to 48 kB/s over the peer links and not 105 to 117. With a server path of 400 ms
  positions were about 0.55 s old at the median, and not 0.13. The server's processor time was not measured.
- **On a good network it stayed quiet, but a page that stalls can trip it.** In two runs of two minutes without a cap it never fired. It
  did fire 4 s after the end of these and other runs, when the harness had held the director's page still and it then sent
  everything at once. With pauses of 1 s every 12 s on purpose nothing happened; with pauses of 3 s one run of two
  switched, for 16 s and without a late message. Asking that the link stays full for 0.5 s gave none in two runs, which is
  too few to tell, and up to 3 points less at the caps.
- **64 KiB leaves little room.** Without a cap one channel held up to 44 kB, and limits of 16 and 32 KiB fired there.

**Where it does not help, or harms:**

| Case                                                            | Positions within 1 s, today | With the switch |
| --------------------------------------------------------------- | --------------------------- | --------------- |
| Peer links at 1.0 Mbit/s, server path weak: 30 kB/s, 400 ms     | 46 to 53%                   | 88 to 92%       |
| Peer links at 1.0 Mbit/s, server path too small: 4 kB/s, 800 ms | 11 to 22%                   | **6 to 7%**     |
| 5% packet loss on the peer links only, 100 to 400 ms, no cap    | 94 to 98%                   | 98 to 100%      |
| The same at 1.0 Mbit/s                                          | 94 to 96%                   | 96 to 99%       |

- **A stated limit: it can hold the worse path,** when the server path carries less than the game needs there, about 5 kB/s. With 4 kB/s both
  builds are unplayable. In both rows the server path had its own capacity beside the peer cap; on a phone they share one. Unsent bytes will probably not show it, since the system's own buffers take them (inferred). A guard would need the age of receipts or of the server's clock samples, which is a measured figure. None was built.
- **Loss alone trips it, and did no harm here:** today's build already sends 95 to 98% over the server then, because the browser slows the
  peer links down. What stays on them, the realtime lanes, arrives after 5 s. The profile's server path cannot lose packets, so
  this does not show that the server is the right place on a phone, whose one radio link loses them for both.
- **A guest with a weak uplink is not helped,** as tried at 240 kbit/s, where 7 to 26% of a guest's shots and 2 to 8% of its positions reached the director within 1 s,
  with and without the switch. Its realtime lanes fill the uplink, and in the two runs with the switch ALM's channel never reached the limit. That weakness is not one of the fallback; it is in `plans/backlog.md`.
- **Not measured:** more than three players (six were tried and this machine cannot carry their pages), a real phone, a distant server.

**What came before on 8a7124d1bf,** with (a) not yet repaired and "empty for 5 s" as the way back: 98 to 99% and 95 to 100% against 54 to 61% and
25 to 57% today, 0 to 1 late events dropped a run against 9 to 25. The switch came about 1 s after the cap, mostly before the
measured minute began, so those shares leave out its first bad seconds.

**Sending less alone, on 8a7124d1bf:** (a) and the director's own position once, at the full frame rate, gave 28 to 43% and 64 to 90%. So
without a rule the frame rate would have to come down.

**Order, from reading.** Events carry their place in the sender's stream on either carrier; a receiver waits up to 3 s for a missing
one and then drops it. Positions are latest-wins. One change of carrier cost at most one event and some late positions; each
further change costs again.

**Where it would live, from reading:** beside `decideBackpressure` in `packages/shared/multicast/web-rtc-overlay-multicast-manager.ts`,
which today asks for every message anew whether every next hop is full; the hand-over is written by
`packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts`, and the breaker must not count its refusals (`is-rtc-enqueue-breaker-success.ts`). At that place the code does not know whether a send has a fallback, and a send over `rtc` alone must not be refused, so that has to be passed down. The plan calls it the carrier choice (section 5.3). #1373 changes other files of the same folder and not
these three. Every send with that fallback would get it: those that name it, as AR Eye Hunter's match does, and those that name no strategy, since it is the default (`browser-typed-message-channels.ts`, `browser-rallar-message-sender.ts`). Among the games that is AR Eye Hunter's match alone today: Grumpy Town and Dropworks top up
their realtime lanes themselves, and Relic Hunters sends over `ws`.

**What an app can learn today about a full link, from reading:**

- It can ask: `rallar.rtc.status()` (`packages/shared-web/browser/rallar-rtc-facade.ts`) gives each channel's unsent bytes, and
  `rallar.messages.readUsage()` (`packages/shared-web/browser/messages/rallar-message-operations.ts`) the time spent congested
  and what became of staged `live` messages. A send's handle ends `superseded`, `expired` or `rejected` with `congested`. The
  [API reference](../../docs/rallar-api-reference.md) describes them under "Congestion" and beside the `live` channel.
- It is not told: no event says that a link became full or free, and no figure says how late messages arrive. A `live`
  message that arrives too late reads as sent at its sender, since it asks no receipt.
- Nothing knows that all links share one uplink, and nothing reduces what is offered: `cadenceMs` is fixed by the app.

**Judgement: one plain correction comes before anything adaptive,** now that (a) is repaired: let a full uplink move what has a fallback to
the server and keep it there, with a first wait of 60 s, doubling to 120 s. It needs no measured figure and brings most of the
game back. (c), which decides again for each message, did not. The price is up to two minutes on the server after the link has
recovered, which is small with a near server. Known limits: the first seconds stay late, a page that stalls can trip it, a server path
that carries almost nothing makes it worse, and a weak guest gets nothing from it. It changes what `rtc` with fallback means, so it
is the maintainer's to decide. (b) is the game's choice.

## A slow device

The step the maintainer asked for (D1357): does ALM fail completely when a device is slow for a while, and how does it come
back? On a good network the browser slowed one page's processor, for 30 s not at all, then as below, then 60 s not at all.
Lowest and highest of three runs each:

| The slowed page and its share of what was due while slow | Slow: a quarter of the speed, 60 s | Overloaded: a twentieth, 150 s                 |
| -------------------------------------------------------- | ---------------------------------- | ---------------------------------------------- |
| It only receives: `live` / `command` over `ws`           | 100% / 100%                        | 0 to 16% / 63 to 100%                          |
| `live` / `command` over `rtc`                            | 100% / 100%                        | 0 to 11% / 8 to 96%                            |
| `live` / `command` with fallback                         | 100% / 100%                        | 0 to 1% / 29 to 57%                            |
| It sends: `live` / `command` it could send at all        | 53 to 78% / 82 to 92%              | 4 to 14% / 14 to 43%                           |
| Its connection                                           | never lost                         | lost in 17 of 18 runs, first after 62 to 131 s |
| **The two other players, with each other**               | **100% / 100%**                    | **100% / 100%**                                |

- **A slow device is only later.** The median command took 64 to 276 ms where it took 13 to 44 ms unslowed.
- **An overloaded device fails, alone.** It gets almost no `live` in time and loses commands. Of the little it still sends, 40 to
  93% of `live` and 68 to 100% of commands arrive, so the others miss that player. Between the two others 2 copies were lost
  in all 36 runs, and they never lost their connection.
- **It comes back by itself, without anyone pressing reconnect.** No page gave up. It was connected again within 0.3 to 43 s,
  mostly while still overloaded, and everything was back to normal 0.5 to 18 s after the browser had lifted the slowdown, which itself took 0.5 to 30 s on
  the frozen page. So an overloaded phase lasted 150 to 180 s.
- **Why it leaves:** the platform ends a connection whose server clock it could not check in time.
- **The cause of the loss was the frozen page.** The worst delay of its timer in a second was 0.7 to 2.7 s at the median and up to 35 s, against under
  0.1 s and at most 0.3 s unslowed. A `live` message lives 1 s and a command 30 s, so no rule for sending could have helped it much.
  This is judgement; no rule was tried.
- **How it was run.** On this one development machine, not on hosted runners as D1357 first had it, with a throwaway
  instrument and without the lane's cells: commit f9eb799ef7 with the changes of ef2aeaa120, which the next commit takes
  back. The machine was replaced during the series: 26 runs had an Intel Xeon at 2.8 GHz and 10 one at 2.6 GHz. Runs
  without a slowed page stood early in the series on the first machine, and at the start and the end on the second: nothing was
  lost in any of the six.
- Four earlier trials of the overloaded page are not in the table; they showed the same.
- **One overloaded run left no record** and was repeated: its page froze for so long that it could not register with the relay.
- **Limits.** The browser slows a page's main thread; its network and WebRTC threads stay fast. The page's load was 5 ms of fixed
  work a frame, which was chosen and not taken from a game. Three runs show a range and no clear difference.

## In short

All of this holds for the commit measured, 9da1c8327.

1. **On a mobile-like network ALM holds.** No `command` was lost in 30 runs, and 89 to 98% of `live` arrived.
2. **On a poor network over `rtc` alone it does not.** 7 to 15% of `live` arrived, 4 to 10% of the `command` copies were
   lost, and about half of the commands ran out of retries at the sender, although most of those had reached everyone.
   Over `ws`, and with fallback to `ws`, no `command` was lost, but a slow one took 2 to 5 s.
3. **Where a connection carries less than it is given, most `live` arrives too late or not at all:** 8 to 33% arrived.
4. **On that narrow network over `ws` the player who only receives falls ever further behind.** Commands sent after the first
   half minute arrived only when the network was good again, and the server sent second copies into the same full connection.
5. **After a network that is too slow for 150 s, every page has given up.** One that only receives stays away until
   something on it asks for the connection. The documents say so; it is still what a player meets.
6. **Whether behaviour that adapts would help was not tested.** Retries, second copies and coming back look like plain
   corrections. `live` on a connection that is too full is open: a plain correction is to be tried first. These are
   judgements; in the baseline no correction was tried except #1379's, twice; the part above tries some. Earlier, D262 found no gain from adaptive retries.
7. **A gap of the instrument, not a pass:** all 300 lane cells passed, but none began a send during a stall. Receipts,
   ordering, carrier hand-over and rejoin after a reload have not been tested against stalls.

**Words.** A _carrier_ is the way a message goes: `ws` through the server, `rtc` from page to page, or `rtc` with fallback to
`ws`. A _command_ is a message that must arrive and is answered with a _receipt_. A _`live`_ message is worth something for 1 s
only, such as a position. A _copy_ is one message for one player: 120 commands to two others are 240 copies. A _lane cell_ is
one of the existing browser tests of ALM.

## What a player would notice, worst first

The order and the costs are judgement. "Small" is one place and its tests, "medium" is several places. Every correction
changes what the product does, so each needs the maintainer's ruling and a comparison against a new run of this profile.

| What the player notices                                                         | Who meets it today                                                                                                                         | Smallest correction                                                                                                                               | Cost                                              | Weakness |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------- |
| The network is back, but the room does not come back by itself                  | A page that only receives; the games as listed in 7                                                                                        | #1379 for AR Eye Hunter and Relic Hunters. For every app: a visible page goes on trying, slowly                                                   | #1379 is merged; for every app small to medium    | 7        |
| Others freeze or jump most of the time on a poor or a full network              | AR Eye Hunter, whose director sends everyone's positions as `live` with fallback; every app with `live` channels                           | Once an uplink is full, send what has a fallback over the server and stay there for a while. The room record in every message is repaired (#1407) | Small to medium, with the circuit breaker         | 4        |
| An action takes seconds, is lost, or is reported as failed although it happened | Lost or falsely failed: apps that send `command` over `rtc` alone. Slow, inferred: AR Eye Hunter's hits and match start too, with fallback | Do not charge a try for a copy that never left. Until then: send with fallback, which lost none here                                              | Small, but it reopens D1346. #1373 may replace it | 1, 2, 5  |
| Others stand still for some seconds after a stall                               | AR Eye Hunter; apps that use `live` over `rtc`, with fallback as well                                                                      | None can be named: the cause is not known. First one run with the browser's transport log                                                         | Small, and it only measures                       | 3        |
| Actions of others come later and later on a narrow connection                   | Nobody known, since #1374. Before it: apps that send large messages over `ws`                                                              | None now. The server would send no second copy while the first still waits                                                                        | Medium: the server does not know what waits       | 6        |

**What the games use, from reading:**

- AR Eye Hunter: `live` for the director's frame of positions and `command` for hits, match start and "Play again", both over
  `rtc` with fallback; shots and each player's own movement on realtime lanes. A player with no
  direct link to the director sends its position as an ALM `notification` over `rtc` alone, best effort.
- Relic Hunters: `command` over `ws`; movement on a realtime lane.
- Dropworks and Grumpy Town: movement on a realtime lane, topped up over `ws`; control messages over `ws` without receipts.
- A realtime lane is an `rtc` channel beside ALM, without order or resends for movement. **This profile measured none.** The
  profile's messages are also not the size of the games' own.

## Other open work this touches

Named, not decided:

- **#1373 (draft)** plans reliable delivery over `rtc` that the two ends own (D1340). It is about the retries and receipts of
  weaknesses 1, 2 and 5, so a correction there may be replaced by it.
- **#1374 compresses every WebSocket of API-v1, and was merged into `main` after the commit measured here.** The profile
  fills its messages with one repeated letter. By a calculation with zlib a payload of 3,900 bytes then takes about 0.1 kB;
  a game's message shrinks too, by less. What that leaves of this baseline on `main`:
  - Every condition over `rtc`: usable. Its messages do not go over a WebSocket.
  - Good, "mobile-like", "poor" and past the limit, over `ws` and with fallback: probably usable, by reasoning. They have no
    limit on bandwidth, so smaller messages should change little.
  - "Narrow" over `ws`: **not usable,** as the run above shows. With fallback one run gave the same share of `live` as the
    baseline.

  Each run now records the server's compression setting, and runs that differ in it are not joined.
- **#1379,** merged since, gives AR Eye Hunter and Relic Hunters 15 minutes of tries; see 7.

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

Past the limit is left out: its pages were disconnected for most of the time, and most of what did not arrive was never
accepted from the sender.

**How late the others arrived,** the worst pair of players in each run, lowest and highest of five seeds:

| Condition and carrier | Median         | 95th percentile |
| --------------------- | -------------- | --------------- |
| Poor, `ws`            | 0.6 to 0.7 s   | 2.0 to 3.9 s    |
| Poor, `rtc`           | 4.3 to 9.4 s   | 9.4 to 24.4 s   |
| Poor, with fallback   | 0.9 to 1.1 s   | 4.2 to 5.1 s    |
| Narrow, `ws`          | 14.0 to 14.1 s | 28.7 to 28.9 s  |
| Narrow, `rtc`         | 2.2 to 2.6 s   | 3.7 to 4.2 s    |
| Narrow, with fallback | 0.9 to 1.0 s   | 2.1 to 3.1 s    |

- **Seen in one log:** the channel to the recipient was full (64 KiB unsent), each copy
  held back was charged as a try, and the message ended after 8 to 10 s of its 30 s. No copy had left the page for that
  recipient. **Counted here:** every copy lost over `rtc` left no trace at its receiver.
- **Inferred:** that the lost copies of this baseline have that cause.
- **Judgement: a plain correction,** since the log shows tries spent on nothing. Do not charge a try for a copy that never left. D1346 kept the limit for ALM 1.0.

### 2. Messages reported failed that had arrived

- Poor over `rtc`: 55 to 77 of about 120 commands ran out of retries. **At least 70 to 87% of those had reached both other
  players.** With fallback it was 0 or 1 message a run.
- 0 in every other condition where it could be measured, which past the limit it could not, except 2 messages in one narrow run over `rtc`. The trial before the baseline had 25 there, so that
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
| Mobile-like, ten runs | 94 to 98%   | 90 to 95%    | 89 to 94%              |
| Poor                  | 71 to 87%   | **7 to 15%** | 32 to 42%              |
| Narrow                | **8 to 9%** | **9 to 12%** | 25 to 33%              |

- On "poor" over `rtc` most of the loss, 3,019 of 4,961 copies, lies outside the stalls and the seconds after them.
- **These are averages of the room.** Narrow over `ws`: the page that only receives got 0.3 to 0.7%, the publishers 14 to 18%.
  Poor over `rtc`: the publishers got 1 to 15%, the page that only receives 11 to 25%.
- By calculation from the workload, not counted: on "narrow" the page that only receives is offered about twice what its `ws` connection carries, and the publishers' own
  just over what theirs do. Capacity alone would therefore cost about a quarter of the `live` copies, by rough
  calculation. About 92% did not arrive in time.
- **Seen in one log:** `live`, `command`, resends and receipts share one ordered channel over `rtc`; on "poor" it filled in
  5 to 6 s and stayed full.
- **Counted:** on "narrow" over `ws` 3,760 of the 5,416 missing copies left no trace at their receiver, and 1,656 were refused
  there as expired.
- **Seen in code: the fixed tools that exist were on.** That they act too late to help is inferred.
  - The profile's `live` channel keeps only its newest value (`retainNewest: 1`) and hands over at most every 100 ms. It
    publishes every 200 ms, so each value is handed over before a newer one could replace it.
  - A value is held back only when 64 KiB wait unsent in an `rtc` channel, or 256 KiB on a page's `ws` connection. At
    240 kbit/s that is 2.2 s and 8.7 s of waiting, for a message that lives 1 s.
  - The age is checked just before a value is handed to the browser or the server's socket. After that nothing takes it
    back. The server looks at how much waits only at a hard limit, where it closes the connection.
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
- The page that only receives got 289 to 300 second copies. **90 to 117 came within the minute: a quarter to a third of the
  353 to 355 `live` and `command` copies its connection carried in it.** All that still waited came within 0.9 s after the
  network was good again, and **69 to 72% of it was second copies.**
- **That page falls ever further behind.** 37 or 38 of its 120 commands arrived within the minute. The 22 to 23 lost ones were
  sent 18 to 29 s into it and came after their 30 s. All 60 sent later arrived only once the network was good again, so a
  longer narrow time would probably have lost most of them too. The other two players lost none.
- Second copies are not a matter of `ws` alone. Of `command`, players received at least 230 to 326 of them on "poor" over `rtc`, for
  about 236 copies due, 133 to 174 there with fallback, and 143 to 184 on "narrow" over `rtc`. Nearly all of those come from the
  pages.
- **Counted:** the copies and the expired commands. **Inferred:** without those copies more commands would arrive in time.
  **Not known:** whether the connection would then keep up, since more `live` could take the room.
- **Judgement: a plain correction,** such as waiting for the first copy to leave before sending a second. It rests on
  the count alone.

### 7. Pages that give up

- The profile's pages use the way back that AR Eye Hunter and Relic Hunters use: six attempts after the
  platform ended the connection. Here that was about 61 s into the bad network.
- Past the limit every page of all 15 runs gave up by itself, 13 to 30 s before the network returned. The room was online
  1 to 3 s after the return and back to normal after 2 to 7 s. The profile presses reconnect for every page then, but 29 of
  the 30 returns of a publisher came from its own next message. The press mattered for the page that only receives.
- **Without that press** (two trial runs on a development machine with changed scripts, so no part of the baseline; one over
  `rtc`, one over `ws`, one schedule): the two players
  who send were back after 0.9 to 2.0 s, because their next message reconnected them. **The player who only receives was not
  back after 172 s.**
- **The games, from reading:** AR Eye Hunter, Relic Hunters and Grumpy Town make six attempts and then show the player a way
  to reconnect. Dropworks goes on trying every 1.5 s.
- **What is written:** the page stays away by design. The API reference says that after six attempts "nothing more is
  attempted; offer the player a button", and that rooms return with the next connection "which the application or its next
  operation opens". D1165 rules that Rallar does not reconnect a page its user had hidden.
- **#1379, merged since the commit measured, changes this point** for AR Eye Hunter and Relic Hunters: 15 minutes of tries in
  place of six. In the same two runs with its code the page that only receives was back after 1.6 and 2.1 s.
- **Judgement: a plain correction,** but of documented behaviour, so it is a choice and not a fault. It rests on the two runs
  without the press and the two with #1379's code.

### What did not fail

- No page lost its connection on "mobile-like", "poor" or "narrow". On "poor" over `rtc` the room still counted as online
  in only 68 to 87% of the seconds, since in each of the others at least one `command` did not reach every player in time; on "narrow" over `ws`, 80 to 82%.

### What was not tested: the lane's cells against a stall

- 300 of 300 cells passed, for receipts, ordering, carrier hand-over and rejoin after a reload; 250 of them on a bad network,
  50 on the good one. A stall came while 28 of them ran. **No send of any cell began
  during a stall.** Whether a copy sent again, or a send already on its way, met one is not counted.
- **Why:** a cell sends within seconds of the change to the bad network, and the first stall comes later.
- **What would close it:** give the cells a schedule of their own whose first stall falls on their sends, and call a cell
  tested only when its record shows a send begun in a stall. That is a small change of the instrument alone, with one new
  run of the cells on "mobile-like" and "poor".

## Is the method sound?

- **Two identical sets should show no clear difference.** "Mobile-like" ran twice on one commit. Of about 200 measures that could be
  tested over the three carriers, **4 came out clear; chance alone allows about 10.** They are small: 2 `live` sends fewer
  over `ws`, 1 and 3 ms of median age over `rtc`, 22 ms of the oldest `live` with fallback. Many measures depend on each other,
  so the count is rough. That one in 20 is expected was written down before the runs; the list of measures was not.
- **What one run of each seed can show:** the 95% interval of the worst pair's 95th percentile of `command` is 562 ms to each
  side over `rtc`, 603 with fallback and 89 over `ws`, on values of 1,200 to 3,000 ms and, over `ws`, 320 to 680. For the
  share of `live` that arrived it is 0.2 to 1.1 points. So a change in lost `live` is easy to see, and one in the tail of
  `command` over `rtc` only when it is large. The plan's 380 ms is from ten earlier runs and is too hopeful for one run of each.
- **The machines differ.** The 30 jobs ran on seven processor models. In 14 of the 15 doubled pairs the two runs had different
  ones; only `ws` seed 4 had the same. So the intervals above hold the machine's share too. The plan now asks that both builds
  of a pair run in one job.

## What this does not say

- Nothing about real phones, slow devices, larger rooms, or joining a room on a bad network. A slow device was measured afterwards; see above.
- Nothing about what adaptive behaviour would gain. No mechanism was tried.
- Carriers are not ranked by small differences, since each ran on other machines. The gaps on "poor" are far larger than
  any difference between two identical runs of "mobile-like", the only condition that ran twice.
- Recovery over `ws` is reported and judges nothing (D1351). On the good network two of its five runs read as not back to
  normal at once.
- The stalls are five schedules, not all a network could have.
