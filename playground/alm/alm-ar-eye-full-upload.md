# AR Eye Hunter: fewer positions only while the director's upload is full

**Build neither of the two changes tried here, for a busy device either** (D1445). The maintainer was asked "May a session build and measure for AR Eye Hunter that the director sends fewer positions only while their upload is full?" and answered on 27 December 2026:
"Build and measure". This is the measurement. The code of the trial is not in the repository.

- **Sending half as often while the upload is full** helps at 1.25 Mbit/s, gains nothing over today at 1.0, and at 0.75 it is about 43 points worse than today: 38 % of the director's position frames arrive within a second, not 81 %.
- **Not sending the director's own position twice** was thought to be free. It is not: at 1.0 Mbit/s 48 % arrive in time, not 77 %, and a player who joins late sees the director 2.6 s after the other guest on average, today at once.
- **A busy device was measured in a second round,** see [AR Eye Hunter: a busy device with a full upload](alm-ar-eye-busy-device.md). None of the ways is to be built there either: sending less helps clearly at 1.25 Mbit/s only, is 25 to 55 points worse than today at 0.75, and makes the picture worse at every upload.
- **What this first round got wrong:** it concluded from a few runs with painting pages that on a busy machine the comparison turns. Painting had slowed the players who watch too. See [Painting pages](#painting-pages).
- **The lead for later:** an old position frame should not hold up a newer one. See [Where a frame waits](#where-a-frame-waits-on-paper-only).

It follows #1413, a trial that is not merged: there a sender moves to the server path for a minute while a link is full, the "server path hold". Its way R changes AR Eye Hunter instead and sends half the position frames on every network. The figures of every run are in [`alm-ar-eye-full-upload-values.csv`](alm-ar-eye-full-upload-values.csv).

## What was built for the trial

1. **Always:** the director's own position is no longer sent twice. It is in the position frame that goes to everyone, so the page no longer sends it on the motion lane as well. A director whose heartbeat is late publishes no frame,
   and then sends on the lane.
2. **Only while the director's upload is full:** a position frame goes out every 200 ms, not every 100 ms.

## How the game knows that its upload is full

`rallar.rtc.status()` is public today and has, for every peer and lane, the bytes not yet sent (`bufferedAmount`) and the low mark that the lane was set up with (`flowControl.lowWatermarkBytes`). No platform change is needed.

All links of a page share its upload. So when the upload is full, all of them hold unsent bytes at the same time; when one player is slow or has vanished, only that link does. **The rule:** the upload is full when every open link has more unsent than
the low mark of one of its lanes, at ten looks in a row, 100 ms apart.

- **It starts** at the tenth look, so after about one second without a break. **It ends** 60 s after it was last judged full, and the next frame is again one of the full pace.
- It remembers three numbers: the time of the next look, the looks in a row, and the time the slower pace ends. It has four constants: 100 ms, 200 ms, ten looks, 60 s. The low mark is the platform's.
- Looks are counted, not timed. A page that stood still for three seconds has learnt nothing about its upload.
- The wait of 60 s is taken from the trials of the server path hold, where it cost fewer late seconds than 15 s.

**The recordings behind it.** Uncounted runs, three players, `rallar.rtc.status()` read at every position that the director accepted, the rule replayed on what was read. "Any bytes" shows why the low mark is needed: a look just after a send always finds something.

| Recording                                                       | Longest row of looks, any bytes unsent | Longest row, above the low mark | First tenth look after the cap |
| --------------------------------------------------------------- | -------------------------------------- | ------------------------------- | ------------------------------ |
| Good network, four runs                                         | 6 to 12                                | 1 to 2                          | never                          |
| 1.0 Mbit/s, two runs                                            | 90 and 64                              | 34 and 58                       | 7.8 and 4.3 s                  |
| 1.25 Mbit/s, two runs                                           | 71 and 89                              | 31 and 47                       | 6.1 and 5.9 s                  |
| The seconds in which the links open, before the cap, eight runs | 3 to 8                                 | 0 to 2                          | never                          |

In the trials of the built rule it did not start on a good network or when one of three players vanished without closing, once each. (Corrected after the runs: a trial with a 60 kB message was named here too, but that message was never sent, see "What the check found".)

## The rules, written before the counted runs

**Four builds of `main` at 5b32daf9e0**, each from its own tree, without a switch between them:

| Name | What it does                                                                        |
| ---- | ----------------------------------------------------------------------------------- |
| A    | Today                                                                               |
| D    | The director's own position goes out once; frames every 100 ms                      |
| R    | D, and frames every 200 ms on every network                                         |
| F    | D, and frames every 200 ms only while the upload is full. This is what was on trial |

**The bench** is the one of the server path hold: real pages, a simulated network that shares the director's upload between its peer links and its WebSocket, 50 ms each way, a queue of 1 s, a server that keeps its data in memory. All pages walk and shoot.
Changed here: the pages do not paint and run at 19 frames a second, so that the machine is not the limit. Four players keep it about 78 % busy and five 97 %, so four is the largest room. The network has no loss beyond what its full queue drops, and no jitter, so nothing in it is random and there is no seed to repeat; "five runs" are five repeats, all ways of one repeat in a row, in alternating order.

| Row   | Condition                                                         | Players | Ways       |
| ----- | ----------------------------------------------------------------- | ------- | ---------- |
| U75   | Upload 0.75 Mbit/s for 60 s                                       | 3       | A, D, R, F |
| U100  | Upload 1.0 Mbit/s                                                 | 3       | A, D, R, F |
| U125  | Upload 1.25 Mbit/s                                                | 3       | A, D, R, F |
| GOOD  | No cap                                                            | 3       | A, D, R, F |
| SHORT | 1.0 Mbit/s for 3 s, 15 s into the minute; otherwise no cap        | 3       | D, F       |
| GONE  | No cap; one player vanishes without closing after 20 s            | 3       | D, F       |
| BACK  | 1.25 Mbit/s for 60 s, then free for 80 s                          | 3       | D, F       |
| STALL | No cap; the director's page stands still for 3 s every 20 s       | 3       | F          |
| LARGE | No cap; a 60 kB message to every player every 10 s                | 3       | F          |
| ROOM  | 2.3 Mbit/s, the same share of what the director offers as in U125 | 4       | A, D, F    |

**What the pilots showed before these rules.** One uncounted run each, two for F at 1.0 Mbit/s, so the rules are not blind to them. The share of the director's frames that arrive within 1 s, and of the time with a position less than 1 s old:

| Upload | A           | D           | R           | F                      |
| ------ | ----------- | ----------- | ----------- | ---------------------- |
| 0.75   | 82 and 74 % |             |             | **51 and 37 %**        |
| 1.0    |             | 56 and 55 % | 50 and 38 % | 68 and 61, 83 and 81 % |
| 1.25   | 52 and 55 % | 55 and 45 % |             | 93 and 95 %            |

An earlier pilot of F at 1.0 Mbit/s, 90 and 95 %, is left out: its players could not shoot, so the director sent less.

At 0.75 Mbit/s F was worse than today. Probably today's way fills its links there so far that nearly everything goes to the server, and a director who sends less stays below that limit. That is why rule 3 compares F with A too.
At half the frames the director still offers about 1.0 Mbit/s here, of which 0.45 are snapshots, those on the game lane not included.

**What is measured**

- Of the director's position frames, events and snapshots: the share that arrives within 1 s, and their age. Of the other players' shots and hits: the share that reaches the director within 1 s, and their age. So reaction time in both directions.
- What a player sees of the director: new positions a second, their age, the **share of the time in which the newest position is less than 1 s old**, the largest gap, and the **share of the time in which the picture stands**. The game draws a player
  75 ms behind and carries the movement on for 130 ms, so a gap above 205 ms shows. The second share does not flatter a way that sends less; the share of frames does.
- What the director sees of the others, the bytes offered, when the slower pace holds, and the processor share of the machine.

**What decides**

1. **Gain.** In U100 and in U125, F is better than D by 10 points or more, and clearly, in both the share of frames in time and the share of the time with a position less than 1 s old. Clear: the mean of the five differences is further from
   zero than 2.78 times their standard deviation divided by the square root of 5.
2. **No start without need.** F never slows in GOOD, GONE, STALL and LARGE.
3. **No harm.** In GOOD F's frames in time are at most 1 point and its new positions a second at most 5 % below D's. In every row, 0.75 Mbit/s included, F's frames, events and shots in time are at most 5 points below D's and below A's.
4. **It ends.** In BACK, F is at the full pace again within 75 s after the upload is free, in every run. In SHORT the same holds if it starts at all.
5. **The double send.** D is not worse than A by 5 points or more in any row. What it costs on a good network is stated: the others hear of the director less often.
6. **Simple wins.** R is one constant. If R is within 5 points of F in both measures at every cap, and shows no more standing picture than A on a good network, R is recommended and not F.

A run is void if the room did not form or the machine was more than 85 % busy on average in the measured minute; then the repeat is run again for all its ways. A slower pace that lasts, a page that crashes or a room that breaks later is a result.

**Two rows added on 2026-12-27 while the series ran, before either was run.** An independent review of the code found harm of the first part, the position that is no longer sent twice, that the rows above cannot show. The first two of ten runs
at 1.0 Mbit/s were known by then. Both rows run after the series, five repeats each, A against D.

| Row  | Condition                                                                               | Players   | Ways |
| ---- | --------------------------------------------------------------------------------------- | --------- | ---- |
| JOIN | No cap; the third player enters the room at least 15 s after the director took the seat | 2, then 3 | A, D |
| LOSS | No cap; 2 % of the packets on the peer links are lost                                   | 3         | A, D |

- **JOIN:** a page takes position frames only from a director whose heartbeat it holds as fresh, and heartbeats go out every 5 s. The motion lane has no such condition. Measured: the time from the newcomer's first position of the other guest to its
  first position of the director. D is harmful if that is longer than under A by more than 1 s on average.
- **LOSS:** the frame travels in order and is repeated until it arrives, the lane is neither. Judged by rule 5, and by the share of the time in which the picture of the director stands.

## Results

**Neither part is to be built as it is.** Sending less while the upload is full helps at 1.0 and 1.25 Mbit/s when it is compared with D, but at 0.75 Mbit/s it is about 43 points worse than today. And the part that was thought to be free, not sending the director's own position twice, is itself harmful when the upload is full and when a player joins late.

165 runs on 27 and 28 December 2026: 160 counted, five per row and way, and the five of the first LARGE, void because they proved nothing. None failed, and none was over the limit of 85 % (busiest run 76 % on average). The tables can be recomputed from the values file, see [The values](#the-values).
An independent check of the first 155 runs wrote its own scripts from the raw files and came to the same figures; where it found a row that proved nothing, the row was run again. LARGE2 and SHORT2 are such repeats, see [What the check found](#what-the-check-found).

Means of five runs. "In time": arrived within 1 s. "Fresh": share of the time with a position of the director less than 1 s old. "Stands": share of the time in which the drawn director does not move on.

| Row             | Way | Frames in time | Events in time | Fresh | Stands | New positions/s | Median age | Largest gap | Processor |
| --------------- | --- | -------------- | -------------- | ----- | ------ | --------------- | ---------- | ----------- | --------- |
| 0.75 Mbit/s     | A   | 81 %           | 77 %           | 72 %  | 16 %   | 10.5            | 622 ms     | 1.2 s       | 56 %      |
|                 | D   | 80 %           | 77 %           | 74 %  | 21 %   | 7.8             | 311 ms     | 2.7 s       | 52 %      |
|                 | R   | 42 %           | 38 %           | 29 %  | 62 %   | 2.1             | 817 ms     | 5.8 s       | 47 %      |
|                 | F   | **38 %**       | **35 %**       | 26 %  | 65 %   | 1.9             | 835 ms     | 5.4 s       | 47 %      |
| 1.0 Mbit/s      | A   | 77 %           | 72 %           | 76 %  | 12 %   | 11.1            | 390 ms     | 1.0 s       | 61 %      |
|                 | D   | **48 %**       | **41 %**       | 42 %  | 46 %   | 4.8             | 663 ms     | 5.1 s       | 56 %      |
|                 | R   | 74 %           | 67 %           | 62 %  | 46 %   | 3.7             | 618 ms     | 4.6 s       | 52 %      |
|                 | F   | 76 %           | 73 %           | 67 %  | 44 %   | 3.8             | 636 ms     | 3.5 s       | 49 %      |
| 1.25 Mbit/s     | A   | 55 %           | 51 %           | 61 %  | 12 %   | 11.2            | 818 ms     | 0.8 s       | 57 %      |
|                 | D   | 51 %           | 40 %           | 43 %  | 44 %   | 5.1             | 835 ms     | 4.4 s       | 56 %      |
|                 | R   | 100 %          | 100 %          | 100 % | 26 %   | 5.0             | 287 ms     | 0.8 s       | 52 %      |
|                 | F   | 92 %           | 93 %           | 94 %  | 30 %   | 4.8             | 312 ms     | 2.2 s       | 51 %      |
| Good network    | A   | 100 %          | 100 %          | 100 % | 0.0 %  | 12.5            | 61 ms      | 0.2 s       | 61 %      |
|                 | D   | 100 %          | 100 %          | 100 % | 0.2 %  | 9.6             | 112 ms     | 0.3 s       | 56 %      |
|                 | R   | 100 %          | 100 %          | 100 % | 14 %   | 5.0             | 163 ms     | 0.3 s       | 53 %      |
|                 | F   | 100 %          | 100 %          | 100 % | 0.2 %  | 9.6             | 114 ms     | 0.3 s       | 55 %      |
| 4 players, 2.3  | A   | 56 %           | 44 %           | 65 %  | 15 %   | 10.9            | 815 ms     | 3.5 s       | 71 %      |
|                 | D   | 57 %           | 42 %           | 48 %  | 40 %   | 5.5             | 821 ms     | 5.4 s       | 70 %      |
|                 | F   | 91 %           | 92 %           | 93 %  | 30 %   | 4.8             | 316 ms     | 2.2 s       | 64 %      |
| 2 % packet loss | A   | 78 %           | 86 %           | 100 % | 10 %   | 11.4            | 145 ms     | 0.7 s       | 59 %      |
|                 | D   | 91 %           | 98 %           | 99 %  | 15 %   | 8.3             | 206 ms     | 1.0 s       | 58 %      |

The other direction, shots and hits of the players to the director, was 97 to 100 % in time in every row. Only the director's upload was capped, so nothing put that direction under strain.

### The rules

| Rule                             | Verdict           | What decided it                                                                                                                                                                                   |
| -------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Gain of F over D              | Passed            | Frames in time and fresh: +29 ± 12 and +25 ± 17 at 1.0, +40 ± 8 and +52 ± 9 at 1.25                                                                                                               |
| 2. No start without need         | Passed            | Never slow in GOOD, GONE, STALL and the repeated LARGE2, five runs each                                                                                                                           |
| 3. No harm                       | **Failed**        | At 0.75 Mbit/s: frames -42 ± 13 against D and -43 ± 10 against A, events -42 against both                                                                                                         |
| 4. It ends                       | Passed            | BACK: full pace 4 to 10 s after the upload was free, five of five. SHORT started in 3 of 5 runs, end not recorded; SHORT2 in 1 of 5, and ended 61 s after the upload was free                     |
| 5. The double send (D against A) | **Failed**        | At 1.0 Mbit/s frames -30 ± 7, events -31 ± 9, fresh -34 ± 9; at 1.25 events -11 ± 25, fresh -19 ± 15; with four players fresh -17 ± 23. At 0.75 only the standing picture is worse, +6 ± 5 points |
| 6. Simple wins                   | R not recommended | On average it is within 5 points of F or better at every cap, but on a good network the director stands still 14 % of the time, today 0 %                                                         |
| JOIN                             | **D harmful**     | A newcomer sees the director 2.6 s after the other guest on average (0.6 to 3.9 s), today 0.03 s                                                                                                  |
| LOSS                             | Passed, narrowly  | D has more frames and events in time (+13 and +12), but the director stands 4.6 ± 1.5 points more                                                                                                 |

Against today, and not only against D, F gains nothing at 1.0 Mbit/s: frames -1 ± 12, fresh -9 ± 18, and the director stands 32 points more. Rule 1 compares with D, so it does not show that. At 1.25 Mbit/s and with four players F does better than today by 37 and 35 points in frames, but the director still stands 15 to 18 points more.

### Why sending less can be worse

The share of the director's frames that went out over the server instead of the peer links, and how many arrived in time by each way:

| Upload | Way | Over the server | In time if over the server | In time if over the peer links |
| ------ | --- | --------------- | -------------------------- | ------------------------------ |
| 0.75   | A   | 85 %            | 92 %                       | 19 %                           |
|        | D   | 78 %            | 95 %                       | 26 %                           |
|        | F   | 30 %            | 86 %                       | 17 %                           |
| 1.0    | A   | 75 %            | 94 %                       | 28 %                           |
|        | D   | 38 %            | 90 %                       | 22 %                           |
|        | F   | 8 %             | 98 %                       | 74 %                           |
| 1.25   | A   | 47 %            | 92 %                       | 21 %                           |
|        | D   | 12 %            | 82 %                       | 47 %                           |
|        | F   | 2 %             | 100 %                      | 92 %                           |

- **"Over the peer links" includes the frames that one player was never sent,** see [the second round](alm-ar-eye-busy-device.md#frames-that-were-sent-to-one-player-only).
- **A clogged peer link is the worst place for a frame.** It waits there in order behind older ones. Over the server a frame goes up once for all players and compressed to about a twelfth of its size, and it does not wait in the page's own send queue.
- **Today's way takes the server path for 10 to 12 s at a time, also while no link is full.** Measured at 0.75 Mbit/s: 57 % of the due frames went over the server while neither link was over its limit, under R and F, with a frame every 200 ms, 3 %. They come in unbroken stretches of 10 to 12 s: 19 in the five runs of today's way, one in the five of R.
  It is not that the links are full less often under R: both were at 29 % of the looks, against 23 % today.
- **The circuit breaker of `rtc` is presumed to cause these stretches; its state was not recorded.** By the code it opens for 10 s after more than ten refusals in 10 s without a success between them. Ten frames a second reach that sooner than five.
  If so, today's figure at 0.75 Mbit/s is a side effect of a protection, and a change of the breaker or of the hand-over to the server could take it away.
- **Who sends somewhat less stays on the clogged links more often.** So there is a valley: a little less is worse, and only much less, below what the upload carries, is better.
  F passes the valley at 1.25 Mbit/s and lands in it at 0.75. The figures support this for the frames at 1.0 Mbit/s (about 24 of the 30 points between A and D). It is observed, nobody forced a frame onto a path, and at 1.25 Mbit/s A and D have equal frames in time in spite of different shares.
- **The position sent twice is not waste.** This round began with the assumption that it is, and that is refuted. With the full uploads 67 to 88 % of the new positions of the director that the others saw under A came first by that second way. It needs no order and no heartbeat, so it gets through where the frame waits.

### D alone, and the smallest repair

D is the simplest part and it fails too. What it saves on a good network is about 17 % of the director's bytes, where nobody is short of them. In exchange the others get 9.6 instead of 12.5 new positions a second.

- For the late joiner alone, the smallest repair would be to keep sending the position on the fast lane once a second. It would not repair the full upload.
- For the full upload the smallest repair is not to remove the second send. A form that sends it only while the upload is full would save bytes only where there are enough, for more code. It is not proposed.

### Painting pages

The comparison of the server path hold (#1413) had way R at 96 % at 1.0 Mbit/s and today's way at 31 %. Here they had 74 and 77 %. So 24 extra runs, three each, that count for no rule. Frames in time, and what the director offered:

| Build, and base      | Pages paint | Processor | Frames sent a second | Frames in time | Mean | Offered  |
| -------------------- | ----------- | --------- | -------------------- | -------------- | ---- | -------- |
| R, this round        | no          | 49 %      | 5.0                  | 65, 92, 88 %   | 82 % | 121 kB/s |
| R, base of #1413     | no          | 49 %      | 5.0                  | 75, 70, 71 %   | 72 % | 125 kB/s |
| R, this round        | yes         | 93 %      | 4.4                  | 93, 100, 93 %  | 95 % | 117 kB/s |
| R, base of #1413     | yes         | 92 %      | 4.4                  | 95, 100, 93 %  | 96 % | 116 kB/s |
| Today, this round    | no          | 52 %      | 9.8                  | 82, 82, 84 %   | 83 % | 97 kB/s  |
| Today, base of #1413 | no          | 59 %      | 9.7                  | 73, 66, 67 %   | 69 % | 108 kB/s |
| Today, this round    | yes         | 93 %      | 7.9                  | 22, 34, 40 %   | 32 % | 122 kB/s |
| Today, base of #1413 | yes         | 91 %      | 7.8                  | 41, 52, 29 %   | 41 % | 116 kB/s |

- **Painting makes the large difference, not the newer state of `main`.** It loads the machine to over 90 %, the pages run slower, and the director sends 11 % (R) to 20 % (today) fewer frames. Without painting the older base was 10 to 14 points lower; three runs each do not explain that.
- **R stands on the edge at 1.0 Mbit/s,** which is 125 kB/s. Over its 17 runs, 113 to 118 kB/s gave 92 to 100 % in time and 124 to 125 kB/s gave 51 to 75 % (correlation -0.81). Between them it scatters, 70 to 93 %, and over the 11 runs without painting the correlation is -0.74. So its 96 % holds only below the full rate. #1413 says so too since 28 December.
- **Today's way did worse on the busy machine.** With painting 38 % of its frames went over the server, without 79 %. That fits the valley above. The second round separates the two: the lower rate alone is enough at 1.0 Mbit/s.
  #1413 calculates that today's way would do worse at the full rate; at 1.0 Mbit/s these runs show the opposite, at 1.25 the first round has 55 against 53 %, and the second round, at the lower rate, 35 to 40 %.
- **This was first read as "on a busy device the comparison turns", and that was wrong.** With painting R had 95 % in time and today 32 %. But painting loads the whole machine, over the limit of 85 % at which a run is void here, so the players who watch, the server and the simulated network were slowed too, and only one upload was run.
  With only the director slowed it is 84 against 60 % at 1.0 Mbit/s, and 33 against 83 % at 0.75: see [the second round](alm-ar-eye-busy-device.md).
- **Rounds differ.** R without painting had 74 % in the counted runs here and 58 % in the second round, in the same cell. Differences of 15 points between rounds are possible.

### The snapshots, on paper only

At half the frames the snapshots are the largest part of what the director sends: about 75 kB/s to two players on a good network and at 1.0 Mbit/s, each 12 to 14 kB. No build and no run was made for this.

- **They go out on two paths with the same contents.** Once a second on the reliable path when anything changed (`use-arena-network-transport-support.ts`), and once more on the game lane after every accepted hit and pickup (`send-held-arena-snapshot.ts`). The hit itself also goes out with its combat tick.
- **What one holds,** in a full three-player match of the simulation, 17.6 kB:

| Part                                   | Size   | Is it needed that often?                                                            |
| -------------------------------------- | ------ | ----------------------------------------------------------------------------------- |
| The last 24 events                     | 6.4 kB | They are history. A page that was there has them; a newcomer needs them once        |
| Targets                                | 4.6 kB | Yes, they change                                                                    |
| The arena's layout                     | 2.4 kB | **No.** Every arena is made with the same layout and nothing in the game changes it |
| Pickups                                | 1.6 kB | When one changes                                                                    |
| Players                                | 1.2 kB | Partly: the positions are in the frames too                                         |
| Match, active event, wave and the rest | 1.4 kB | Mostly when they change                                                             |

- Layout and old events are half of a full snapshot. Leaving them out is a change of the game's own message and needs an answer for newcomers and for a new director, who rebuild the arena from it. The valley above warns that fewer bytes are not better at every upload, so it would need its own comparison.

### Where a frame waits, on paper only

No build and no new run; read from the code and from the counted runs. The age is that of frames that arrived over a peer link. The wait in the browser is **estimated**: the unsent bytes of the lane at the send, divided by half the upload, as two links share it. The rest is the age less that.

| Upload, way | Age, median and 90 % | Of it in the browser's channel | The rest: packets on their way and the simulated link | A newer frame was sent before this one arrived |
| ----------- | -------------------- | ------------------------------ | ----------------------------------------------------- | ---------------------------------------------- |
| 0.75, A     | 1.7 and 3.3 s        | 0.6 and 1.2 s                  | 1.1 and 2.4 s                                         | 96 %                                           |
| 0.75, D     | 1.6 and 2.9 s        | 0.5 and 1.2 s                  | 0.9 and 2.1 s                                         | 97 %                                           |
| 1.0, A      | 1.4 and 2.6 s        | 0.4 and 0.9 s                  | 1.0 and 2.0 s                                         | 97 %                                           |
| 1.0, D      | 1.2 and 2.0 s        | 0.5 and 1.0 s                  | 0.8 and 1.5 s                                         | 99 %                                           |

- **Rallar's own queue: hardly.** The latest-wins stage (`ALOutboundPublicationStage`) keeps one frame and hands it on every 100 ms. Under A and D 9.7 to 9.8 frames a second left it at every cap, so it does not hold them back. The time inside it was not measured by itself.
- **The browser's channel: about a third.** Rallar sees it (`bufferedAmount`) but cannot take back or replace what it has handed over.
- **This is A and D.** Under F at 1.0 Mbit/s the median age was 0.7 s, and for 87 % a newer frame had been sent.
- **Beyond it: about two thirds.** Rallar does not see this, only its effect, a longer round trip. The lane is ordered and repeats what is lost, and the simulated link drops 0.4 to 0.7 % of the packets when its queue is full, so one lost packet holds up everything behind it, 14 kB snapshots included. How much of the rest is that and how much is plain queueing was not separated.
- **What latest-wins does today:** it replaces a frame only before it is handed over, by the clock. It does not look at the channel. The peer lane takes messages up to 64 KiB, which is about twelve frames or one second at half of 1.0 Mbit/s; above that a message is held back or goes to the server.
  The realtime lanes do replace by key, but also only what still waits in Rallar, above their own mark. They are unordered and repeat nothing, which is why the second send gets through.
- **What is left over, as an idea and not a finding:** the stage could hand over the next frame only when the channel has nearly emptied, so that the newest replaces the older one while Rallar still holds it. That reaches at most the browser's third.
  The other two thirds need fewer bytes on the way, or a lane for frames that is neither ordered nor repeated, as the second send already is. Holding frames back would also keep the links below the limit at which messages move to the server, so it can fall into the same valley. It needs its own rules and runs.

### What the check found

- **The row LARGE proved nothing at first.** The bench sent its 60 kB message on a lane that the director no longer uses under F, so nothing went out, in the pilot too. The row was repeated with a repaired helper that records each send (LARGE2). SHORT was repeated with a longer recording, because its end lay outside the first one (SHORT2). These ten runs and the twelve of today's way under "Painting pages" came after the check. What F costs there: after a pinch of 3 s it sometimes runs a whole minute at half the pace, and the director stands 17 to 19 % of that time (11 to 15 % of the whole recording).
- The limit of 1 s for "in time" equals the 1 s queue of the simulated network. With a limit of 0.5 s the gain in rule 1 at 1.0 Mbit/s would not be clear (+8 ± 19). The harm at 0.75 Mbit/s stays at every limit tried.
- The five differences pair runs that share nothing random, so pairing adds no strength. Five repeats is a small number, and four players scatter widely (A: 38 to 74 %).

An independent review of the code found, beside the late joiner: with only one open link, a room of two, a vanished player does start the slower pace; and in larger rooms one open link without traffic hides a full upload.

### The values

[`alm-ar-eye-full-upload-values.csv`](alm-ar-eye-full-upload-values.csv) has one line per run, the void and the extra runs included.

- **Rows and use.** `row` is the row of the rules, `way` the build. LARGE2 and SHORT2 are the repeats. The rows that begin with `diagnosis` are the 24 extra runs at 1.0 Mbit/s: `-painting` if the pages paint, `-old-base` for the base of #1413, `main` at 49f0f46690.
  `used` is `counted`, `void` (the first LARGE) or `diagnosis`. BACK covers all 140 s; GONE the 40 s after the player vanished, without that player.
- **Units.** `frames_`, `events_` and `intents_in_1s`, `fresh`, `stands`, `processor` and `first_by_motion_lane` are percent. `offered_kb_per_s` is what the director's peer links were given, in 1,000 bytes; it is empty for GONE.
- **Paths.** `due_by_server` and `due_by_peers` count one arrival per frame and player, by the path the frame was sent on; the `in_1s_` columns say how many came in time. `first_by_motion_lane` is the share of the shown positions of the director that came first by the second send, filled for the counted runs of today's way.
  `processor` leaves out the first 5 s of the window. `position_age_ms` is the mean of the medians of the players who watch.
- **Never sent.** `not_sent_to_a_player` is the percent of the due frames that the director sent to a player by no path. It is empty for GONE and JOIN.
- **Slower pace.** `slow_from_s` and `slow_to_s` are seconds of the measured window; an empty end means that it lasted to the end of the recording.
- **JOIN** has only the two times of the newcomer, counted from the click on "Quick Join".

A cell of the results table is the plain mean of its five lines, for example the frames in time:

```sh
awk -F, '$4 == "counted" && $5 != "" { n[$1 " " $2]++; sum[$1 " " $2] += $5 } END { for (k in n) printf "%s %.1f\n", k, sum[k] / n[k] }' \
    playground/alm/alm-ar-eye-full-upload-values.csv | sort
```

A share by path is the sum of its counts over the five lines. A difference with its half width pairs the lines of the same repeat, as rule 1 says. The raw recordings, about 0.8 GB, are not kept, and "Where a frame waits" cannot be recomputed from this file.

### Limits

- **Pages that keep up.** This round measured pages at their full rate. For a busy device see [the second round](alm-ar-eye-busy-device.md).
- **Room size.** Measured with three players, a few rows with four. Two players were not measured, and the code review shows a weakness there. For 5 to 200 players nothing here is evidence: the machine cannot carry them.
- Pages without painting at 19 frames a second, a server that keeps its data in memory, one machine, 50 ms each way, no loss but in LOSS and from a full queue, no jitter. How well the server path does depends on its compression.
- A cap that lasts much longer than a minute was not measured. The slower pace ends 60 s after the upload was last judged full, and while it holds the upload often is no longer full. So with a lasting cap F must be expected to return to the full pace for some seconds each minute.
- The code of the trial is not proposed and not published, so the findings of its review were not repaired.

### Recommendation

1. **Build neither part.** The second round finds the same for a busy device. Leave the director as it is today.
2. Look first at the frames that one player never gets: when only one link is over its limit, the frame goes neither there nor over the server. With today's way that was 4 to 14 % of the due frames at full uploads of 1.0 Mbit/s and more. See [the figures](alm-ar-eye-busy-device.md#frames-that-were-sent-to-one-player-only) and
   [`plans/active/alm-per-recipient-fallback.md`](../../plans/active/alm-per-recipient-fallback.md).
3. If the full upload is taken up again, begin with where a frame waits and not with how many are sent: a frame that is older than the next one should not hold it up, and the switch to the server path should not depend on a surplus. That concerns the platform and is a question of its own.
4. The arena's layout and the old events in every snapshot are the next plain candidate inside the game, with its own rules and runs.
