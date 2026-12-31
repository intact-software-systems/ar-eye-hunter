# The second form of the switch to the server path

Follows the first form's comparison (D1378), which stands on #1413. Decision id reserved: D1448. The maintainer, 28 December: "I think we should go ahead with the plan and start all we can. Evidence-based research towards a more
adaptive Rallar", and on when it may land: "I think we should go ahead with the adaptive behavior into main once the evidence is clear and the branches are green. We don't have to wait for 1.0 cleared." (D1449). The writes outside AppInbox need an answer of their own.

This page was committed before any code of the second form.

## What the first form did wrong

1. It starts on a good network: after one 60 kB message, at a match's start, when one player vanishes.
2. It loses more `command` copies than today while the server path is silent, because it moves them too.

## Step 1: which signal tells a full upload from a burst

Read from the recorded runs of the first comparison (unsent bytes each 500 ms, 45 publishers on a good network, 70 on a bad one), then from 28 new recordings of today's code (`main` 664c41f6f, each 100 ms, seeds 31 to 43 of the bench and
nine runs of AR Eye Hunter; one or two recordings a case; none is used in the comparison below).

| Signal                                             | Good network                                                                         | Upload too narrow                              | Verdict                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------- | ----------------------------------------------------------------------- |
| 64 KiB unsent (the first form)                     | A 60 kB message and a match's start reach it                                         | After 1.1 to 7 s                               | Cannot tell them apart                                                  |
| Bytes over a mark for a time, and still draining   | None                                                                                 | After 4 to 50 s                                | Too late: a link that is suddenly too narrow sends nothing for 4 to 5 s |
| Unsent bytes through the drain rate, against 0.5 s | Starts in most runs                                                                  | After 0.5 to 2 s                               | Too nervous                                                             |
| **How long the oldest unsent bytes have waited**   | At most 0.34 s; one 0.8 s with 5 % loss; one 0.52 s when the page itself was blocked | Over 0.5 s after 0.6 to 5.4 s, then up to 29 s | **Separates them**                                                      |

- **The rule, as simple as it can be:** _a link stands when something handed to it one second ago is still unsent._ One second is what a `live` message lives. One mark for each link is enough: the time, and the bytes handed over so far. When the
  marked bytes have left, a new mark is set. The page looks only when it sends a `live` message.
- Replayed on the 28 recordings like that: no start in the 16 publishers' recordings with 3 or 7 players on a good network, a 60 kB message each 10 s, a page that stalls 3 s each 20 s, both together, or 5 % loss, and none in five runs of AR Eye Hunter. With a narrow
  upload it starts after 1.2 to 2.3 s, and after 5 to 6 s where the upload is nearly enough. At 0.75 s it would start falsely in one run of the game.
- **What no rule tells in time:** a player who vanished looks the same as a narrow upload for the first seconds, since neither link moves. The page drops such a link after 5 to 8 s. So a false start there is made short instead: the switch ends with the link that caused it.
- **Why the match's start is no longer a problem:** the first arena puts 20 to 54 KiB on a link at once, and it is gone within 0.1 s.

**The silent server.** The page's own unsent bytes show it only after 12 to 26 s, because the operating system takes them first. On a quiet day the page hears from the server every 15 s at most, so silence alone proves nothing. It has to ask: the
clock request over the socket exists on both sides and costs no row.

**Where today chooses badly.** `live` in time from the weak player, today's code, one run each:

| Upload    | 240  | 500  | 625   | 1,000 kbit/s |
| --------- | ---- | ---- | ----- | ------------ |
| 3 players | 56 % | 91 % | 100 % | 100 %        |
| 7 players | 6 %  | 73 % | 46 %  | 15 %         |
| AR Eye, 3 | 50 % | 44 % | 60 %  | 51 %         |

With 7 players it is worst where the upload is best: with five links one or two always have room, and today a message goes to the server only when all are full. In AR Eye at 240 to 625 kbit/s 84 to 97 % of the frames already go over the server
and half are late, because the game's other lanes, which have no server path, fill the upload. No switch repairs that.

## The second form

- Only `live` sends with a fallback move. `command`, `notification` and `rtc`-only messages go exactly as today.
- It starts at a `live` send when any open peer link stands (the rule above).
- It lasts 60 s, as the first form's did, and then the links are looked at again. It ends at once when the link that started it is gone.
- It holds only while the server answers: when nothing came from the server for 2 s the page asks, and when nothing comes within 2 s more, `live` goes as today until the server is heard again.
- No setting, no public surface, no change on the wire.

**Does the per-recipient fallback ([plan](alm-per-recipient-fallback.md), section 5; not built) do part of this better?** AR Eye's session found that 4 to 14 % of the due frames at 1.0 Mbit/s and more went to one player only, 98 % of them because one of two links
was full. The second form covers that, since one standing link is enough. The per-recipient way would leave the good link in use. But for a sender of 5 messages a second it costs the server about the same: about 25 rows inserted, 15 updated and 12 deleted a second for the one player,
calculated from the 5, 3 and 2 to 3 rows a message measured for a room send over the server (row X4 of the first form's comparison, `playground/alm/alm-server-path-hold-comparison.md`, 3 and 7 players). It also needs a second leg for each send, and in rooms of 5 or more it only sees direct neighbours.
It stays the way for a link that never opens, which this switch does not see: on `main` 1ee562edc a player whose peer links never open gets none of the `live` messages of a page that has another link open (2 runs with 3
players in Chromium, 27 December, no added loss; D1359 states this loss).

**What it cannot do:** a relay with a full link holds messages of others, and their senders do not see it. So in rooms of 5 or more it helps the weak player's own `live`, not what passes through that player.

## What is measured, and what decides

Ways: A today (`main` 664c41f6f), H the first form, N the second form, W always over the server. All built from that `main`. Five seeds, 1 to 5, the ways of a seed in a row in the orders of the first comparison; 60 s of bad time; the instruments of the
first comparison. The first form's rules for clear differences, close results and void runs hold.

| Condition                                                       | Players | Ways                    |
| --------------------------------------------------------------- | ------- | ----------------------- |
| Upload 240 kbit/s                                               | 3       | A, H, N, W              |
|                                                                 | 7       | A, N, W                 |
| Upload 500 kbit/s                                               | 3, 7    | A, H, N, W              |
| Upload 625 kbit/s                                               | 3       | A, N                    |
|                                                                 | 7       | A, N, W                 |
| Upload 1,000 kbit/s                                             | 3       | A, N                    |
|                                                                 | 7       | A, H, N, W              |
| One receiver with 256 kbit/s down                               | 3       | A, H, N, W              |
| Good network                                                    | 3       | A, H, N                 |
|                                                                 | 7       | A, N                    |
| A 60 kB message each 10 s                                       | 3       | A, H, N                 |
| The publisher's page stalls 3 s each 20 s                       | 3       | A, N                    |
| 5 % loss                                                        | 3       | A, N                    |
| One player vanishes                                             | 3       | A, H, N                 |
| 384 kbit/s, and the server path silent from 20 to 50 s          | 3       | A, H, N, W              |
| AR Eye Hunter: no cap; no cap with stalls; 625 and 1,000 kbit/s | 3       | A, N, and W at the caps |

**The named measure:** the share of the weak player's `live` copies that arrive within 1 s. **The smallest gain worth having:** 10 points. **The deciding places:** 240 kbit/s with 3 players and 1,000 kbit/s with 7.

N is proposed only if all of this holds:

1. **Gain:** clearly better than A by 10 points or more in both deciding places, and in no condition clearly worse.
2. **No false start:** in every run on a good network, with the 60 kB message, with stalls and with loss, no `live` goes over the server that would not under A. When a player vanishes, `live` is back on the links 12 s after at the latest.
3. **Commands never worse than today:** over all runs of a condition not more `command` copies missed than under A, beyond one in a thousand; the same for `rtc`-only copies. Judged first where the server is silent.
4. **Silent server:** `live` in time during the silence is not clearly worse than under A.
5. **Nothing else clearly worse:** `live` between the others, forwarded copies, duplicates, messages told `failed` that everyone had, mean age on a good network (limit 20 ms).
6. **Against the first form:** not clearly worse than H by more than 5 points where H gains. **Against W:** its figures and its server cost stand beside; N must cost the server less where the network is good.

**The order, and a stop rule** (added on 28 December, 19:09 UTC, at the orchestrating session's request; no outcome had been read, and the marks are not changed). What can sink the form runs first: the good network with 7 players, the silent server, then
1,000, 500 and 625 kbit/s with 7 players. Each is judged when it is complete. If one fails its mark, the series stops there and the rest is not run.

**Not mixed with other work.** Another session changes when a `command` that waits for its link is given up. Neither build contains the other's change, both are measured against the same `main`, and neither counts the other's gain.

**The range:** measured at 3 and 7 players. A star up to 4 players, a tree from 5 and a mesh from 16 behave differently; anything said for 2 to 200 beyond these sizes is calculation and marked as such.

**The database.** This writes outside AppInbox, as the first form does. The rows a second are counted again in the runs at 240 kbit/s. What the same messages would cost through AppInbox is measured with an existing AppInbox mutation, named here before its run.

**The mutation: a CRDT append** (`rallar.crdt.update.v1`, through `AppCrdtInboxService`). It is the nearest there is: it arrives over the page's socket, is stored through AppInbox and is given to the room over the server. It does more than a `live` message needs, since it
keeps the document's history. So its rows are split by table: those of AppInbox and its outbox, which any mutation there writes, and those of the document.

- Two senders, 5 messages a second each, about 3 kB each, on a good network, 60 s; rooms of 3 and 7; three seeds, the ways in turn. Ways: nothing sent; `live` always over the server; the append, one document for each sender.
- Reported: rows inserted, updated and deleted for each message, by table, the server's CPU time for each message, each less what a room costs that sends nothing; and the age of the copies.
- No mark decides here. The figures go to the maintainer with the question on the writes outside AppInbox.

## Result in AR Eye Hunter: two marks missed (30 December)

50 runs, five a way, 60 s each, 3 players, the director's page is the weak one. None void. Recounted from the recordings by another reader with their own scripts: every share agrees; what they corrected is worked in. "±" is the 95 % range of the paired difference.

| Share that arrives within 1 s, director's page | A      | N      | W       | N − A       |
| ---------------------------------------------- | ------ | ------ | ------- | ----------- |
| 1,000 kbit/s: `live`                           | 37 %   | 94 %   | 100 %   | +57 ±23     |
| 1,000 kbit/s: events                           | 35 %   | 95 %   | 100 %   | +60 ±25     |
| 1,000 kbit/s: snapshots                        | 32 %   | 92 %   | 100 %   | +60 ±24     |
| 625 kbit/s: `live`                             | 61.5 % | 61 %   | 98 %    | −0.5 ±5     |
| 625 kbit/s: events                             | 60 %   | 17 %   | 99 %    | **−43 ±8**  |
| 625 kbit/s: snapshots                          | 52 %   | 10 %   | 97 %    | **−42 ±7**  |
| 625 kbit/s: `rtc`-only presence                | 48 %   | 10.5 % | 99 %    | **−38 ±9**  |
| 625 kbit/s: heartbeats, always over the server | 67.5 % | 53 %   | 97 %    | **−14 ±11** |
| No cap, with or without stalls: all kinds      | 100 %  | 100 %  | not run | none        |

W sends all of the game's fallback sends over the server, not only `live`.

- **Mark 5 is missed at 625 kbit/s.** Events and about half of the snapshots are `notification` sends with a fallback; the other snapshots are `rtc`-only. Under A the links are so full that 83 % of the events and 82 % of the snapshots with a fallback are refused there and go over the server. Under N `live` leaves, the links take
  them again (80 % and 84 %) and still do not carry them in time: the median age of an event rises from 0.9 to 2.0 s. Snapshots with a fallback fall from 58.5 to 14 % in time, `rtc`-only ones from 44 to 5 %. "Exactly as today" for the other kinds is true for the code and false for the outcome.
- **Mark 2 is missed with stalls.** In 5 of 5 runs 71 % ±5 of the `live` sends in the window go over the server, under A none. Seven times the switch starts, each time within 0.24 s after a stall ends; in all five runs the hold that fills the window began 12 to 18 s before it. Nothing arrives late; the cost is the server's.
  The cause, measured afterwards in three uncounted runs that record each look: right after a stall the page takes 5 to 18 kB for unsent for 3 s, and one turn of the event loop later it reports nothing unsent. The new count below stayed under 520 ms of the 1,000 it needs in the same runs, and at 625 kbit/s it started at the same look as the old one.
- So N as built is not proposed. The first fault is in what moves, the second in how the wait is measured.

## The third form, and the last one: what is looked at before its code

Agreed with the orchestrating session on 30 December: one more form, with a change for each of the two faults. Another reader looked for gaps in these rules, and they were changed for what was found. If it misses a place that decides, the trial ends, and the report says which part of the gain simpler means could bring. These rules are committed before its code.

**The signal, replayed on the recordings.** Time between two looks at a link counts as waiting for 250 ms at most. A look is each hand-over to that link and each `live` or `notification` send with a fallback. So a stall adds 250 ms, not 3 s. The buffer rows (each 100 ms) of the runs above were replayed with the old and the new count. A send right after a stall was judged with the last row from before it. That assumes the cause of the false starts, so the first line below shows only that the new count would cure them if the cause is right;
four runs that record each look, and what the page reports a moment later, test the cause before the code:

| Recordings                                                                     | Pages | Old count                           | New count                                |
| ------------------------------------------------------------------------------ | ----- | ----------------------------------- | ---------------------------------------- |
| AR Eye, no cap, stalls (A and N)                                               | 10    | false start in 10                   | in none                                  |
| AR Eye, no cap (A and N)                                                       | 10    | in 1 (the run itself did not start) | in none                                  |
| Bench: good network, stalls, loss, 60 kB messages (A and N, 3 and 7)           | 100   | in 6, all in the page that stalls   | in none                                  |
| Bench and AR Eye with a narrow link, the pages that feel it; AR Eye today only | 120   | start after 1.2 to 8.4 s, or none   | the same tenth of a second in every page |
| Bench, a player vanishes                                                       | 20    | start after 1.2 to 1.4 s            | the same                                 |

With a limit of 100 ms, starts at 1,000 kbit/s in AR Eye came up to 5 s later; with 500 ms, 2 of 10 false starts stayed. 200 and 250 ms gave the same. With only one `live` a second (four of five left out) 8 of 30 starts on the bench came 1 s or more later, and 7 of 10 in AR Eye, by 1.5 to 5.7 s. One page of the 100, with loss, stands exactly on the limit and starts under another way to replay it, with both counts. It is a replay: rows each 100 ms, hand-overs seen only as rows that grew.

**What moves.** New `live` and `notification` sends with a fallback (`rtc-with-ws-fallback`), while a link stands and the server answers. A send that a reload resumed goes as today. `command` stays as today: what failed at 625 kbit/s was `notification`, no run shows that a `command` must move, and a `command`
sent to a silent server has no way back to the links, which is how the first form lost them. `rtc`-only messages stay, and so does a `notification` with an ordering key: its track would go to the server as a whole, with the commands on it (found in the review of the code, after the pilot; the pilot had none).

**At most 15 messages a second move, of them at most 10 `live`**, counted in the page over the last second. They move in the order they are sent, and the first that fit go; what is over goes as today, never later. So `live` cannot push notifications aside: five a second are always left for them, and more when `live` sends less.
Of `live` a receiver keeps the newest anyway, whichever path it took. The server takes about 20 a second from one session, and in the first form's comparison a page with 37 a second lost 6,500 of 31,000 small copies against today's 2,600. AR Eye's director moves about 10, of them 8 `live`.

**What it should reach.** W is the upper bound: at 625 kbit/s it brought 97 to 99 % in time. The third form starts about 1.5 s after the upload narrows and looks at the links again after 60 s, so it should reach 90 % or more for `live`, events and snapshots, and for `rtc`-only presence, which then shares the links with the `rtc`-only snapshots alone.

**What it cannot do, known now.** A page that seldom sends needs at least four looks before a link stands: with one message each 5 s, 15 to 20 s. After 60 s a link that is still full gets the messages again for about a second and a half. An answer of the server that takes over 2 s on a full upload looks like silence and
sends all back to the links; how often the path changes is reported for every run.

**Pilot, not counted, and only one** (seed 11, A and the third form; nothing is tuned after it): AR Eye at 625 kbit/s; without cap with stalls; the silent server. The trial ends there if a kind arrives in time less often than under A by more than 5 points at 625, if `live`, events or snapshots stay under 85 % there, if the switch
sends anything over the server in the stalls run, or if `notification` or `command` copies missed with the silent server are more than twice today's and at least 10 more.

**The pilot's result** (30 December, one run each, not counted). At 625 kbit/s in time, A to T: `live` 71 to 97 %, events 66 to 96, snapshots with a fallback 76 to 97, `rtc`-only snapshots 54 to 98, presence 62 to 98, heartbeats 71 to 96. Silent server, copies missed of 240: `command` 14 to 10, `rtc`-only 6 to 8, `notification` 15 to 19.
Stalls: no start in the measured minute. One start came 1.6 s after its two seconds of grace, while the test program read out the recordings and passed nothing on between the pages: the unsent bytes grew from 5 to 66 kB over seven looks. In A's run they grew the same way at the same moment.

## The third form: what decides

Ways: A today, T the third form, W as in the comparison above; all new runs, compared only within this round. A difference is clear when the paired 95 % range for the seeds run leaves zero out. The orders repeat every five seeds. A run is void when the room did not form or the machine was over 85 % busy: then the seed runs again in all ways, before its outcome is read, and is listed. A crash, or a room that breaks later, is a result. "In time" is within 1 s. On the bench each of the two senders also sends one `notification` a second with receipts, about 500 bytes, so that what moves
is measured there too.

| Place that decides, in this order                          | Ways    | Runs a way |
| ---------------------------------------------------------- | ------- | ---------- |
| AR Eye without cap, 3 s stall each 20 s                    | A, T    | 5          |
| 384 kbit/s, server path silent from 20 to 50 s, 3 pages    | A, T    | 20         |
| AR Eye at 625 kbit/s                                       | A, T, W | 5          |
| 500 kbit/s, 3 pages, 30 small `notification` more a second | A, T    | 20         |
| AR Eye at 750 kbit/s                                       | A, T, W | 5          |
| 240 kbit/s, 3 pages                                        | A, T    | 20         |
| 1,000 kbit/s, 7 pages                                      | A, T    | 8          |

Each is judged when it is complete, and the first miss ends the trial. The other conditions of the second form's table, and 2 pages at 240 kbit/s, follow only if all pass.

- **Everywhere:** marks 1 to 5 of the second form, but for the count of missed copies in mark 3, which is changed below; mark 2 counts with stalls as given below; mark 6 compares with the first form and is judged with the other conditions. So nothing that mark 5 names is clearly worse than under A, for the weak player's messages and the others'.
- **AR Eye at 625 and 750 kbit/s:** for every kind the game sends, from the weak page and from the others: not clearly worse than under A, and the lower end of the 95 % range of T − A above −5 points. From the weak page `live`, events and snapshots with a fallback in time in 85 % or more. Today's figure at 750 leans on the RTC
  circuit breaker, which sends over the server while no link is full.
- **Stalls:** in all five runs the switch itself sends nothing over the server from the first open link to the end of the window and its two seconds of grace. A later start stands in the report with its cause: after that the test program reads out the recordings, and what it relays between the pages waits meanwhile.
- **240 and 1,000 kbit/s:** `live` of the weak player better by 10 points or more in the mean, with the whole 95 % range above zero.
- **Missed copies** (changed after the pilot, see below), T − A in points of the copies sent, both senders together, paired by seed:
  - `command` at 240, 500 and 1,000 kbit/s, where today misses none, and the one `notification` a second there: over all runs together not more than under A beyond one in a thousand. If A itself misses more than one in a thousand of the notifications in a place, the next line holds for them there.
  - `command` and `notification` with the silent server, the small notifications at 500, `rtc`-only at 240 and at 1,000: failed when the whole range is above zero, even if its upper end is under 2 points. Passed when the range touches zero or lies below it and its upper end is under 2 points. Otherwise not shown safe, which is not passed.
  - `rtc`-only with the silent server: failed when clearly more are missed. A harm under about 4 points would not be seen there. The form does not move these messages.
  - `command`, `rtc`-only and `notification` in any place not named here: not clearly more missed.
  - With the silent server the report also says in plain numbers how many commands and notifications more or fewer a player loses in a minute.
- **A close result** gets one second round, and that is final: a lower end under −5 points without a clear loss, an upper end above 2 points without a clear loss, a gain of 10 points or more whose range touches zero, or a range of missed copies wholly above zero with its upper end under 2 points, this last one in one place only: in a second place it fails at once. Every seed of the place runs again in reversed order before the next place starts, its two differences are averaged, and the same marks
  are applied to the averages. The marks that count single messages get none: the stalls and the one in a thousand.

**The mark on missed copies was changed after the pilot, on 30 December, by the orchestrating session, at this trial's request.** The old wording, for all places: "`command` and `rtc`-only copies missed are not more than under A beyond one in a thousand", and for the silent server "`notification` copies missed are not clearly more than under A, and their mean is not more than 1 % of the copies above it".
Why: drawn 20,000 times from A's recorded runs, A misses that mark against itself in 41 to 48 % of the draws in four places, so chance would have sunk an unchanged form about nine times in ten. A reviewer had said so before the pilot. What the pilot had shown when this was changed: T against A with the silent server, `notification` +4 of 240, `rtc`-only +2, `command` −4.
The old mark for `notification` was not one of those: there A would have missed against itself in about 5 % of the draws. The pilot's +4 of 240 are +1.7 points, above its old limit of 1.
The 2 points are chosen from A's recorded runs alone. With the runs above A against itself stays under 2 points in 94 to 98 % of the draws in all five places together; since a clear loss under 2 points fails too, it passes in 82 to 85 % (without the second round). The report says so, and how a place that fell this way looked. With 5 runs it would need 4 to 5 points, so the runs were raised and not the margin. A form that loses 1 point more
passes in 22 to 39 % of the draws, one that loses 2 in about 1 %. The spread is known from five runs a place only. No run of today has the bench's `notification`; its `command`, of the same size and with receipts too, stands for it.

**Also changed after the pilot:** the end of the stalls mark (old: "in all five runs the switch itself sends nothing over the server"), because of the late start above; the 85 % bar, which names the snapshots with a fallback (old: "snapshots"), since the others do not move; the order; the number of runs.

**The head is frozen before the counted round.** The code was changed after the pilot, by its review. So the stalls and the silent server are run once more each on the final head, not counted, under the pilot's stop rules, with the stalls counted to the end of the grace. Nothing else runs on the machine during counted runs.

**What it costs the server, and what is stored.** This writes outside AppInbox. Every message that goes over the server stores its rows in the three stores the registry records as approved, `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record` (`docs/app-inbox-direct-write-registry.md`): that path exists today
and is used more. Whether it may be is the maintainer's decision, whatever the runs show.

For one weak director of AR Eye, a second, more than today. Messages are W − A of the runs above. The rest is calculated from the first form's comparison: 5 rows inserted for a `live` message and 15 (3 players) or 19 (7) for a `command` with receipts, 22 and 26 ms of processor against 108 and 131. A `notification` was never
measured; here each counts as a `command`, which is the upper bound. **For 30 players a straight line through 3 and 7 is drawn; nothing there is measured.**

| Upload       | More messages                     | Rows inserted, 3 / 7 / 30 | Processor ms, 3 / 7 / 30 |
| ------------ | --------------------------------- | ------------------------- | ------------------------ |
| 625 kbit/s   | 1.5 `live`, 0.4 others, 10 kB in  | 13 / 14 / 23              | 72 / 86 / 168            |
| 1,000 kbit/s | 4.5 `live`, 1.35 others, 32 kB in | 43 / 48 / 79              | 246 / 295 / 578          |

What the server sends out is what comes in, times the other players: 32 kB in becomes 64, 192 and 928 kB.

Measured before the question is put, beside the runs planned for the CRDT append: `notification` always over the server, with and without receipts, on a good network, rooms of 3 and 7, two senders, three seeds; rows inserted, updated and deleted a message by table, bytes and processor time.

**How many rooms one server carries.** The figures stand beside the gain, not after it: a gain that a few weak rooms pay for with everybody's delay is not one. In every counted run the processor time of the server and of its database is read apart, today and with the third form, at 3 and 7 players. From it the report says how many rooms with one weak player fill
the server's one thread, with 3 and 7 players as measured and 30 as calculated. How the delay of other rooms grows before that is not measured here, and the report says so.

**Measured on 30 December**, 36 runs of 60 s on a good network, two senders with 5 messages a second each, about 3 kB; for each message, less what a room costs that sends nothing. Recounted by another reader; every cell agrees. Six earlier runs of the CRDT way are void: the page had refused every update, so nothing had been sent.

| Each message                      | Rows inserted, 3 / 7 | Updated     | Deleted   | Processor ms of the server, 3 / 7 | Of the database | Median age, ms |
| --------------------------------- | -------------------- | ----------- | --------- | --------------------------------- | --------------- | -------------- |
| `live` over the server            | 5 / 5                | 3 / 3       | 1.7 / 1.4 | 12 / 13                           | 11 / 16         | 121 / 122      |
| `notification`, no receipt        | 4 / 4                | 2 / 2       | 0.9 / 0.6 | 12 / 12                           | 11 / 13         | 119 / 121      |
| `notification`, receipts from all | 15 / 19              | 13.5 / 13.6 | 1.9 / 1.4 | 36 / 44                           | 52 / 55         | 122 / 129      |
| CRDT append through AppInbox      | 21 / 21              | 13 / 13     | 1.0 / 1.1 | 39 / 37                           | 44 / 32         | 361 / 1,132    |

- Of the 21 rows of an append, 8 are in `resource_inbox`, 11 in `runtime_state_store`, 1 is the result and 1 the update itself. So through AppInbox a message like `live` would insert about four times the rows and take 3.6 times the processor time with 3 players.
- With 7 players the append brought the machine to 93 % busy, and the pages sent 470 of 600. Its age there is that of a full machine, not of the way.
- **What fills the server:** its one thread takes about 80 `live` messages a second. A weak director of AR Eye that moves 10 messages a second takes 12 to 13 % of it, so about 8 rooms with one such player fill it, with 3 players or 7. This is calculated from the table, for messages without receipts; the counted runs measure whole rooms.

## Result of the third form: a deciding place missed, the trial ends (31 December)

**Place 1, the stalls: passed.** Five pairs, all valid. The switch sent nothing over the server in any run, and nothing was clearly worse.

**Place 2, the silent server: missed.** 20 pairs came out close, so all 20 seeds ran again in reversed order. All 80 runs are valid, none left out, the machine at most 37 % busy. Recounted from the recordings by another reader; every count agrees. T − A in points of the copies sent, both senders together, 95 % range:

| Copies missed  | First round, A / T of 4,800 | Second round, A / T of 4,800 | Both rounds, T − A            |
| -------------- | --------------------------- | ---------------------------- | ----------------------------- |
| `notification` | 311 / 361                   | 304 / 381                    | **+1.32** [+0.68 +1.97], more |
| `command`      | 284 / 191                   | 276 / 187                    | −1.90 [−2.23 −1.57], fewer    |
| `rtc`-only     | 117 / 188                   | 204 / 125                    | −0.08 [−1.54 +1.37]           |

- **The mark:** failed when the whole range is above zero, even if its upper end is under 2 points. It is, in each round and in both together. By the marks' own test an unchanged build misses in 15 to 18 % of the draws, over all places together. Here chance is not the likely cause: both rounds agree, and the cause is seen in the recordings.
- **The cause.** The weak player's `notification` sends were all going over the server when it fell silent. Of those sent in the first 4 s of the silence every copy was lost, in all 40 runs: 320 of 320. Under A 144 of those 320 were lost. Those are the 4 s until the page knows that the server does not answer, and a moved message has no way back to the links.
  The review of the code had named this limit before the round; this page had not. Under A the same page already sent about 60 % of them over the server, since its links were full.
- **A second way to lose them,** seen in one of the 40 runs and found in the recount. There the other sender, whose upload is not limited, moved to the server too, for a reason that is not known. Its own path to the server answered, so it stayed there. But the weak player's did not, and 23 `notification` copies in a row to that player were lost, and 146 `live` copies.
  This lasts as long as the receiver's path is silent, and the sender cannot see it. Without those 23 copies the mark is still missed: +1.08 [+0.77 +1.40].
- **In plain numbers,** for the weak player in a minute with 30 s of silence, of 120 copies each: 16.3 `notification` copies lost instead of 13.9, and 7.8 `command` copies instead of 12.5.
- **What was better, both rounds:** `live` within 1 s +25 points [+23 +26] (first round 22 to 47 %), `command` within 1 s +16 [+15 +18], `notification` within 1 s +12 [+11 +14]. `live` during the silence is not worse, +0.9 [−0.5 +2.4]. The server's processor time rises by 38 ms a second [+29 +47], from about 200.

**Not run:** the five other places. So nothing counted shows whether the third form repairs AR Eye at 625 and 750 kbit/s. There is only the pilot's single run at 625, and one run proves nothing. Nor is anything counted on what it does at 240, 500 and 1,000 kbit/s.

**The third form is not proposed.** What follows for a simpler way:

- `command` copies are lost less often because `command` stays on links that the others have left. The harm comes only from moving a message that must arrive without a way back.
- `live` alone may move without that harm: the second form did, and with the silent server it lost fewer `command` copies than today. But alone it makes AR Eye worse at 625 kbit/s, because the game's notifications then fill the links. No form measured here passes both.
- The new count of the wait cured the false starts in all five counted runs with stalls. But in one of 40 runs with a silent server a page with a free upload started, and why is not known.
- In AR Eye the upload is filled by what the game sends. Sending less was measured beside this trial and does not repair it: it does harm at 0.75 Mbit/s and brings nothing at 1.0 (D1445, #1570).
- A way back for a moved message, or two ways at once in the first seconds, would be a new form with its own trial. Neither is built or measured.
