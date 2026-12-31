# A player's WebSocket connection is full: a fixed limit at the server, and no second copy while the first waits

A trial for [Adaptive ALM](../../plans/active/alm-adaptiveness.md) (D1483), started on the maintainer's word of 2026-12-30, "Start both
trials", in answer to "Should I start both trials, to build and measure only?". **It is built and measured only; nothing of it is merged.**
It follows [the trial of sending less](alm-shed-trial.md) (D1379), which ran one form of it in one condition.

The question: a weak player's WebSocket connection is full. The server keeps writing `live` copies into it, and pages and server send second
copies of messages whose first copy still waits. Do a fixed limit at the server and fewer second copies bring more of the important messages
through in time, in every condition that matters, with nothing clearly worse?

## The answer

**No way passes, so nothing here is proposed for building.** Each way had to bring 10 points more of the weak player's `command`s in time in two places. All three did too little in the second, a path of 40 kbit/s with text like a game's.

- **Both parts together (N + S) help much in one place and little in the other:** 30.6 ± 7.1 points more at 160 kbit/s with text that hardly shrinks, 5.2 ± 4.0 points more at 40 kbit/s with game text. At 160 kbit/s it probably does the same harm as S: 29.4 ± 12.7 or 35.7 ± 17.8 s longer without a `live` value and without being told, by the window taken, with the mark at 30. Its second runs were not made, since it had failed already. No other clear harm was found in the four conditions that judge it. The rules left the other nine out, because no way had passed.
- **The limit at the server alone (S)** gives 13.6 ± 2.8 and 2.0 ± 2.6 points, and it does harm: a sender goes 32 s longer without a `live` value reaching the weak player and without being told.
- **No second copy alone (N)** gives 5.5 ± 3.2 and 1.6 ± 2.9 points.
- **The price of N is silence.** Today about half of the weak player's own `command`s end in a wrong "failed", though everybody had them (17.1 % of all three players' `command`s). Under N none does, but about half get no end at all (17.4 %, against 1.6 % today). So N as built does not "fail typed". The cause was a fault of `main` that has been repaired since ([D1489](../../docs/decisions/alm/d1489.md)). With it such a `command` should read `expired`; that is not measured under N.
- **A server that refuses without a word costs N + S nothing that was found:** 94.8 % of the `command`s came in time there, 92.3 % today. That condition eased the test for N: its server is silent only because its budget of answers is set to 1 a second and not 10, and it was therefore made to judge nothing, on 2026-12-30, after pilots of today and of R + S and before any run of N.
- **A fault of `main` stands in the way, under every way:** a weak upload switches the compression of the download off. It probably explains most of the small gain with game text. Once it is repaired, 40 kbit/s may no longer be a full connection, and the question would need a new trial with its own rules.

**What stays the maintainer's to decide:** whether the server may refuse a `live` copy to a full connection (question 11 of the plan), and whether the ruling "Keep 2 s, state the limit" (D828) may be reopened for N. This trial gives no reason to do either now.

## The weakness on today's `main`

`main` at f79f67a0, unchanged, three players over `ws`, one of them weak with 160 kbit/s each way for 120 s, "mostly `live`", hard text (both
below). Runs that do not count. The server's writes are recorded at its sockets by [`tap-server-writes.ts`](https://github.com/intact-software-systems/ar-eye-hunter/blob/efdc23502735a73e611623454040be5f14796b56/playground/alm/full-connection-trial/tap-server-writes.ts).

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
([`compression-probe/`](https://github.com/intact-software-systems/ar-eye-hunter/blob/efdc23502735a73e611623454040be5f14796b56/playground/alm/full-connection-trial/compression-probe/client.ts)): the same text took 29 to 164 bytes before and after, and 2,149 while the half frame waited, with either setting of the compression.

- A player with a weak upload nearly always has a frame half arrived. In the pilot at 40 kbit/s with game text the weak page received 1.42 million characters in 0.60 MB, about 2.4 to 1; on a path that was not full about 8 to 1.
- The cause lies in Bun by its behaviour; its code was not read, nor a newer version tried. Nothing is built for it here.
- Every way compared here has the fault, so the comparison is fair. **For the marks:** if it is repaired later, the same narrow path is less full, and the deciding place "narrow, game text" at 40 kbit/s may no longer be a full connection. What S and N are worth there would have to be measured again.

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

## Results

**No way passes. S, N and N + S each miss the mark in "narrow, game text", and S also does harm in "narrow".** 110 counted runs from commit f05db39e, built on `main` at f79f67a0 and so before the repair of D1489; "today" means that build. 70 of them are in the two deciding places, none void, none left out, the processors at most 48 % busy. [One line for each run](alm-full-connection-trial-runs.csv) has all its measures and the SHA-256 of its full file; the full files, 169 MB, are not in the repository.

`command`s in time, both ways, points against today; ± is the 95 % half width over five values. A pass needs a clear gain of 10 or more in both places.

| Way   | Narrow: runs | Gain       | Narrow, game text: runs | Gain      | Verdict                   |
| ----- | ------------ | ---------- | ----------------------- | --------- | ------------------------- |
| A     | 33.8 to 42.9 | -          | 24.4 to 33.8            | -         | -                         |
| S     | 46.7 to 57.3 | 13.6 ± 2.8 | 27.7 to 36.0            | 2.0 ± 2.6 | Fails in game text; harm  |
| N     | 41.2 to 45.0 | 5.5 ± 3.2  | 30.0 to 35.6            | 1.6 ± 2.9 | Fails in both             |
| N + S | 63.8 to 75.6 | 30.6 ± 7.1 | 32.3 to 37.7            | 5.2 ± 4.0 | Fails in game text        |
| R + S | 61.9 to 70.0 | 30.1 ± 6.0 | not run                 | -         | For reference, no verdict |

- Second blocks were run where the rules ask for them: A, S and N in game text, whose first five blocks were close, and A and S in "narrow", for S's harm.
- **Harm of S:** the longest time in which a sender had no `live` value kept by the weak player and was not told so grew by 31.8 ± 11.9 s in "narrow" (mark 30); after the first five blocks it was 35.5 ± 23.4.
- **N + S probably does the same harm.** The rules let only the first 120 s judge, but the judge took this one time over all 150 s, as its code did before any counted run. Over 150 s it is 29.4 ± 12.7 s, just under the mark; over 120 s 35.7 ± 17.8 s, clear and over it. S is over the mark both ways, 31.8 ± 11.9 and 35.4 ± 16.2 s.
  By the rules a harm is run a second time before it counts. That was not done for N + S, since it had failed already. What else is not shown to be harmless stands in a list below.
- R + S, for reference, was good again 7.2 ± 5.2 s later than today in "narrow", which is over the mark of 5 s. Its harms were not run a second time, since it can never be chosen.
- The players on a good path were served as before under every way, in both places.

### Not shown to be harmless

No clear harm, but the interval reaches past the mark, so harm is not ruled out. Points or seconds against today.

| Condition         | Way   | Watched                                                                                                                                                                 |
| ----------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Narrow            | S     | `command`s from the weak player -1.8 ± 5.2, within 5 s -1.1 ± 4.0; `notification`s from it -1.0 ± 4.9; wrongly failed +4.1 ± 4.2                                        |
|                   | N     | Good again +5.0 ± 5.8 s                                                                                                                                                 |
|                   | N + S | Longest silence +29.4 ± 12.7 s; good again +4.2 ± 7.8 s                                                                                                                 |
| Narrow, game text | S     | Longest silence +23.1 ± 28.5 s; in the room -2.8 ± 6.3; in the server's lists +4.1 ± 13.5                                                                               |
|                   | N     | In the room -2.8 ± 6.3; in the server's lists -0.5 ± 13.3                                                                                                               |
|                   | N + S | Longest silence +10.9 ± 65.9 s; `command`s from the weak player +4.5 ± 10.0; in the room -2.8 ± 6.4; in the server's lists +2.3 ± 11.6; wrongly acknowledged +1.1 ± 5.0 |
| Refusing          | N + S | `notification`s +2.2 ± 8.3                                                                                                                                              |

"Refusing silently", which judges nothing, has one more for N + S: `command`s within 5 s, +3.9 ± 13.4. "Reconnects" has none.

### A price of N that no mark measures: silence in place of a wrong "failed"

What the weak player's page was told in the end about its own `command`s that everybody had, in "narrow", as a share of all `command`s of the three players due in the first 120 s:

| Way   | Acknowledged | "Failed" | No end told |
| ----- | ------------ | -------- | ----------- |
| A     | 1.4 %        | 17.1 %   | 1.6 %       |
| S     | 1.6 %        | 15.9 %   | 2.0 %       |
| N     | 5.4 %        | 0 %      | 17.4 %      |
| N + S | 16.2 %       | 0.7 %    | 6.7 %       |
| R + S | 15.3 %       | 0 %      | 7.0 %       |

So N alone takes a wrong answer away and gives none. "No end told" means that the handle still read `transport-accepted` one to nearly three minutes after the `command` was due, though its life is 30 s. The rules say that N gives such a send up "at its deadline"; it did not.

**The cause is a fault of `main`; N makes it show far more often.** Under A 126 of the 999 `command`s that the weak player's page sent in the whole 150 s of the ten runs had no end, 82 of 751 in the first 120 s ([`commands-without-outcome.json`](https://github.com/intact-software-systems/ar-eye-hunter/blob/efdc23502735a73e611623454040be5f14796b56/playground/alm/full-connection-trial/commands-without-outcome.json)). All were due in the last 9.6 s before a connection ended, 4 to 9 at each of the 16 ends.
The deadline of a sent `command` is read on the clock of the connection it left on, which ends with that connection. **It has been repaired on `main` since** ([D1489](../../docs/decisions/alm/d1489.md)): such a `command` now reads `expired`, a last word, but nothing more is delivered. Six further runs of "narrow" under A, made for that repair with this trial's stand, left 8 `command`s a run without an end before it and none with it. All 24 that read `expired` had reached both other players.

Under N 155 of the 314 `command`s without an end had passed their 30 s while the connection still stood. The same fault explains them: a sent `command` turns `expired` only when somebody reads its state or waits for it, and the trial's page read a state when an event of that send came, otherwise once, at the end of the run. For these no event came after their deadline, and at the end that connection was gone. Tried on the page's own register of sends: read once after the deadline while the clock stands, it says `expired`; read only afterwards, it never does.
So an application that waits for the end of its `command` would have been told about those. Today few are left open, because a wrong "failed" comes after 8 s. With the repair N's 17.4 % would probably read `expired` too, although everybody had them; that is not measured.

### The price where a server refuses and where a connection breaks

Five blocks each, all three players judged in the first two, the cut player in the third. Lowest to highest run, and the difference to today.

| Condition         | Measure                    | A            | N + S        | Difference | R + S, for reference |
| ----------------- | -------------------------- | ------------ | ------------ | ---------- | -------------------- |
| Refusing          | `command`s in time, %      | 88.9 to 95.6 | 91.7 to 96.1 | 2.6 ± 3.4  | -1.1 ± 5.8           |
|                   | `command`s within 5 s, %   | 80.0 to 90.0 | 87.2 to 95.0 | 4.0 ± 3.3  | **-25.7 ± 21.4**     |
|                   | `notification`s in time, % | 85.0 to 100  | 90.6 to 97.2 | 2.2 ± 8.3  | -0.2 ± 10.2          |
| Refusing silently | `command`s in time, %      | 91.1 to 95.0 | 86.7 to 100  | 2.4 ± 5.4  | not run              |
|                   | `command`s within 5 s, %   | 85.6 to 89.4 | 76.1 to 100  | 3.9 ± 13.4 | not run              |
|                   | `notification`s in time, % | 90.6 to 97.8 | 93.9 to 98.3 | 3.7 ± 2.6  | not run              |
| Reconnects        | `command`s in time, %      | 98.5 to 100  | 98.3 to 100  | -0.1 ± 1.9 | 0.1 ± 1.0            |
|                   | `command`s within 5 s, %   | 97.1 to 100  | 96.5 to 100  | 0.2 ± 2.9  | **-22.5 ± 1.8**      |

- **N + S does no clear harm in any of them.** One is not shown to be harmless: `notification`s under "refusing", whose interval reaches down to -6.1 with the mark at -5. "Good again" says nothing in the two refusing conditions, since that server goes on refusing after the bad time.
- **Waiting 10 s for every receipt (R + S) is slow where something is refused or lost:** a quarter of the `command`s no longer came within 5 s. N avoids that, which is what it was built for.
- In "reconnects" the server wrote 13 % fewer `live` copies under N + S, 1,617 to 1,682 and not 1,890 to 1,900, and held at most 18 KiB unsent for the cut player, not 113.

### Refusals without an answer, and what the sender sees

The server answers at most 10 refusals a second on one connection. Past that it is silent, with the default budget too: in "narrow" the refusals fall in bursts within one second. All refusals of a run from the start of the bad time on:

| Condition         | Way   | Runs with a silent refusal | Refused | Of them silent | `command`s and `notification`s sent up to 3 s before a silent refusal ended as |
| ----------------- | ----- | -------------------------- | ------- | -------------- | ------------------------------------------------------------------------------ |
| Narrow            | A     | 9 of 10                    | 910     | 692            | 57 % failed, 22 % acknowledged, 21 % no end                                    |
|                   | S     | 9 of 10                    | 947     | 676            | 53 % failed, 42 % acknowledged, 5 % no end                                     |
|                   | N     | 4 of 5                     | 176     | 110            | **all without an end** (24 of 24)                                              |
|                   | N + S | 4 of 5                     | 292     | 215            | **all without an end** (25 of 25)                                              |
|                   | R + S | 3 of 5                     | 79      | 29             | all without an end (12 of 12)                                                  |
| Narrow, game text | A     | 4 of 10                    | 277     | 230            | 50 % failed, 50 % acknowledged                                                 |
|                   | S     | 4 of 10                    | 211     | 134            | 80 % failed, 20 % no end                                                       |
|                   | N     | 0 of 10                    | 0       | 0              | -                                                                              |
|                   | N + S | 0 of 5                     | 0       | 0              | -                                                                              |
| Refusing silently | A     | 5 of 5                     | 5,839   | 4,637          | 93 % acknowledged, 7 % failed                                                  |
|                   | N + S | 5 of 5                     | 4,913   | 3,732          | 96 % acknowledged, 4 % failed                                                  |

"Refusing" and "reconnects" had no silent refusal under any way. The record of a refusal names no message, so the last column shows the weak player's sends nearby (all players' in "refusing silently"), not proven to be the refused ones; most refused copies are `live`.

- **While the connection stands, nobody is left without a word:** in "refusing" and "refusing silently" every `command` and `notification` ended, as acknowledged where everybody had it, and as failed (expired under R + S) where somebody missed it. Under R + S those read `expired` only because the page read them at the end of the run, while the connection stood; by the register of sends, an application that waits is told at 30 s.
- **On the full path the sender under N and N + S hears nothing.** Nothing gives the send up, and its deadline is seen only by who asks while the connection stands (the fault above). Today about half of them end as failed.

### Why game text gains so little

The fault of the compression explains probably most of it. Two further runs each of A and N + S kept every frame of the weak player's path, outside the marks:

- Under N + S in game text 56 and 48 % of the bytes on the weak player's download were uncompressed frames of more than 1,000 bytes, today 56 and 51 %.
- First copies of `command`s and `notification`s and the receipts alone are about 8,000 characters a second there, and the path takes 5,000 bytes a second. Uncompressed they do not fit, whatever is held back. Compressed they would take about 1,200 bytes by an estimate from the frames that could be matched.
- In "narrow" the same traffic is about 10,400 characters a second on a path of 20,000 bytes. It fits even uncompressed, so there N + S has room to help.

It is not proven: that needs runs with the compression repaired. Those would be a new trial with its own rules, not a rerun of this one.

### When the compression is lost

24 runs of today's build, outside the marks: only the weak page's upload is capped, its download is free, text like a game's, two runs a cell.

| Upload        | 10 `live` a second: frames sent plain | Download     | 5 `live` a second: frames sent plain | Download |
| ------------- | ------------------------------------- | ------------ | ------------------------------------ | -------- |
| 40 kbit/s     | 92, 93 %                              | 1,007, 1,015 | 44, 75 %                             | 276, 480 |
| 60 kbit/s     | 69, 77 %                              | 719, 811     | 0.4 %                                | 73, 71   |
| 100 and above | 0.2 %                                 | 112 to 118   | 0.4 %                                | 69 to 73 |

- **It is lost when a page offers more than its upload takes**, here about 67 and 44 kbit/s. The download, in kbit/s, then grows 4 to 9 times.
- While a frame of the page was arriving, 97 to 100 % of the server's frames went out plain; at other times 0 to 7 %.

### The recount

An independent agent computed every measure of the 110 runs from the full files, with code of its own written from the rules, before it looked at these figures. It had seen the verdict in the log of the runs. **All gains, harms, tables of ends and refusals agree, and so does the verdict.** The recount found three errors and a review of this report a fourth; they are repaired here:

- The judge took "wrongly failed" and "wrongly acknowledged" over all 150 s of a narrow path and not over the 120 s that count. No harm came or went. The small tables carry the repaired figures.
- The list "not shown to be harmless" had two entries, not all of them.
- The time for which a `command` had shown no end was given as 35 to 155 s.
- The longest silence was given over 150 s only. Both windows stand above now.

One choice the rules leave open: a way with five blocks is compared with the first five of today's ten. Compared with all ten, N + S gains 3.5 ± 2.0 and not 5.2 ± 4.0 points with game text, and 30.5 ± 7.1 in "narrow". No verdict changes.
"Seconds until a failed `command` is said to have failed" is taken only over `command`s that somebody missed, so it says little about the weak player: its own failures were told after 8.0 s at the median today and under S, nearly all of them wrong.
The time in the room and the server's lists cover all 150 s too. Not recounted: the pilots, the runs that kept every frame, the runs with a narrow upload, and the cost at the server.

### What it costs the server

One message to 200 connections, of which half hold unsent bytes, measured alone and not in a room of that size: S adds about 5 to 6 µs for each `live` message, N about 20 µs for each `command` or `notification`; nothing measurable with the switches off.
Calculated for a room of 200 in which each player sends 8 `live`, one `command` and one `notification` a second: about 9 ms and 8 ms of one processor each second, under 1 % each.

### Where the runs and the code are

[The CSV file](alm-full-connection-trial-runs.csv) holds every judged figure of the 110 runs. The times of the single messages are in a small table for each run [on the branch of #1567](https://github.com/intact-software-systems/ar-eye-hunter/tree/efdc23502735a73e611623454040be5f14796b56/playground/alm/full-connection-trial/runs), at a fixed commit, since they are too large for `main`.
The scripts that ran, judged and exported this stand [beside them](https://github.com/intact-software-systems/ar-eye-hunter/tree/efdc23502735a73e611623454040be5f14796b56/playground/alm/full-connection-trial/), as do the trial's product code and its switches on that branch. None of it is on `main`.

### What is not known

- The nine conditions that were not run: fallback, too much, short queue, room of 8, many senders, lossy, good, slow page and the burst after a reconnect. N + S is not shown to be harmless there.
- What S and N are worth with the compression repaired, and what the sender is told under N with the repaired deadline (D1489).
- The runs that kept every frame and those with a narrow upload have no data in the repository; the shares of uncompressed bytes come from files outside it.
- One machine, one weak player, local servers, three players. The two deciding places are alike, see the rules.
- S alone was not tried in the price conditions, nor N alone.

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

- **The bad time of a narrow path is 150 s, of which 120 count.** In the pilots 42 of 68 and 60 of 92 `command`s that reached the weak player in time under A came after its path was free again (a later count from the raw files gives 58 of 92). Without that tail 10 and 18 % of those due came in time, not 28 and 38 %.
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

Read on 2026-12-30; #1514 has ended since without a proposal ([D1448](../../docs/decisions/alm/d1448.md)). None of the trials measures what is measured here. N changes the page's outbound runtime and its store lane, two files that #1512 changes too.
On 2026-12-31 the maintainer answered that the reports of #1512, #1513 and this trial's #1567 go into `main` and the three drafts are closed. So none of their code lands, and what follows says how the trials relate, not what is to come.

- **#1512**, a `command` keeps its time: `rtc` only. N gives the same idea to `ws`: a copy that waits charges no try. (Added with the results, 2026-12-31:) By its own account #1512 does not reach the WebSocket client or server, so with it in, what N does over `ws` stays the same: by reading, not by a run.
- **#1513**, a room stays online: it changes when a page ends a slow connection. Under it the queue is not thrown away after 70 s, so the server would hold even more for a weak player than the 5 MB above. S and N limit that.
- **#1514**, `live` goes over the server while a peer link stands still: a healthy player whose link to the weak one is full then sends all its `live` through the server, which writes a copy to the weak player's connection. That is the case S is for. Today, with
  fallback, S has nothing to drop. (Added with the results, 2026-12-31:) **Its form was not run beside S:** the rules give it a run only if a way passes.
- **D828**, "Keep 2 s, state the limit", is about the server's own resend. N at the server keeps the 2 s and skips a try whose first copy still waits, but it changes what that ruling left alone, and question 7 of the plan's section 9 is open. So N and S are the maintainer's to decide, whatever the figures.
- An application that sets its own time to wait for a receipt: whether N's 10 s may stand above it (ruling 1) is part of that question.
