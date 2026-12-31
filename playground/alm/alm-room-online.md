# A room stays online on a bad network

> **The trial is finished and none of its forms is proposed.** The code of K2 on this branch is not to be merged. D1199 is unchanged. This is the working report; a shorter one, with D1447, is written for `main`.

Trial for the plan [Adaptive ALM](../../plans/active/alm-adaptiveness.md), sections 5.1, 5.2 and 7. It builds on the trial of sending less (D1379, `playground/alm/alm-shed-trial.md`). Decision id reserved: D1447. Local only; nothing here is approved to ship.

**The question.** When a player's network is bad for a while but still carries messages, does the player stay in the room?

**What is known, from that trial** (`main` of 2026-12-26): over `ws` the page lost its connection in all 30 judged runs, about 70 s into the bad time. The page itself ended it, because its clock requests had failed for 50 s (`MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST`, D1199). Messages still came through at that moment, late.

## The rules of the comparison

Written on 2026-12-28 on `main` 664c41f6f, after one short trial of the instrument (15 s of bad time) and before any counted run and any product code. A later change is dated and says why.

### What is compared

| Name | What it does                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------------ |
| A    | `main` 664c41f6f                                                                                                         |
| K1   | The plainest repair: a connection that still brings messages is not ended because clock requests fail                    |
| K2   | K1, and after the same 50 s the page gives up what needs the exact time, such as hosting. Only if K1 fails the slow host |
| P    | The best of these, and the traffic that keeps the room online goes first. Only if the others are not enough              |

K2 is expected to be needed: D1199 has the 50 s for a host whose answers take 1.5 to 2.5 s. Such a host also carries messages, so K1 cannot tell it from the case here. If a run shows that, K1 is out.

### What decides

- **Named measure:** the share of the bad time in which the weak player is in the room, as its app sees it: from the loss until it has entered again counts as away.
- **Smallest gain worth having:** 10 percentage points over A.
- **Clear:** five pairs, the arms alternating. The mean of the five differences is further from zero than 2.78 times their standard deviation divided by the square root of 5 (D1347). No second look.
- **Places:** `ws`, `rtc` with fallback and `rtc` alone, each judged alone. The deciding place is `ws`.
- **The simplest wins** unless another is clearly better by 5 points somewhere and nowhere clearly worse by 5.

### What must not get worse

Each of these rules a way out, whatever it gains.

1. **A dead connection is found as quickly.** The player's path drops everything without closing. The time until the page ends the socket is at most 2 s longer than A's largest, in five runs each. D1199 states 11.5 to 26.5 s.
2. **A slow host is replaced as quickly.** Answers of the host take 1.5 s, and in a second case 2.5 s, from a good start. The time until another player hosts is at most 5 s longer than A's largest, in three runs each. The game is Dropworks, where D1199 measured it.
3. **The clock's claims stay true.** At every second the page's earliest and latest possible server time enclose the server's real time, on one machine with one clock. No message is given to the app after its lifetime that A would have dropped.
4. **A good network costs nothing:** no connection lost, no command lost, `live` in time less by at most 1 point.
5. **What is sent still arrives:** `command`s to and from the weak player in time not clearly fewer than under A.
6. **The healthy players:** their `live` between them in time less by at most 1 point.

### Conditions

One weak player, whose whole traffic passes one queue in each direction. "Mostly `live`": 8 `live` of 2,600 bytes, one `notification` and one `command` of 600 bytes a second from each player, letters that hardly compress.

| Condition            | Players | The weak path                                   | Runs of each arm                                         |
| -------------------- | ------- | ----------------------------------------------- | -------------------------------------------------------- |
| Bad for 2 min        | 3       | 160 kbit/s, 1 s of queue, 120 s, then free      | 5 on each carrier, judged                                |
| Bad for 10 min       | 3       | the same for 600 s                              | 1 over `ws`, read, since players stay 10 minutes or more |
| Larger rooms         | 5 and 8 | as full as with 3: less for each player to send | 3 over `ws`, read as a range                             |
| Good                 | 3       | no limit, 60 s                                  | 3 on each carrier                                        |
| Dead path, slow host | 2 or 3  | see above                                       | see above                                                |

- **Void:** a peer link was missing before the bad time, a page crashed, or the machine was more than 90 % busy. Void runs are listed and run again.
- One run at a time, nothing else on the machine.
- **Rooms of 2 to 200:** only 2, 3, 5 and 8 are run. Anything beyond is calculated from the counted traffic and says so.
- Everything is one machine without loss and without added delay, unless a condition names it. No phone, no mobile network.

### Changes on 2026-12-28, after the pilots and before any counted run

Seen in one run each, none of them counted:

- **K1 as first tried was too weak.** It kept the connection only if a frame had come since the last clock request. One gap of 2 s then still ended it, once with fallback and twice in 10 minutes over `ws`. **K1 is now: the 50 s rule goes.** A connection that brings nothing is found by the rule beside it, four clock requests without any frame, which does not change.
- **The slow host:** at 1.5 s a guest took over after 67 s under K1 and 62 s on `main`. But under K1 the old host went on saying "You host" for 48 s, so the room had two. The server had ended its presence, and the page did not know. **Added to what must not get worse, as 2b: the time with two hosts is at most 5 s longer than A's largest.**
- **K2 is now plainer than first written:** the 50 s rule stays, but only for a page that is the appointed director of a room. That page loses its connection as today, another player takes over, and it comes back as a player who then stays. Nothing is handed over by a new message, and hosting cannot swing: the page that came back does not host, so the rule no longer applies to it.
- What K2 costs is known beforehand: a slow player who hosts is still away once. That is reported as its own row, in the share of the bad time and in Dropworks.

### Changes on 2026-12-29, after an independent review and before the runs they name

The review recomputed every figure of the comparison and found none that differs. It found that K2 lets a slow **guest** stay as well, and that nobody had measured what that does to the others. These runs are added, the builds in turn:

- **A slow guest in Dropworks:** as the slow host, but the guest's answers take 1.5 or 2.5 s. Three runs of each. **It must not get worse, as 2c:** the time until the host's page no longer counts the slow guest, and so no longer waits for it, is at most 5 s longer than A's largest. If the guest stays and the host's page counts it all the time, that is written down as a cost and goes to the maintainer, since D1199 names that case.
- **A weak player who hosts** ("bad for 2 min" over `ws`, the owner is weak and directs the room): three pairs, read as a range.
- **The server's own list of the room:** three pairs of "bad for 2 min" over `ws`. The list was asked for at a wrong address in every run before, so no earlier run holds it.

### Added on 2026-12-30, before the runs they name

The orchestrating session asked for these. Both builds stand on `main` c3fb4ca0c. No mark above moves.

**A slow guest in AR Eye Hunter,** the case D1199 names. Two players, the host directs a 3-minute match, small windows. When every direct lane is open and 10 s have passed, every answer of the server to the guest takes 1.5 s longer, in a second case 2.5 s, over its WebSocket and over HTTP. The direct links stay fast. Watched until 20 s after the match should end. Three runs of each build and delay, in turn. K2 passes only if in every run, against the runs of `main` with the same delay:

- **a. The host is not disturbed:** its own connection is lost in no run in which `main` lost none, and it shows one and the same match to the end.
- **b. The match ends for the host** at most 2 s later than A's latest, counted from its start.
- **c. The host's own play:** the longest gap between two pose frames it publishes is at most 2 s longer than A's longest.
- **d. The guest's play:** the share of the seconds in which the host publishes a new pose of the guest is not smaller than A's smallest.
- **e. No match without the player:** if the guest's page shows the running match, the host accepts its poses in at least half of the seconds, or the page says that something is wrong.

A run counts if both pages had every lane open before the slowness. A run in which the instrument fails is made again and named.

**A slow guest at 2.5 s in Dropworks for 10 minutes,** one run of each build, with pictures of what both players see. Nothing is judged; it replaces what was only read from the code.

**Why the host drops the slow guest at 1.5 s:** one run of K2 with the page's own warnings and its presence renewals written down.

**Again, because K2 changed:** the cause run led to a repair of the presence renewal of a guest account (6a2a4e2c8). The host in the slow-host runs has such an account too, so its renewals may now succeed and it could stay host longer. The slow host is therefore run again on the repaired build and on `main`, three pairs at 1.5 s and three at 2.5 s, in turn. Rules 2 and 2b judge it unchanged: at most 5 s longer than A's largest of these runs. The slow guest at 2.5 s is run three times on the repaired build, judged by 2c against `main`'s 14.7 to 15.2 s. Written while the first of these runs was going and before any result was read.

**Ten minutes, minute by minute.** Asked for by the orchestrating session. Written on 2026-12-30, after two of the three new pairs were read and before the third.

- Three more pairs of "bad for 10 min" over `ws`, on `main` 3f783e11e and the final build, and one pair each with fallback and over `rtc` alone. Shown for each minute: what the weak player receives in time, and what it sends that arrives in time. Read, not judged.
- **Why the download stays late:** one run of each build for 5.5 minutes with the age of every frame that comes down the WebSocket. If the queue of the server is the cause, the age grows past 30 s within the second minute, stays there, and falls to about nothing only when the socket is new.
- **A signed-in player with slow answers,** 1.5 s, with Grumpy Town's presence policy (11 s lease, 2 s for a round): three runs of each build, 150 s. If the player leaves the server's list while its connection stands, the suspicion of the review is proven.
- **Together with the trial of #1567 (D1483), as a hint only:** `main`, K2, `main` with N + S, and K2 with N + S, for 10 minutes over `ws`, two runs each, once with random letters at 160 kbit/s and once with records of a game at 40 kbit/s, #1567's own second place. The question is whether the player under K2 with N + S gets what the others send in every minute. Its switches are used as they are, in a scratch merge that is not pushed.

**A further form, K4, because K2 leaves the player without what the others send.** Written on 2026-12-30 before K4 was built, after the ten-minute runs of K2.

- **What it does:** the 50 s rule stays for every page. For a page that directs a room it ends the connection, as today and under K2. For any other page it drops the socket alone, as the rule for a silent socket does; the page's WebSocket client connects again, and the page returns to its rooms. The queue the server held for the old socket is gone.
- **What it should bring over K2:** in ten minutes over `ws` and with fallback the player gets something of what the others send in every minute after the first two, and no less on average than on `main`.
- **What it must not break:** marks a to e of the slow AR Eye guest and rules 1, 2, 2b and 2c, as they stand. For a guest whose answers are always slow the socket will be dropped again and again; whether the others then see that player leave and return is the open question, and mark d judges it: the share of seconds with a new pose of the guest not smaller than `main`'s smallest. Beyond that mark every second in which the player is off the server's list is counted and shown beside K2's.
- **Runs, as a first look and not yet judged:** ten minutes over `ws` and with fallback, two runs each; "bad for 2 min" over `ws`, two runs; the slow guest at 1.5 s in AR Eye and in Dropworks, two runs each. If it looks better than K2, it is run in pairs by the rules above; if not, it is written down and dropped.

**The counted runs of K4.** Written on 2026-12-30 while the first ten-minute run of K4 was going and before any result of K4 was read. The orchestrating session set the conditions: it is the last form of this trial, K2 alone is no longer proposed, and what the others see counts.

K4 passes only if all of these hold against `main` of the same commit. Five pairs a carrier, the order turned from pair to pair; "clear" as above, by the 95 % interval of the five differences.

1. **Ten minutes, "bad for 10 min", over `ws` and with fallback, each carrier alone:**
   - What the weak player receives: the mean difference of its `command`s in time has an interval that stays above -5 points. If it reaches below, K4 is not shown safe, and that is no pass.
   - In the room, by its own app: clearly better, by 10 points or more.
   - What it sends: its `command`s in time clearly better, by 5 points or more.
2. **What the others see, in the same runs.** Every second is counted in which a healthy page does not show the weak player as online, and every time it leaves. The seconds are clearly fewer than on `main`, and it leaves no more often. The length of each absence is shown. A player who goes and comes every minute is not in the room, whatever its own page says.
3. **"Bad for 2 min" over `ws`,** three pairs, and a dead connection, three runs: as rules 1 and 3 to 6 say; the marks for K2 hold for K4.
4. **A guest with slow answers and a good stream:** every answer of the server takes 1.5 s longer, no limit on the path, three players over `ws`, five minutes, three pairs, read as a range. The seconds in which the others see that player gone are at most `main`'s largest. In AR Eye marks a to e; and the others are told "lost signal" no more often than on `main`. In Dropworks 2c; and a guest the host counts again and again as gone fails.
5. **The slow host:** 2 and 2b, one pair at each delay, since K4 leaves a director's rule as it is.

**Also written down, not judged:** what becomes of a receipted `command` that was queued when the socket is dropped: whether it is sent again, and what the sender is told, for each `command` the weak player never got.

### Differences from the trial before

- The server runs with `RALLAR_DB_PUBSUB=disabled`. Since #1460 links between servers need certificates, and here there is one server.
- The page counts every frame by its type, on the WebSocket, the direct links and HTTP. That is new and the same in every arm.

## Step 1: it happens on today's `main`

`main` 664c41f6f, 3 players, "bad for 2 min", three runs on each carrier, 2026-12-28. Processor at most 65 %, none void.

| Carrier       | Connection lost      | Socket open again | Back in the room   | Away in the bad time |
| ------------- | -------------------- | ----------------- | ------------------ | -------------------- |
| `ws`          | 3 of 3, after 70.1 s | after 91 to 95 s  | after 112 to 121 s | 42 to 50 s           |
| With fallback | 3 of 3, after 70.1 s | after 79 to 93 s  | after 115 to 122 s | 45 to 50 s           |
| `rtc` alone   | 0 of 3               |                   |                    | 0 s                  |

- **The cause is the one known:** "No good clock answer over the open socket in time." The first clock request failed 16.6 s into the bad time, and then all of them for 54 s.
- **The connection worked.** In the 20 s before the loss 126 to 166 other frames came down that WebSocket.
- **Over `rtc` alone it is near:** 19 to 21 clock requests failed there as well, for up to 40 s in a row. A few good answers between them kept the connection.
- **Weak `command`s in time:** out 56 to 65 % and in 30 to 34 % over `ws`; out 38 to 54 %, in 61 to 75 % with fallback; out 82 to 89 %, in 67 to 74 % over `rtc`.
- **What changed on `main` since the last trial** does not touch this: #1460 sends RTC signals straight to their recipient, and #1490 links a returned page again sooner. The time of the loss is the same to the tenth of a second. #1498 is not merged.

## Step 2: the platform floor

Everything the weak and a healthy page sent and received, counted by type in the nine runs above. The app's messages, their receipts and the login are not in the table. Sizes are of the uncompressed text.

| What                    | Carrier and frames                                                                         | How often, on a good link                                                      | Bytes                 |
| ----------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | --------------------- |
| Clock                   | WebSocket, `rallar.clock.request.v1` and `.reply.v1`                                       | every 15 s; after a failure again after 0.5 to 2 s                             | 60 up, 143 down       |
| Session and presence    | HTTP `POST`, one for the session and one for each room                                     | about every 20 s each, 23 to 31 s on the bad path; the lease is 120 s          | 2,800 and 6,800 down  |
| Membership, room state  | WebSocket `group-state.event`, `client-state.*`, `view.invalidated`; HTTP reads after them | when somebody comes, goes or changes something                                 | 1,000 to 6,800        |
| Layout                  | WebSocket `overlay.topology`                                                               | when the layout changes                                                        | about 3,250           |
| Links between the pages | WebSocket `rtc-signaling`; ping on each data channel; `rtt` and `rtc-dead-link` reports    | signals while a link is made; a ping every 5 s; a report about every 3 to 15 s | 1,500; 55; 670 to 820 |
| Receipts and repairs    | `al.control.*`, on the carrier of the message                                              | one or more for each receipted message                                         | about 1,000 to 1,300  |

- **It is small.** Without receipts, a page whose room changes nothing uses about 0.8 kB a second (`rtc` runs, healthy page), 4 % of the narrow path of 20 kB. Receipts take more: 4.6 to 5 kB a second on that path with fallback and over `rtc`, 1.8 over `ws`.
- **Most of it is the presence renewal's answer:** the server sends the whole room back each time, 6.8 kB with 3 players. How it grows with the room is not counted yet.
- **Nothing orders it before other traffic,** read in the code. The browser hands each frame to the one WebSocket at once (`json-web-socket-client.ts`), the server does the same (`json-web-socket-server.ts`). A clock answer skips the server's own work, but waits behind whatever the connection already holds. HTTP calls have connections of their own and share only the path. On the direct links the ping shares ALM's data channel.
- **And yet it got through.** All 47 renewals that the weak page made while its connection stood were answered, in 2 to 8 s, on a path that was full. One more failed, in the second the page ended its own connection. The lease of 120 s leaves room for several failed tries.

So in this condition the traffic that keeps a player in the room needs no protection. What ends the connection is the page's own rule about the clock.

**A negative result:** protecting the floor's traffic is not what was missing in a room of 3. Arm P is not built unless larger rooms show otherwise. Those are not run yet; there the presence renewal's answer grows with the room.

## What reads the page's clock, and what it does when the clock is not sure

Read in the code on `main` 664c41f6f. Every reader gets the same thing: the earliest and the latest possible server time, or nothing.

- **There is no "not sure" while the connection stands.** The clock keeps its best reading and widens the two bounds by 2 ms for each second. Both bounds stay true. Once they are more than 1 s apart it gives nothing, and in the same moment it ends the connection (`BrowserServerClockSession.readWindow`). After a reading of 40 ms that is about 8 minutes later.
- **So the 50 s rule does not protect a claim about the time.** At 50 s the bounds are about 0.15 s apart, and a page that stays has the same readers with the same true bounds, only wider.

| Reader                                                                                    | What it uses              | With wider bounds                                                                                                     |
| ----------------------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A message's dates when sent (`browser-rallar-message-sender.ts`)                          | both bounds               | Its lifetime counts from the latest possible time, so other pages may hold it a little longer                         |
| Whether an arrived message is too old (`initialise-browser-middleware.ts`, subscriptions) | latest                    | Drops a message too early, never too late. After 2 minutes about 0.3 s early: of 1 s for `live`, of 30 s for the rest |
| Whether a player's presence or a host's appointment still holds (rooms, director status)  | latest                    | Sees them end a little early                                                                                          |
| Countdown and deadlines of a room (`session-connection-operations.ts`)                    | both bounds               | States both, so the display is less exact and not wrong                                                               |
| Reports of round trips, signalling                                                        | earliest or latest        | None that matters here                                                                                                |
| The page's own work queue (`readWorkEpochMs`)                                             | latest, frozen at the end | None                                                                                                                  |

- **What a page that stays really loses** is what it loses in the first 50 s today: `live` in and out arrives too late. That is the network's doing, and it was 0 to 13 % in time before the repair too.
- **What the rule does protect** is the other players: a slow host is replaced because its connection ends. That is what the slow-host runs measure.

## The slow host: K1 is out, K2 goes on

Dropworks, two players, 18 counted runs on 2026-12-28, the builds in turn. From a good start every answer to the host takes longer, over its WebSocket and over HTTP; its direct link stays fast. Lowest to highest of three runs, in seconds.

| Round trip of the host | Build  | The guest hosts after | Two pages host for                        | The old host's connection ends after |
| ---------------------- | ------ | --------------------- | ----------------------------------------- | ------------------------------------ |
| 1.5 s                  | `main` | 61.8 to 62.2          | 0                                         | 52.5 to 52.9                         |
| 1.5 s                  | K1     | 66.3 to 66.4          | **47.6 to 48.1**                          | not                                  |
| 1.5 s                  | K2     | 62.2 to 62.3          | 0                                         | 52.9 to 53.1                         |
| 2.5 s                  | `main` | 25.9 to 27.3          | 29.3 to 30.8                              | 56.3 to 56.4                         |
| 2.5 s                  | K1     | 25.8 to 27.3          | **132.7 to 134.2**, to the end of the run | not                                  |
| 2.5 s                  | K2     | 27.3 to 27.4          | 28.8 to 29.9                              | 55.8 to 56.8                         |

- **K1 fails rule 2b** in both cases; 5 s more than `main` were allowed. It passes rule 2.
- **K2 passes both.**
- **The guest takes over without the 50 s rule too.** The server ends the slow host's presence first. In D1199's runs of 2026-12-23 it had not. Why is not known.
- **Two pages host for about 30 s on `main` as well,** at 2.5 s. That is not new, and no form here repairs it.
- **The old host does not come back while it stays this slow,** neither on `main` nor under K2: a new connection needs an answer within 0.875 s. So for a slow host K2 changes nothing.

**The times depend on when the slowness begins.** Two more runs of the final K2 on 2026-12-29 gave 60.9 and 65.2 s, and the second had two hosts for 2.0 s and closed 15 s later, one clock interval. The 18 runs above had all begun at one moment of that interval. So eight more runs at 1.5 s, the beginning moved by 0, 4, 8 and 12 s, both builds in turn:

| Beginning moved by | The guest hosts after, `main` | K2   | Two pages host for, `main` | K2  |
| ------------------ | ----------------------------- | ---- | -------------------------- | --- |
| 0 s                | 60.8                          | 65.2 | 0                          | 1.5 |
| 4 s                | 62.7                          | 62.8 | 0.5                        | 0   |
| 8 s                | 67.8                          | 67.8 | 0                          | 0   |
| 12 s               | 53.6                          | 53.6 | 2.0                        | 1.5 |

K2 stays as `main` here: 53.6 to 67.8 s on both. K1 was not run again; its 48 s of two hosts are far outside.

K1 is kept as `alm-room-online-patches/k1-the-rule-goes-main-664c41f6f.patch`.

**Added to the instrument before the judged runs:** a path that drops everything without closing, a check each second that the page's time is true to within 5 ms, and loads for 5 and 8 players that fill the weak download as with 3 (`live` every 250 and 437 ms). In rooms of 5 and 8 its upload is therefore less full.

## The answer so far

- **No form is proposed.** K1 leaves two hosts, K4 fails mark 4, and K2 is good for 2 minutes only.
- **K2:** it met its aim for 2 bad minutes. Over 10 bad minutes the player is in the room and gets almost nothing of what the others send, less than on `main`; see "Ten minutes".
- **For 2 bad minutes K2 kept the player in the room:** 100 % of that time over `ws` and with fallback, against 58 to 76 % on `main`. The server's own list says the same.
- **A slow guest stayed too, and played,** in AR Eye Hunter at 1.5 and at 2.5 s and in Dropworks at 1.5 s, there after a repair of the presence renewal.
- **A slow host was replaced as today,** within the marks.
- **Rule 3 is broken by its letter, on both builds.** The clock's claim was never untrue. But a few messages reach the app shortly after their lifetime: under K2 `notification`s up to 73 ms late, and in one run with a weak host `live` up to 0.54 s late; on `main` `live` up to 0.67 s late.
- **Not decided here:** D1199's rule is the maintainer's.

## The comparison: K2 against `main`

72 counted runs on 2026-12-28 and 29, one at a time, the builds in turn; processor at most 65 %. None was void: with 3 players every page had both direct links before the bad time. With 5 and 8 a page links to some of the others only, which is the layout of such a room and no missing link. The queue was stopped once at a time limit in the middle of an 8-player run, which was made again. In no run was the page's time untrue.

**Judged: bad for 2 minutes, 3 players, five pairs a carrier.** Lowest to highest run; differences in points with their 95 % interval.

| Carrier       | Measure                      | `main`       | K2           | Difference      |
| ------------- | ---------------------------- | ------------ | ------------ | --------------- |
| `ws`          | **In the room**              | 58 to 76 %   | 100 %        | **+34.7 ± 9.2** |
| `ws`          | Connection lost              | 5 of 5       | 0 of 5       |                 |
| `ws`          | Weak `command`s in time      | 43 to 51 %   | 64 to 66 %   | +17.3 ± 4.1     |
| `ws`          | Weak `notification`s in time | 43 to 52 %   | 63 to 66 %   | +16.6 ± 3.4     |
| `ws`          | Weak `live` in time          | 3.8 to 7.1 % | 3.8 to 4.3 % | -1.6 ± 1.8      |
| With fallback | **In the room**              | 58 to 65 %   | 100 %        | **+40.1 ± 3.9** |
| With fallback | Connection lost              | 5 of 5       | 0 of 5       |                 |
| With fallback | Weak `command`s in time      | 52 to 65 %   | 77 to 90 %   | +23.2 ± 6.0     |
| With fallback | Weak `notification`s in time | 53 to 65 %   | 76 to 87 %   | +21.8 ± 5.9     |
| `rtc` alone   | In the room                  | 100 %        | 100 %        | 0               |
| `rtc` alone   | Weak `command`s in time      | 70 to 76 %   | 75 to 80 %   | +2.3 ± 3.5      |

- **K2 passes over `ws` and with fallback:** clear, and far above the 10 points asked for. Over `rtc` alone nothing was lost before, so there is nothing to gain and nothing got worse.
- **The gain in `command`s is in what the weak player sends.** Over `ws` 57 to 68 % of those arrive in time on `main` and 93 to 97 % under K2. Of what the others send it, 28 to 38 % against 34 to 35 %: no gain. With fallback what it sends rises too, 33 to 62 % against 72 to 91 %. What it receives, 69 to 77 % against 69 to 98 %, is no clear gain (+11.1 ± 11.6).
- **The healthy players:** all `command`s and 99.9 % and more of their `live` over `ws` and with fallback, on both builds; over `rtc` 98.7 to 99.4 % on `main` and 99.4 to 99.7 % under K2.

**Larger rooms, over `ws`, three pairs each, read as a range**

| Players | In the room, `main` | K2    | Weak `command`s in time, `main` | K2         | Weak `live` in time, `main` | K2   |
| ------- | ------------------- | ----- | ------------------------------- | ---------- | --------------------------- | ---- |
| 5       | 64 to 83 %          | 100 % | 57 to 69 %                      | 74 %       | 32 to 42 %                  | 50 % |
| 8       | 60 to 76 %          | 100 % | 54 to 65 %                      | 73 to 74 % | 31 to 38 %                  | 50 % |

- **Of the `command`s the weak player should receive, a little fewer come in time under K2:** 47.5 to 47.9 % against 50 to 55 % with 5 players, 46.4 to 48.1 % against 48.8 to 54.4 % with 8. Of those it sends all arrive, against 60 to 83 %.
- `main` lost the connection in all six, K2 in none. Each player sends less here, so the weak player's upload is not full; that is why half of the `live` arrives.
- **The presence renewal's answer grows with the room:** 6.7 kB at 3 players, 9.8 at 5 and 14.5 at 8, about 1.55 kB for each more. All renewals but one were answered; it failed as `main` ended its connection.
- **Rooms of up to 200, calculated only:** at 1.55 kB a player the answer would have about 310 kB at 200, every 20 s. That is three quarters of a path of 20 kB a second, for the renewal alone. So from some size on K2 will not be enough on such a path. Where that begins was not run; at 50 players it is about 4 kB a second, a fifth of the path. How well it shrinks when compressed is not counted.

**A good network,** three pairs on each carrier: nothing lost, everything in time, on both.

**Bad for 10 minutes, over `ws`, one run each:** `main` lost the connection 8 times and was away 29 % of the time. K2 lost none; it changed its socket once, for less than a second. Of the `command`s the weak player sends 64 % arrive in time on `main` and 96 % under K2. **Of those it should receive 12 % against 4 %, so here K2 is worse,** and `live` 4.9 against 0.8 %. After each loss `main` starts with an empty download, so for a while things arrive in time. K2's download stays more than 30 s behind.

**A dead connection,** over `ws`, five pairs, the time since the last clock answer different in each. The path loses everything and nothing closes.

| Time to the page closing the socket | Pair 1 | 2    | 3    | 4    | 5    |
| ----------------------------------- | ------ | ---- | ---- | ---- | ---- |
| `main`                              | 25.2   | 22.1 | 19.2 | 16.1 | 13.2 |
| K2                                  | 25.2   | 22.1 | 19.1 | 16.1 | 13.1 |

- **K2 passes rule 1.** All ten ended by the page's own rule, "silent-socket", inside the 11.5 to 26.5 s that D1199 states.
- **Two earlier sets of ten runs are not counted, as the instrument was wrong.** They dropped the packets in the sender's own queue. Linux sees such a drop and closed the connection itself after 8.0 s in 18 of the 20. By chance one run in each set was closed by the page's rule instead, a K2 run after 25.1 s and an `A` run after 13.1 s; taken by its letter the first would have failed rule 1. A first explanation, that address lookups were lost, was tried and was wrong. The packets now vanish where they arrive.
- **Only the upload dead, one run each:** no rule named this case; it was found while reading the API reference. The 50 s rule was also there for a socket that "brings frames but takes none". In these two runs it did not last: without the page's acknowledgements the download stopped within 0.2 s, and both builds closed the socket after 13.1 s.
- **What stays, read and not run:** a middle server that takes the page's frames, passes none on and still delivers, or a server that sends but answers no clock request. A page that directs no room would then stay up to about 8 minutes, not 71 s.

**Late deliveries (rule 3). By its letter the rule is broken, on both builds.**

- **K2, the 15 judged runs:** six `notification`s 1 to 73 ms after their 30 s, in four runs, and two `live` by at most 1 ms.
- **K2, a weak player who hosts:** in one of three runs 44 `live` came late, 36 of them by more than 0.1 s, the latest by 0.54 s. On `main` it was 30 in one of three, the latest by 0.40 s.
- **`main`:** 45 `live` in one judged run and 151 in the 10-minute run, up to 0.67 s late, and no `notification`. An earlier version said 1.7 s; that was the age of the message, not its lateness.
- A message's lifetime counts from the latest time the sender's clock allows, so some tens of milliseconds are within what the page promises. The 0.54 s are not explained by that, nor `main`'s 0.67 s.
- An earlier version of this page counted only what was more than 50 ms late and said that nothing under K2 was more than 0.1 s late. The recomputation found that wrong.

**The server's list,** "bad for 2 min" over `ws`, three pairs. The server listed the weak player in 90, 91 and 93 % of the readings on `main` and in all 120 of each run under K2. In the room, as its app sees it: 58 to 61 % and 100 %.

**A weak player who hosts,** the same condition, three pairs: lost once in each run on both builds, after 68 to 69 s. In the room 57 to 75 % on `main` and 62 to 79 % under K2, which is no difference. Nobody else claimed the room here, so the page that came back still hosted. With a longer bad time it would lose its connection again, as on `main`. "It comes back as a player who then stays" holds only where another player takes the room, as in Dropworks.

**A slow guest in Dropworks,** three runs of each build. Seconds from the start of the delay.

| Round trip of the guest | Build  | The host's page drops the guest after | Then                                                                                 |
| ----------------------- | ------ | ------------------------------------- | ------------------------------------------------------------------------------------ |
| 1.5 s                   | `main` | 55.7 to 56.2                          | The guest's connection has ended; it does not come back while it is this slow        |
| 1.5 s                   | K2     | **62.8 to 63.8**                      | The host counts it again after 68 to 78 s; in one run it dropped and came back twice |
| 2.5 s                   | `main` | 14.7 to 15.2                          | The guest's page waits for the host; its connection ends after 59 s                  |
| 2.5 s                   | K2     | 14.7 to 15.2                          | The guest's page waits for the host and stays so to the end                          |

- **Rule 2c fails at 1.5 s:** 61.2 s was the limit. At 2.5 s it holds. The cause was found on 2026-12-30 and repaired; see the next section.
- **Does such a guest play, or only hold up the host?** Four more runs, both players press "Ready to drop" 100 s after the delay began. At 1.5 s under K2, two runs: both were counted ready within 4 s, and the round ended for the host after 116.0 and 116.1 s and for the guest after 118.5 s. On `main`, one run, the host played alone and ended after 115.6 s. At 2.5 s under K2, one run, the host played alone too, after 115.6 s; the guest could not press.
- **So at 1.5 s K2 gives the guest a game it does not have on `main`,** and the host lost about half a second. A drawing under way was not tried.
- **D1199 names this case:** "A slow AR Eye guest would have stayed in its match without it, three of three." K2 brings that back. What a slow guest does to an AR Eye match is in the next section.
- **At 2.5 s the guest's page says "Waiting for the host to reconnect…"** for as long as its connection lasts, up to about 8 minutes. On `main` it says the same after its connection has ended.

## The runs of 2026-12-30: slow guests, and the cause of the drop

Both builds on `main` c3fb4ca0c, two players, in turn, `main` always first, nothing else running. "K2" is the build with the repair of the renewal described below, unless a row says "without repair". The two AR Eye pilots, one of each build at 1.5 s, are not counted; they agree with the table. Seconds from the start of the delay, unless said otherwise.

**A slow guest in AR Eye Hunter,** three runs of each build and delay. Every run counts.

| Round trip of the guest | Build  | The guest's connection                             | New poses of the guest from the host | Match ends for the host, from its start | Longest gap in the host's own poses |
| ----------------------- | ------ | -------------------------------------------------- | ------------------------------------ | --------------------------------------- | ----------------------------------- |
| 1.5 s                   | `main` | Ended by its page after 53 to 67 s, three of three | in 31 to 39 % of the seconds         | 177.2 to 180.0 s                        | 0.2 s                               |
| 1.5 s                   | K2     | Not lost                                           | in all                               | 175.8 to 180.0 s                        | 0.2 s                               |
| 2.5 s                   | `main` | Ended by its page after 55 to 65 s, three of three | in 32 to 38 % of the seconds         | 175.0 to 179.7 s                        | 0.2 to 0.3 s                        |
| 2.5 s                   | K2     | Not lost                                           | in all                               | 179.7 to 179.8 s                        | 0.2 s                               |

- **K2 passes marks a to e, in all six runs.** The host lost no connection on either build and showed one match.
- **What the guest sees.** On `main`: "Entering the arena…", 11 to 14 s later "Could not enter the room. Check your connection and retry.", and that to the end of the match. Under K2: the match, and its result.
- **What a slow guest costs the host here:** nothing that these marks see. The poses go over the direct link, which stays fast.
- Not run: a guest whose direct link is slow too, more than two players, a match in which much is shot.

**Why the host dropped the slow guest in Dropworks at 1.5 s.** Dropworks renews its presence every 2.5 s and gives a whole round of renewal 2.5 s. For a guest without an account the round first read the guest's own record from the server, once the copy in the page had lapsed, and only then renewed the room. At 1.5 s each that is 3 s. The round was cut, the read thrown away and begun again, each time, until the presence lapsed after 15 s. Two runs of K2 with the page's requests written down: in the first, about 100 s long, the host did not drop the guest. The second, 160 s long and on the older K2 of `main` 664c41f6f, shows it: the read answered, the renewal cut off, over and over. `main` has the same fault without K2: in two of its three slow-host runs below the renewals were cut off every 2.8 s from the 48th second on, and in one of them the host lost its presence that way before its connection ended. With a slow guest the connection usually ends first. So this repair stands on its own and does not need K2.

**The repair:** the read and the renewal of the room run side by side (`refresh-state-heartbeat.ts`). The renewal never used what the read brings. It is a test that failed before and passes now. Players with an account keep the old order.

**A slow guest in Dropworks, again,** three runs each:

| Round trip of the guest | Build             | The host's page drops the guest after                                                          |
| ----------------------- | ----------------- | ---------------------------------------------------------------------------------------------- |
| 1.5 s                   | `main`            | 53.9 to 55.2 s; the connection ends after 53 to 54 s                                           |
| 1.5 s                   | K2 without repair | 60.8 to 119.6 s, then counts it again; in all three runs it dropped it again, 17 to 85 s later |
| 1.5 s                   | K2 with repair    | **Not at all in the 160 s watched**                                                            |
| 2.5 s                   | K2 with repair    | 13.7 to 14.1 s; `main` took 14.7 to 15.2 s earlier and 13.7 s in the run below                 |

- **Rule 2c at 1.5 s: its limit is not met,** as the guest stays and is counted all the time. For that case the rule asks for no pass or fail but sends the cost to the maintainer. At 2.5 s 2c holds as it stands.
- **What it costs the other player.** Both press "Ready" 57 s after the delay began, just after `main` has dropped the guest. Two pairs, not announced in the rules beforehand and not judged. On `main` the host plays alone and has its result after 72.4 and 72.6 s; the guest gets no round. Under K2 both play: the host has its result after 73.3 and 73.2 s, the guest after 76.6 and 75.6 s. So the host waits about 0.8 s longer. A slow guest that never presses "Ready" was not tried; it is counted as any other player who does not.

**The slow host, again, as the repair helps its renewals too.** Three pairs at each delay:

| Round trip of the host | Build  | The guest hosts after | Two pages host for |
| ---------------------- | ------ | --------------------- | ------------------ |
| 1.5 s                  | `main` | 61.2, 65.6, 74.0      | 0, 1.0, 0          |
| 1.5 s                  | K2     | 73.9, 74.3, 76.0      | 0, 0, 0            |
| 2.5 s                  | `main` | 26.3, 26.5, 26.8      | 43.4 to 44.0       |
| 2.5 s                  | K2     | 26.2, 26.4, 27.4      | 29.8 to 43.9       |

- **Rules 2 and 2b hold:** at most 2.0 s later than `main`'s latest, where 5 are allowed, and never longer two hosts.
- **At 1.5 s K2 was later in two of the three pairs, and the repair explains one of them.** In one pair both builds took 74 s. In one `main`'s host lost its presence by the renewal fault before its connection ended, 65.6 against 76.0 s; the repair takes that early end away, so there the guest waits longer. In one `main`'s connection simply ended 13 s earlier, 61.2 against 74.3 s: that depends on when the delay begins, as in the moved runs above. The final build took 61.1 s in its one run.

**A slow guest at 2.5 s in Dropworks for 10 minutes,** one run of each build, with pictures after 30, 120, 300 and 590 s, not judged. The guest's connection ended after 57.5 s on `main` and after 455.9 s under K2, as its clock became too inexact. The host stopped counting it after 13.7 and 14.2 s and could play on, with its tools free. **The guest sees the same on both builds, from about 7 s to the end:** the pictures show the board with its tools grey, and the page's status reads "Waiting for the host to reconnect…"; that line is below the edge of the pictures. So K2 takes nothing from it and gives it nothing. The words are wrong on both builds, as it is the guest's own network that is slow. This run was made before the repair; the three shorter ones above show the same with it.

**Rooms near 200 players, calculated only.** The answer to a presence renewal would have about 310 kB and take 15.5 s of every 20 on a path of 20 kB a second. A clock answer must come within about a second, so most would be late behind it. A page that stays under K2 then lives on its last good clock answer, which lasts about 8 minutes; after that the connection ends, as it did after 455.9 s above. So on such a path K2 moves the loss from about 70 s to about 8 minutes at most and does not prevent it. From about 12 players one renewal answer alone takes a second of such a path. In a room of 8 no connection was lost in 2 minutes. Nothing above 8 players was run.

**An independent review of what changed after the first review** found nothing that must be fixed. Its points:

- **A page that hosted a room which then ended still counted as a host** and would have lost a slow connection as on `main`. Repaired, with a test that failed before.
- **The last owner of a room who leaves it** stays its member and its appointed host by the server's record. Such a page still falls under the 50 s rule in its next room. **That stays, as a known limit:** it is no worse than `main`. Asking whether the page is still present would also let go of a slow host whose presence the server has ended, and that is how K1 got two hosts for 48 s.
- **Not proven, a suspicion from reading:** a player with an account may meet the same trap of two requests in one round, where a game gives its round little time, such as Grumpy Town with 2 s. Nobody has run it.
- **If the guest's own read fails, that round counts as failed** although the server has renewed the room, and the next begins 0.3 s later. Before, no renewal was sent at all in that case.

**An independent recomputation from the raw files** agreed with about 185 printed figures and with every comparison of K2 against `main`. It found two figures wrong, the late deliveries and the 13 players, and several sentences that said more than the runs show. All are corrected above. Rule 3 fails by its letter more often than this page had said.

**The builds measured** in the comparison are `main` 664c41f6f and that commit with K2. Afterwards four things changed in K2: the guest's renewal and the ended room, both above, and

- The question whether the page directs a room moved into a file of its own.
- **A gap was found by a test of the wiring, not by a browser run.** A room lapses from the page's cache 60 s after its last renewal. A host whose renewals fail as well as its clock requests then no longer counted as host, and its connection would have stayed. K2 now asks the room as last held.

The K2 of 2026-12-29, on that day's `main`, was run twice over `ws` in the judged condition: in the room 100 %, no connection lost, weak `command`s 63.3 and 65.0 % in time, against 64 to 66 % before. Its slow-host runs stand in that section.

**The final build,** the K2 of this branch on `main` 3f783e11e, with both repairs, on 2026-12-30:

- Over `ws`, one run in the judged condition: in the room 100 %, no connection lost, weak `command`s 65.8 % in time.
- One slow host at 1.5 s: replaced after 61.1 s, never two hosts. One slow guest in Dropworks at 1.5 s: not dropped in 130 s. One slow guest in AR Eye Hunter at 1.5 s: stayed, and saw the result.
- With fallback the first run had only 61.9 % of the weak player's `command`s in time, against 77 to 90 % before. So five pairs were run against the same `main`, and then a control: the K2 of the comparison again, in turn with three more runs of the final build.

| With fallback, bad for 2 min | Runs | In the room | Weak `command`s in time        |
| ---------------------------- | ---- | ----------- | ------------------------------ |
| `main` 3f783e11e             | 5    | 58 to 75 %  | 48.5, 51.7, 66.0, 59.8, 56.9 % |
| Final build, in those pairs  | 5    | 100 %       | 61.9, 75.0, 80.8, 70.4, 79.0 % |
| **Difference**               |      | +37.6 ± 9.1 | **+16.8 ± 6.9**                |
| K2 of 2026-12-28, again      | 5    | 100 %       | 84.8, 81.5, 82.3, 80.2, 84.4 % |
| Final build, in turn with it | 3    | 100 %       | 84.2, 82.3, 83.8 %             |

- **K2 passes here again, on today's `main`.** `main` itself has not moved: 56.6 % on average, 59.6 % in the comparison.
- **No loss of the final build against the earlier K2 is shown.** In turn they are level; over all runs the final build is 5.6 ± 6.7 points lower. Why its first five runs lie lower is not known, and a loss of some points is not ruled out.

**What K2 does not repair:** the weak player is in the room, but over `ws` most of what the others send still reaches it late. That needs less traffic, which is another slice.

## Ten minutes: why K2 alone is not enough

Runs of 2026-12-30, `main` 3f783e11e and the final build of K2, read and not judged; with them the first pair over `ws` of 2026-12-28. The share of `command`s in time in the whole ten minutes, one figure for each run:

| Carrier       | Build  | The weak player receives | It sends               | In the room, by its app  | Connection lost     |
| ------------- | ------ | ------------------------ | ---------------------- | ------------------------ | ------------------- |
| `ws`          | `main` | 11.9, 11.6, 14.4, 12.4 % | 64.0, 63.0, 62.5, 62.2 | 70.8, 70.1, 70.9, 69.6 % | 8 times in each run |
| `ws`          | K2     | 4.2, 6.0, 5.2, 4.3 %     | 95.5, 96.7, 96.5, 95.3 | 100 %                    | never               |
| With fallback | `main` | 71.3, 75.6 %             | 33.4, 33.8             | 55.4, 59.1 %             | 7 times in each run |
| With fallback | K2     | 37.8, 35.1 %             | 38.3, 52.3             | 90.9, 91.0 %             | once in each run    |
| `rtc` alone   | `main` | 70.0 %                   | 72.8                   | 100 %                    | never               |
| `rtc` alone   | K2     | 66.1 %                   | 76.0                   | 100 %                    | never               |

- **By minute, over `ws`:** under K2 the player receives none of the `command`s in time in 6 to 8 of the 10 minutes. On `main` something arrives in time in every minute, 2 to 29 %.
- **With fallback under K2** it receives 100 % in the first minute, 6 to 48 % in the second to eighth and 68 % or more in the last two, after its socket was new.
- **The cause, measured:** the age of each message as it comes down the WebSocket. With fallback under K2 its median grows from 1 s to 225 s in 7.5 minutes and is 2 to 18 s once the socket is new. On `main` it stays at 1 to 13 s, as each lost connection throws the server's queue away. One run of each build; the run over `ws` meant for this had an instrument that recorded no ages.
- **So the queue is on the server.** It writes every message to the socket and the path takes fewer than arrive. Over `ws` the server closes such a socket itself when its queue is full (`closeOnBackpressureLimit`, `apps/api-v1/src/runtime/to-api-bun-serve-options.ts`), about every 295 s in these runs. Until then nearly everything that arrives is older than its lifetime of 30 s and is dropped.
- **What the 50 s rule does on `main` without meaning to:** it empties that queue about every 72 s. K4 keeps that and leaves the session in place.

**A signed-in player with slow answers.** The suspicion of the review is refuted for this case. Answers 1.5 s slower and Grumpy Town's presence policy, three runs of each build, 150 s. Under K2 two rounds of renewal are cut about every 22 s and the third passes, 14 cut in each run; the player never leaves the server's list. On `main` its connection ends after 66 s and it leaves the list. The margin is thin: two answered renewals are then 7.0 s apart and the lease is 11 s, so one more cut round leaves less than 2 s. Slower answers were not run.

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

**The instrument of these runs:** the answers of the server are fast again from the end of the bad time on, and AR Eye Hunter's notices are written down. K4 and the shorter way back are kept as patches in `alm-room-online-patches/`. An independent recomputation of all this from the raw files found two statements wrong, the 1.7 s above and one about the breaks of the way back; both are corrected.
