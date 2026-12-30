# A player's WebSocket connection is full: a fixed limit at the server, and no second copy while the first waits

A trial for [Adaptive ALM](../../plans/active/alm-adaptiveness.md) (D1483), started on the maintainer's word of 2026-12-30, "Start both
trials", in answer to "Should I start both trials, to build and measure only?". **It is built and measured only; nothing of it is merged.**
It follows [the trial of sending less](https://github.com/intact-software-systems/ar-eye-hunter/pull/1527) (D1379), which ran one form of it in one condition.

The question: a weak player's WebSocket connection is full. The server keeps writing `live` copies into it, and pages and server send second
copies of messages whose first copy still waits. Do a fixed limit at the server and fewer second copies bring more of the important messages
through in time, in every condition that matters, with nothing clearly worse?

## The weakness on today's `main`

`main` at f79f67a0, unchanged, three players over `ws`, one of them weak with 160 kbit/s each way for 120 s, "mostly `live`", hard text (both
below). Runs that do not count. The server's writes are recorded at its sockets by `full-connection-trial/tap-server-writes.ts`.

| Of the 120 s                                      | Run 1       | Run 2       |
| ------------------------------------------------- | ----------- | ----------- |
| `live` copies the server wrote to the weak player | 1,709       | 1,736       |
| ... into a connection that held 8 KiB or more     | 1,583, 93 % | 1,636, 94 % |
| ... that came in time                             | about 1 %   | about 1 %   |
| `command` copies the server wrote to it           | 791         | 809         |
| ... that were second copies                       | 577, 73 %   | 590, 73 %   |
| Most bytes the server held unsent for it          | 5.6 MB      | 5.0 MB      |
| `command`s to and from the weak player in time    | 42 %        | 48 %        |
| `command`s to it alone                            | 28 %        | 38 %        |

- **Text that shrinks fills no such path.** With text like a game's the same mix used 61 % of the path, and everything came in time. On a path of
  40 kbit/s it is full again: 1,498 `live` copies written, 73 % of the `command` copies second ones, 39 % in time.
- **With RTC and server fallback the server wrote no `live` copy at all** to the weak player: `live` goes from page to page. A limit on `live` at the
  server has nothing to drop there. [#1514](https://github.com/intact-software-systems/ar-eye-hunter/pull/1514) would change that, see "Beside the other open trials".

### What the pilots said about the form

One run each unless two figures are given, on the condition above. **None of them counts.** The server's part was imitated by the recorder, without product code.

| Way, imitated                                         | `command`s in time, both ways | `command`s to the weak player | Second `command` copies written to it |
| ----------------------------------------------------- | ----------------------------- | ----------------------------- | ------------------------------------- |
| Today                                                 | 42, 48 %                      | 28, 38 %                      | 577, 590                              |
| Pages wait 10 s for a receipt, not 2 s (R)            | 56, 45 %                      | 44, 33 %                      | 270, 242                              |
| No `live` copy into a connection that holds 8 KiB (S) | 43 %                          | 29 %                          | 560                                   |
| No second copy at the server while the first waits    | 40 %                          | 27 %                          | 13                                    |
| Both at the server                                    | 54 %                          | 37 %                          | 101                                   |
| R and S                                               | 70 %                          | 74 %                          | 206                                   |
| R and both at the server                              | 81, 78 %                      | 83, 79 %                      | 60, 66                                |

- **The limit on `live` alone brought nothing:** second copies took the freed room.
- **The price of R is a server that refuses.** With the server's send limits set low on a good network, half of the `notification`s came within 4.1 s today
  and within 20.0 s under R, because a refused send also waits 10 s for its next try.
- **5 % lost packets cost R nothing**, neither over `rtc` nor over `ws` (all `command`s in time, 95 % within 0.2 s): a data channel and a WebSocket repair a lost packet themselves.

## The rules

Written and committed before any product code of this trial and before any counted run. A later change is dated and says why. No mark moves after a figure is seen.

### The ways compared

| Way   | What it does                                                                                                                                                             |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A     | Today                                                                                                                                                                    |
| S     | The server writes no `live` copy to a player's WebSocket that holds 8 KiB or more unsent                                                                                 |
| N     | No second copy while the first still waits, at both ends of the WebSocket, see below                                                                                     |
| N + S | Both                                                                                                                                                                     |
| R + S | The earlier trial's way, for reference: a receipt is awaited 10 s, not 2 s, by the option an application already has, with S. Only where the table of conditions says so |

**N at the server.** A connection remembers which messages were written to it since it last held nothing unsent. A second copy of one of them is not
written: the first one is still in the queue or was so a moment ago. A new connection starts with nothing remembered. No figure, no timer.

**N at the page.** Today a page that hears nothing from the server for 2 s sends the message again, three times at most. Under N the try is not made and not charged
while the WebSocket the copy was handed to is still the open one, no refusal came, and less than 10 s have passed. So the three cases which D1379's report names are handled:

- **Refused as `overloaded`:** sent again at the next 2 s mark, as today.
- **A new connection** (reconnect, server restart): sent again at the next 2 s mark, as today.
- **Taken and never answered, or refused without an answer:** sent again after 10 s. The 10 s are R's figure.

N is taken instead of R because of R's price above. It covers sends that ask a `receiver` or `leader` receipt in a room over `ws`, which `command` and `notification` do. It does not touch `rtc`.

- S drops a copy without telling its sender, as D1379 states. `live` asks for no receipt.
- Neither needs a public option, a wire or id format, a limit made weaker, or a database write. If that turns out wrong, the trial stops and the maintainer is asked.

### What decides

- **Named measure:** the share of the `command` copies to and from the weak player, due in the bad time, that arrive within their 30 s. One the page could not offer because it was away counts as due.
- **Smallest gain worth having:** 10 percentage points over A.
- **Deciding places:** "narrow" and "narrow, game text", both over `ws`. A way passes only if its gain is clear and 10 points or more in **both**, and it does no harm in **any** condition.
- **The simplest wins.** S or N alone is taken over N + S unless N + S is clearly better by 5 points or more in a deciding place. R + S is taken over N + S if N + S is not clearly better by 5 points in
  "narrow" and R + S does no harm on "refusing" and "reconnects".
- If no way passes in the deciding places, the other conditions are not run, except "refusing" and "reconnects", which show the price.

### Conditions

Three players, one weak, all send. 15 s settled, 120 s bad, 30 s good again. Everything the weak player sends and receives passes one queue in each direction. Hard text is random letters, which shrink to three quarters.
Game text is records of a game's entities. "Mostly `live`": each player sends 8 `live` of 2,600 bytes and one `notification` and one `command` of 600 bytes a second.

| Condition         | What is bad                                                                       | Carrier             | Ways              | Blocks |
| ----------------- | --------------------------------------------------------------------------------- | ------------------- | ----------------- | ------ |
| Narrow            | 160 kbit/s each way, 1 s of queue                                                 | `ws`                | A, S, N, N+S, R+S | 5      |
| Narrow, game text | 40 kbit/s each way, 1 s of queue, game text                                       | `ws`                | A, S, N, N+S      | 5      |
| Narrow, fallback  | As "narrow"                                                                       | `rtc` with fallback | A, best           | 5      |
| Too much          | As "narrow", 8 `live`, 2 `notification`, 2 `command` a second of 1,400 bytes each | `ws`                | A, best           | 5      |
| Short queue       | As "narrow", 300 ms of queue                                                      | `ws`                | A, best           | 5      |
| Room of 8         | As "narrow", eight players of whom three send                                     | `ws`                | A, best           | 5      |
| Lossy             | 1,000 kbit/s, 5 % of the packets lost each way                                    | `ws`                | A, best           | 5      |
| Good              | Nothing, 60 s                                                                     | `ws`                | A, best           | 5      |
| Slow page         | One page's processor slowed six times, 60 s, good network                         | `ws`                | A, best           | 5      |
| Refusing          | The server's send limits set low, 60 s, good network                              | `ws`                | A, best, R+S      | 5      |
| Reconnects        | One player's WebSocket is cut every 15 s, 60 s, good network                      | `ws`                | A, best, R+S      | 5      |

"Best" is the simplest way that passes in the deciding places, or N + S if none does. The 5 % loss over `rtc` is not run again: N and S do not touch that carrier.

### Watched, and what counts as harm

Against A, clear by the interval below, in any condition:

| Watched                                                                                                | Harm from                              |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| `command`s in time, weak player's or, on a good network, everybody's                                   | 1 point fewer on good networks, else 5 |
| `command`s that arrive within 5 s, the same players                                                    | 5 points fewer                         |
| `notification`s in time, the weak player's own and those to it, each alone                             | 5 points fewer                         |
| `live` in time to and from the weak player                                                             | 5 points fewer                         |
| Healthy players among themselves: `live`, `command`, `notification` in time                            | 1 point fewer, each                    |
| Share of the bad time the weak player is in the room                                                   | 5 points less                          |
| `command`s reported failed that every player had, in % of the `command`s                               | 5 points more                          |
| Seconds after the bad time until at most one `live` or `command` copy in twenty is late or missing     | 5 s more                               |
| Runs in which the weak player kept under 5 % of a healthy player's `live` and that player was not told | More runs than under A                 |

- Reported without a mark: second copies and `live` copies the server wrote, the most bytes it held unsent, the processor's load.
- With this many watched measures one is expected to look worse by chance, so a clear harm is run a second time before it counts (section 7).

### Runs

- One run of every way makes a block. A run has no seed, so blocks take the place of seeds; the order turns by one place from block to block. Lost packets are drawn by the firewall, without a seed.
- A difference is **clear** when the mean of the five differences, block by block, is further from zero than 2.78 times their standard deviation divided by the square root of 5.
- Where the named measure is close, or a watched one is clearly worse, five more blocks are run in the reverse order. Each block is averaged with its second run first, so five values remain. That judgement is final. The named measure is **close**
  when its interval holds 10 points, or holds zero with a mean of 5 points or more.
- One run at a time on this container's machine, four processors, nothing else running. The load is recorded in each file.
- A run is void only when a player did not get into the room before the bad time, a page crashed, or the machine was more than 90 % busy. Void runs are listed and run again. No other run is left out.
- The figures are recomputed from the raw files by someone else's code.

**Deviations from section 7 of the plan**, as in D1379: a network of its own in the operating system for each player and not the severe profile's relays, since those limit each connection by itself; blocks in place of seeds; no added
delay, which this kernel cannot make. All ways run from one commit, switched by settings that exist only on the trial's branch.

### Beside the other open trials

Read on 2026-12-30. None of them measures what is measured here. N changes the page's outbound runtime and its store lane, two files that #1512 changes too, so the second of the two to land merges by hand.

- **#1512**, a `command` keeps its time: `rtc` only. N gives the same idea to `ws`: a copy that waits charges no try.
- **#1513**, a room stays online: it changes when a page ends a slow connection. Under it the queue is not thrown away after 70 s, so the server would hold even more for a weak player than the 5 MB above. S and N limit that.
- **#1514**, `live` goes over the server while a peer link stands still: a healthy player whose link to the weak one is full then sends all its `live` through the server, which writes a copy to the weak player's connection. That is the case S is for. Today, with
  fallback, S has nothing to drop.
