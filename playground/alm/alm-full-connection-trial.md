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

### A fault of `main` found on the way: a weak upload switches the download's compression off

While a compressed frame of a client has arrived only in part, the server's own sends to that client go out uncompressed. Shown alone, with the socket adapter of `main` on Bun 1.4.5 and a raw client that sends half a frame
([`compression-probe/`](full-connection-trial/compression-probe/client.ts)): the same text took 29 to 164 bytes before and after, and 2,149 while the half frame waited, with either setting of the compression.

- A player with a weak upload nearly always has a frame half arrived. In the pilot at 40 kbit/s with game text the weak page received 1.42 million characters in 0.60 MB, about 2.4 to 1; on a path that was not full about 8 to 1.
- The cause lies in Bun by its behaviour; its code was not read, nor a newer version tried. Nothing is built for it here.
- Every way compared here has the fault, so the comparison is fair. **For the marks:** if it is repaired later, the same narrow path is less full, and the deciding place "narrow, game text" at 40 kbit/s may no longer be a full connection. What S and N are worth there would have to be measured again.
- Another session follows it up.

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
  and within 20.0 s under R, because a refused send also waits 10 s for its next try. In the same two runs more `command`s came in time under R, 70 % and not 47 %: which sends that server refused was chance, and the condition was rebuilt (below). In the rebuilt one 86 % of the `command`s came within 5 s today and 52 % under R + S.
- **5 % lost packets cost R nothing**, neither over `rtc` nor over `ws` (all `command`s in time, 95 % within 0.2 s): a data channel and a WebSocket repair a lost packet themselves.

## The rules

First written and committed on 2026-12-30 before any product code (a822c4a55). An independent reviewer then found 23 points in them, and the plan's coordinating session named three conditions.
**What follows is the changed form, of the same day, before any counted run.** "What changed" lists every change. From here on no mark moves after a figure is seen.

### The ways compared

| Way   | What it does                                                                                                                                                   |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Today                                                                                                                                                          |
| S     | The server writes no `live` copy to a player's WebSocket that holds 8 KiB or more unsent                                                                       |
| N     | No second copy while the first still waits, at both ends of the WebSocket, see below                                                                           |
| N + S | Both                                                                                                                                                           |
| R + S | The earlier trial's way: a receipt is awaited 10 s, not 2 s, by the option an application already has, with S. **For reference only; it is never chosen here** |

**N at the server.** The server remembers which receipted messages it wrote to a connection and are still in its queue of unsent bytes. A second copy of one of them is not written, and counts as sent: like today, it uses up one of the server's three tries. A copy whose bytes have left is forgotten, so the memory holds no more than what waits.
What the operating system still holds is not seen. A copy may be held back some time after it has left, never before: a write that also empties the socket hides bytes from the count. On a real path at 160 kbit/s 22 % of the writes did, and it was 2.1 s at the median, 3.6 s at most; the larger that share, the longer.

**N at the page.** Today a page that hears nothing from the server for 2 s sends the message again, three times at most. Under N the try is not made and not charged while the WebSocket the copy was handed to is still the open one, no refusal came, and less than 10 s have
passed. So the three cases which D1379's report names are handled: a refused send and a send on a lost connection go again at the next 2 s mark, as today; and so does one that the server refused without a word, once it has answered anything that was sent later. One that is never answered, with nothing later answered either, goes again after about 10 s.

- N covers sends that ask a `receiver` or `leader` receipt in a room over `ws`, which `command` and `notification` do. It does not touch `rtc`.
- **Stated prices.** S drops a copy without telling its sender. Since the player then refuses fewer copies as too old, its report that it keeps no `live` (D1432) may come more rarely; that is watched. Under N a page gives a silent send up later, at its deadline and not after 8 s, so fewer sends are "reported failed" without more of them arriving.
- Neither needs a public option, a wire or id format or a database write. If that turns out wrong, the trial stops and the maintainer is asked.

### What decides

- **Counted copies.** On a narrow path only messages due in the first 120 s of its 150 s, so that the whole 30 s of a `command`'s life lie on the bad network. What was due in the last 30 s is reported apart and judges nothing.
- **Named measure:** the share of `command` copies that arrive within their 30 s, taken for those from the weak player and those to it, and then the plain mean of the two. One the page could not offer because it was away counts as due.
- **Smallest gain worth having:** 10 percentage points over A.
- **Deciding places:** "narrow" and "narrow, game text", both over `ws`. A way passes only if its gain is clear and its mean 10 points or more in **both**, and it does no harm in any condition.
- **The simplest wins,** in the order S, N, N + S. A later one is taken over an earlier one that passes only if it is better by a clear mean of 5 points or more in a deciding place.
- **"Best"** is the way so chosen, or N + S if none passes. If it does harm in a later condition, it does not pass. The next way in that order that passed the deciding places is then run in all conditions.
- If no way passes in the deciding places, only "refusing", "refusing silently" and "reconnects" are run besides, which show the price.

The two places are alike: both paths are full downwards, and in the pilots both connections were ended after 65 to 70 s by the page's own 50 s rule. So two passes are not two independent proofs. #1513 would take that rule away, and what is found here may not hold after it.

### Conditions

Three players, all sending, one of them weak, unless stated. 15 s settled, the bad time, 30 s good again. All traffic of the weak player passes one queue in each direction. Hard text is random letters, which shrink to three quarters; game text is records of a game's entities.
"Mostly `live`": each player sends 8 `live` of 2,600 bytes and one `notification` and one `command` of 600 bytes a second. The **named player** is the one that the condition spoils.

| Condition             | What is bad                                                                                                                                 | Named player | Carrier             | Ways              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------- | ----------------- |
| Narrow                | 160 kbit/s each way, 1 s of queue, 150 s                                                                                                    | The weak one | `ws`                | A, S, N, N+S, R+S |
| Narrow, game text     | 40 kbit/s, 1 s of queue, 150 s, game text                                                                                                   | The weak one | `ws`                | A, S, N, N+S      |
| Narrow, fallback      | As "narrow"                                                                                                                                 | The weak one | `rtc` with fallback | A, best           |
| Too much              | As "narrow", 8 `live`, 2 `notification`, 2 `command` a second of 1,400 bytes each                                                           | The weak one | `ws`                | A, best           |
| Short queue           | As "narrow", 300 ms of queue                                                                                                                | The weak one | `ws`                | A, best           |
| Room of 8             | As "narrow", eight players of whom three send. More receivers; the weak path is no fuller                                                   | The weak one | `ws`                | A, best           |
| Many senders          | As "narrow", five players send 4 `live` a second to a sixth, weak one that only receives. Seven senders were more than this machine carries | The weak one | `ws`                | A, best           |
| Lossy                 | 1,000 kbit/s, 5 % of the packets lost each way, no added delay, 150 s                                                                       | The weak one | `ws`                | A, best           |
| Good                  | Nothing, 60 s                                                                                                                               | None: all    | `ws`                | A, best           |
| Slow page             | One page's processor slowed six times, 60 s                                                                                                 | The slowed   | `ws`                | A, best           |
| Refusing              | The server admits 5 sends a second and one more of each stream, 60 s, so it refuses now and then                                            | None: all    | `ws`                | A, best, R+S      |
| Refusing silently     | The same, and it may say so once a second only                                                                                              | None: all    | `ws`                | A, best           |
| Reconnects            | Every 15 s for 120 s one player's network is silent for 4 s, then its connections end                                                       | The cut one  | `ws`                | A, best, R+S      |
| Burst after reconnect | As "reconnects", and the cut player's application offers 60 `command`s at once when it is connected again                                   | The cut one  | `ws`                | A, best, R+S      |

**"Refusing silently" is reported and judges nothing.** The server is silent there only because its budget of answers is set to 1 a second for each connection; by default it is 10. Decided after pilots of A and R + S and before any run of N, and it eases the test for N; the report says
so in its first answer, beside the figure. **"Burst after reconnect" shows the same with the default budget, and it judges:** in the pilot under A every one of seven bursts left 4 to 21 refusals without an answer, 53 of 134. The refusals left without an answer are counted in every condition.

Five blocks each. If a way passes, one more is run for [#1514](https://github.com/intact-software-systems/ar-eye-hunter/pull/1514): "narrow, fallback" on a build that adds its page code to this one, with and without the best way. It is reported, and judges nothing.

### Watched, and what counts as harm

The named player's copies, or everybody's where none is named. Harm is a clear difference against A whose mean is at least the mark. A share that has nothing to count in a condition is not judged there.

| Watched                                                                                                                                     | Harm from                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `command`s in time from the named player, and to it, each alone                                                                             | 1 point fewer on "good", "slow page" and "lossy", else 5                             |
| `command`s that arrive within 5 s                                                                                                           | 5 points fewer                                                                       |
| `notification`s in time from it, and to it, each alone                                                                                      | As `command`s                                                                        |
| `live` in time from it, and to it, each alone                                                                                               | 5 points fewer. To a narrow path about 1 % come today, so it can fail only elsewhere |
| Players not named, among themselves: `live`, `command`, `notification` in time                                                              | 1 point fewer, each                                                                  |
| Share of the bad time it is in the room: away is from the moment the application is told that it left until it has entered again            | 5 points less                                                                        |
| Share of the server's own room lists, read once a second, that name it                                                                      | 5 points less                                                                        |
| `command`s said to have failed that everybody had, of all `command`s                                                                        | 5 points more                                                                        |
| `command`s said to be acknowledged that somebody never got                                                                                  | 5 points more                                                                        |
| Seconds after the bad time, 30 at most, until no later second has more than one `live` or `command` copy in twenty over 1 s late or missing | 5 s more                                                                             |
| Longest time in which a sender had no `live` value kept by it and was not told so                                                           | 30 s more, which is how soon the report repeats                                      |

- Reported without a mark: `command`s due in the last 30 s; seconds until a failed `command` is said to have failed; second copies and `live` copies written, and the most bytes the server held unsent; the processor's load in the bad time.
- A watched measure whose interval reaches past its mark without a clear harm is listed as "not shown to be harmless".
- With this many measures one is expected to look worse by chance, so a harm is run a second time before it counts.

### Runs

- One run of every way makes a block. A run has no seed, so blocks take the place of seeds; the order turns by one place from block to block. Lost packets are drawn by the firewall, without a seed.
- A difference is **clear** when the mean of the five differences, block by block, is further from zero than 2.78 times their standard deviation divided by the square root of 5. Otherwise it is close (section 7).
- Five more blocks, each in the reverse order of its first, follow where the named measure against A, or a comparison of 5 points between two ways that both pass, is close in a deciding place, and for a harm. Each block is averaged with its second run first, so five values remain.
  That judgement is final.
- One run at a time on this container's machine, four processors, nothing else running.
- A run is void only when a player did not get into the room, a page crashed, with fallback a peer link was missing before the bad time, or the machine was more than 90 % busy in the bad time. Void runs are listed and run again. No other run is left out.
- The figures are recomputed from the raw files by someone else's code.

**Deviations from section 7 of the plan**, as in D1379: a network of its own in the operating system for each player and not the severe profile's relays, since those limit each connection by itself; blocks in place of seeds; no added
delay, which this kernel cannot make. All ways run from one commit, switched by settings that exist only on the trial's branch.

### What changed, 2026-12-30, before any counted run

- **The bad time of a narrow path is 150 s, of which 120 count.** In the pilots 42 of 68 and 60 of 92 `command`s that reached the weak player in time under A came after its path was free again. Without that tail 10 and 18 % of those due came in time, not 28 and 38 %.
- **The two directions are averaged and also judged alone.** One pooled share let a gain one way hide a loss the other way.
- **R + S can no longer win.** It is not run in most conditions, so it could have won untested.
- **"Refusing" was a lottery:** one stream of each player had a reserved place and the others none. Now every stream has the same.
- **"Reconnects" cut a connection for 0.1 s and lost nothing that a second copy repairs.** Now the network is silent for 4 s first.
- **New conditions:** "refusing silently" and "many senders", and the run beside #1514.
- **Measures:** own definitions for the time in the room, the time until good again and the report that no `live` is kept; false acknowledgements and the time to a failure are new. A second look follows section 7 again; the first text narrowed it.
- **"Refusing silently" judges nothing,** for the reason given under the conditions. **"Burst after reconnect" was added and judges.**
- **N was repaired after the review of its code, before any run of it.** At the page a send is no longer awaited once the server has answered a later one on the same WebSocket, so a refusal without an answer costs no 10 s. At the server a copy counts as waiting only until its bytes have left, not until the connection was seen empty.
- A code name of a condition pointed at the wrong path, and the judge now refuses any number of blocks but 5 or 10.

### Beside the other open trials, and earlier rulings

Read on 2026-12-30. None of the trials measures what is measured here. N changes the page's outbound runtime and its store lane, two files that #1512 changes too, so the second of the two to land merges by hand.

- **#1512**, a `command` keeps its time: `rtc` only. N gives the same idea to `ws`: a copy that waits charges no try.
- **#1513**, a room stays online: it changes when a page ends a slow connection. Under it the queue is not thrown away after 70 s, so the server would hold even more for a weak player than the 5 MB above. S and N limit that.
- **#1514**, `live` goes over the server while a peer link stands still: a healthy player whose link to the weak one is full then sends all its `live` through the server, which writes a copy to the weak player's connection. That is the case S is for. Today, with
  fallback, S has nothing to drop.
- **D828**, "Keep 2 s, state the limit", is about the server's own resend. N at the server keeps the 2 s and skips a try whose first copy still waits, but it changes what that ruling left alone, and question 7 of the plan's section 9 is open. So N and S are the maintainer's to decide, whatever the figures.
- An application that sets its own time to wait for a receipt: whether N's 10 s may stand above it (ruling 1) is part of that question.
