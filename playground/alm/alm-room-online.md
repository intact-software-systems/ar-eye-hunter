# A room stays online on a bad network

**Build none of the three forms** (D1447, a recommendation and not a ruling). A page keeps ending its connection after 50 s of failed clock requests, as D1199 decided. K1 leaves a room with two hosts. K2 keeps the weak player in the room, who then receives less than today over ten bad minutes. Under K4 a guest with slow answers leaves and returns about every minute, and over ten bad minutes the others miss the player as long as today. A player who was thrown out because the server's answers were slow comes back by itself once they are fast again.

A trial for [Adaptive ALM](../../plans/active/alm-adaptiveness.md), sections 5.1, 5.2 and 7. It follows the [trial of sending less](alm-shed-trial.md) (D1379). No code of it is on `main`. The working report, with the rules as they were dated, the harness and the tested code, stands at `645d1dccc`, on the branch of [#1513](https://github.com/intact-software-systems/ar-eye-hunter/pull/1513).

[The values file](alm-room-online-values.csv) has the figures run by run for the slow host, the two and the ten minutes, the server's list, K4, the return and the way back. These stand only in the working report: rooms of 5 and 8, the dead connection, a slow guest under K2, late messages, and the age of what waits on the server.

**The question.** When a player's network is bad for a while but still carries messages, does the player stay in the room?

**What happens today.** The page itself ends the connection about 70 s into the bad time, although messages still come through. Its requests for the server's time have failed for 50 s (`MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST`). It comes back later and loses the connection again.

## The three forms

| Name | What it does to the 50 s rule                                                                                                              | Result                                                                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1   | The rule goes                                                                                                                              | Out: with answers 1.5 s late the slow host and its successor both host for 48 s, on `main` for 0 to 2 s. With 2.5 s it is more than 130 s, on `main` 29 to 44 s |
| K2   | The rule stays only for a page that directs a room, so a slow host is still replaced                                                       | Not proposed: good for 2 minutes, worse than `main` for what the player receives in 10                                                                          |
| K4   | As K2, and any other page drops the socket after those 50 s and connects again at once. Its session goes on, so the page is not thrown out | Fails its mark for a slow guest: the others see that player leave and return again and again                                                                    |

There was no K3. One more idea, P in the working report, was not built: to send the traffic that keeps a room online first. In a room of 3 that traffic needed no protection. It is about 4 % of the narrow path without receipts, and every renewal of the presence was answered while the connection stood. Receipts take another 9 % over `ws` and up to 25 % with fallback. In larger rooms this can change, since the server answers each renewal with the whole room: 6.7 kB with 3 players, 9.8 with 5 and 14.5 with 8. With 200 it would be about 310 kB every 20 s, three quarters of such a path (calculated only).

## K2: the player stays, and the queue grows

**Bad for 2 minutes.** Three players, one of them behind 160 kbit/s each way with a queue of 1 s. Five pairs a carrier, against `main` at 664c41f6f. The difference is in points, with its 95 % interval.

| Carrier       | Measure                     | `main`     | K2         | Difference  |
| ------------- | --------------------------- | ---------- | ---------- | ----------- |
| `ws`          | In the room, by its own app | 58 to 76 % | 100 %      | +34.7 ± 9.2 |
| `ws`          | The weak `command`s in time | 43 to 51 % | 64 to 66 % | +17.3 ± 4.1 |
| With fallback | In the room, by its own app | 58 to 65 % | 100 %      | +40.1 ± 3.9 |
| With fallback | The weak `command`s in time | 52 to 65 % | 77 to 90 % | +23.2 ± 6.0 |
| `rtc` alone   | In the room, by its own app | 100 %      | 100 %      | 0           |
| `rtc` alone   | The weak `command`s in time | 70 to 76 % | 75 to 80 % | +2.3 ± 3.5  |

The weak `command`s are those to and from the weak player. Over `ws` the whole gain is in what the player sends.

**By the server's own list the gain is smaller.** In three further pairs over `ws` the server listed the weak player in 90, 91 and 93 % of the readings on `main` and in all of them under K2. It keeps listing a player for a while after the connection has ended.

**The other marks for K2:**

- A dead connection was found as quickly as today, after 13.1 to 25.2 s. A slow Dropworks host was replaced within the limits.
- A slow guest in AR Eye Hunter played its match to the end in six of six runs. On `main` it was thrown out in six of six.
- The healthy players got all their `command`s, and at least 99.4 % of their `live` in time.
- **A slow guest in Dropworks failed its mark at first:** with answers 1.5 s late the host dropped it after 62.8 to 63.8 s, where 61.2 s was the limit, and then counted it again. The cause was a fault of the presence renewal, see below. With that repaired the host counts the guest all the time. The price, in two pairs: a round of both ends about 0.8 s later for the host than its round alone.
- **One mark failed by its letter on both builds:** some messages reached the app shortly after their lifetime, `live` up to 0.54 s late under K2 and up to 0.67 s on `main`. In the worst run of each it was 44 and 151 of them.
- **Rooms of 5 and 8, over `ws`,** three pairs each: `main` lost the connection in all six runs, K2 in none. The weak player received slightly fewer `command`s in time under K2.

**Bad for 10 minutes.** The share of `command`s that arrive within their 30 s, one figure for each run. Read, not judged.

| Carrier       | Build  | The weak player receives | It sends                 | In the room              | Connection lost     |
| ------------- | ------ | ------------------------ | ------------------------ | ------------------------ | ------------------- |
| `ws`          | `main` | 11.9, 11.6, 14.4, 12.4 % | 64.0, 63.0, 62.5, 62.2 % | 70.8, 70.1, 70.9, 69.6 % | 8 times in each run |
| `ws`          | K2     | 4.2, 6.0, 5.2, 4.3 %     | 95.5, 96.7, 96.5, 95.3 % | 100 %                    | never               |
| With fallback | `main` | 71.3, 75.6 %             | 33.4, 33.8 %             | 55.4, 59.1 %             | 7 times in each run |
| With fallback | K2     | 37.8, 35.1 %             | 38.3, 52.3 %             | 90.9, 91.0 %             | once in each run    |
| `rtc` alone   | `main` | 70.0 %                   | 72.8 %                   | 100 %                    | never               |
| `rtc` alone   | K2     | 66.1 %                   | 76.0 %                   | 100 %                    | never               |

- **Over `ws` under K2 the player receives none of the others' `command`s in time in 6 to 8 of the 10 minutes.** On `main` some arrive in every minute.
- **The cause is a queue on the server,** measured with fallback and concluded for `ws`. The server writes every message to the socket, and the path takes fewer than arrive. With fallback under K2 the median age of what comes down the socket grew from 1 s to 225 s in 7.5 minutes; on `main` it stayed at 1 to 13 s (one run each; the run meant to show it over `ws` recorded no ages). A message older than its lifetime is dropped on arrival.
- **So the 50 s rule does something nobody meant it to do:** each time it ends the connection the server throws that queue away, about every 72 s. Without the rule the queue ends only when the server closes the socket because it is full, about every 295 s over `ws` in these runs; the session goes on over a new socket, so the table counts no loss. That is why K2 is not proposed.

## K4: a new socket instead of a lost session

**A guest whose every answer comes 1.5 s late, on a path that is otherwise good.** Three pairs a row, against `main` at 3f783e11e. The mark for this case (mark 4) was written before the runs. It asks that the others see this player gone no longer than on `main`, that AR Eye Hunter says "lost signal" no more often, and that a Dropworks host does not count the guest as gone again and again.

| What is seen                                              | `main`                                      | K4                                                 |
| --------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------- |
| 3 players over `ws`, 5 minutes: the others miss the guest | once, for the 253.6 s to the end of the run | five times, about 6 s each, 30.4 s in all          |
| The same: `command`s it receives in time                  | 21.8 to 22.0 %                              | 88.3 to 88.7 %                                     |
| The same: `command`s it sends in time                     | 21.7 %                                      | 100 %                                              |
| AR Eye Hunter: seconds with a new pose of the guest       | 33.5 to 34.1 %                              | 87.1 to 90.6 %                                     |
| AR Eye Hunter: the host is told "lost signal"             | once in a match                             | **three times in a match**                         |
| Dropworks: the host counts the guest as gone, in 160 s    | once, for good                              | **twice, for 10.5 to 11.1 s each, three of three** |

- **K4 fails this mark** by both games. The others do see the guest much longer than on `main`, but it goes and comes every minute. In one of the two recorded AR Eye matches the third "lost signal" came just as the match ended.
- For this one case K4 is still the better of the two for the slow guest: it plays on, with gaps.
- "Lost signal" was recorded in two of the three AR Eye runs of each build.
- What the others send the guest while it is off the list for those 6 s it never gets, and the sender reads `acknowledged`, 59 or 60 `command`s a run. On `main` that is 466 or 467.

**Ten bad minutes over `ws`, one pair,** the conditions of the table above:

| Measure                        | `main`          | K4              |
| ------------------------------ | --------------- | --------------- |
| `command`s it receives in time | 13.3 %          | 11.4 %          |
| `command`s it sends in time    | 63.5 %          | 85.8 %          |
| In the room, by its own app    | 70.1 %          | 96.1 %          |
| The others miss it             | 8 times, 50.2 s | 8 times, 48.9 s |

**The mark for what the others see fails here as well,** as far as one pair shows: they miss the player as long and as often as today, although its own page counts it in the room for 96 % of the time. The page counts only a lost session, not a dropped socket. Once in this run K4 lost the session as well. Not run, since K4 had already failed: the further pairs, and the rows with fallback, for 2 bad minutes, for a dead connection and for a slow host. The session that coordinates the work had set beforehand that K4 is the last form.

## A player thrown out by slow answers comes back by itself

A page is refused while the server's answers take longer than about 0.87 s. That is ruled (D1199). The question here is what happens afterwards. Run on `main` at f0697b8c7: every answer of the server takes longer for a while and is then fast again.

| Where                | Slower by  | For    | Thrown out after | Back after the answers are fast again |
| -------------------- | ---------- | ------ | ---------------- | ------------------------------------- |
| Measuring room, `ws` | 1.5 s      | 2 min  | 66.0 to 66.3 s   | 2.4, 1.7, 1.5 s                       |
| Measuring room, `ws` | 1.0 s      | 2 min  | 67.0 to 67.2 s   | 2.2, 4.4, 1.7 s                       |
| Measuring room, `ws` | 1.5 s      | 10 min | 66.1 s           | 0.8 s                                 |
| Measuring room, `ws` | 1.0 s      | 10 min | 67.2 s           | 1.8 s                                 |
| Measuring room, `ws` | 0.5, 0.8 s | 2 min  | not thrown out   |                                       |
| AR Eye Hunter, guest | 1.5 s      | 90 s   | 53.3 to 56.6 s   | 4.7 to 6.3 s, by the text of its page |
| Dropworks, guest     | 1.5 s      | 90 s   | 53.8 to 54.3 s   | 1.6 to 1.7 s, counted by the host     |

- **It came back in all 14 runs in which it was thrown out,** in the measuring room on the server's list and on the pages of the others. In AR Eye Hunter it saw the end of the match.
- **How:** AR Eye Hunter and the measuring room use `startRejoinAfterSuspension`, 11 of the 14 returns. It tries again at most 8 s apart, and by the code it stops after 15 minutes of attempts and waits; time with the page hidden does not count, and a refusal such as 401, 403 or 404 ends the attempts at once. Dropworks has its own way back (`apps/dropworks/src/multiplayer/workshop-connection.ts`), the other 3. Nothing longer than ten minutes was run.
- An app that has neither stays out until it connects itself, as [the limits page](../../docs/rallar-alm-limits.md) says.
- **What the player reads is less good.** AR Eye Hunter says "Entering the arena…" and about 11 s later "Could not enter the room. Check your connection and retry." It goes on trying and does not say so, nor that the connection is too slow. Dropworks says "Waiting for the host to reconnect…", although it is the player's own connection that is gone. Both are in the backlog.

## What stays open

- **The queue on the server is the thing to repair,** not the clock's rule. A form that lets the server drop what is too old before it is written, or write less than the path takes, needs a trial of its own. Holding back at the server is ruled out for 1.0 (D1400).
- **What a player misses while it is off the list** can be read as `acknowledged` by the sender. That is a stated limit (D1221). [The way back into the room](alm-way-back.md) asked whether that time can be shorter after a connection that really broke. A shorter way was tried and brought nothing.
- **A fault of the presence renewal,** found on the way. For a guest without an account the page reads the guest's own record and only then renews the room. Where the two do not fit into the time a game gives a round, 2.5 s in Dropworks, the round is cut and begun again. In two of three runs of a slow Dropworks host on `main` the renewals were cut every 2.8 s from the 48th second on, and in one of them the host lost its presence that way before its connection ended. D1492 ([#1595](https://github.com/intact-software-systems/ar-eye-hunter/pull/1595)) repairs it for guests, apart from this trial. A player with an account meets the same limit: with K2, Grumpy Town's settings (2 s a round, 11 s of lease) and answers 1.5 s late, two rounds in a row were cut about every 22 s and the third passed. The player never left the server's list in three runs of 150 s, with less than 2 s to spare had one more round been cut. On `main` the connection ended after 66 s, by the 50 s rule. What is left of it is in the backlog.

## Limits

- One machine, Chromium pages, a simulated network, one PostgreSQL server, one API server. No phone, no mobile network, no loss except where named.
- **"Answers 1.5 s late" means the round trip.** Over the WebSocket half of it was on each way. Over HTTP the request reached the server that much later and the answer came at once. So a request that a page gave up had often not reached the server. For a server that is slow after it has the request, the rows of slow hosts and slow guests can differ.
- Rooms of 3; K2 also with 5 and 8. Nothing above 8 was run.
- The ten-minute rows are one to four runs, the return rows one to three.
- K2 changed three times during the trial: the repaired presence renewal, a host whose room had ended, and a room that had lapsed from the page's cache. With fallback the last build brought 5.6 ± 6.7 points fewer `command`s in time than the first over all runs, and the same in runs made in turn.
