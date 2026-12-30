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

50 runs, five a way, 60 s each, 3 players, the director's page is the weak one. None void. Not yet recounted by someone else. "±" is the 95 % range of the paired difference.

| Share that arrives within 1 s, director's page | A      | N      | W       | N − A      |
| ---------------------------------------------- | ------ | ------ | ------- | ---------- |
| 1,000 kbit/s: `live`                           | 37 %   | 94 %   | 100 %   | +57 ±23    |
| 1,000 kbit/s: events                           | 35 %   | 95 %   | 100 %   | +60 ±25    |
| 1,000 kbit/s: snapshots                        | 32 %   | 92 %   | 100 %   | +60 ±24    |
| 625 kbit/s: `live`                             | 61.5 % | 61 %   | 98 %    | −0.5 ±5    |
| 625 kbit/s: events                             | 60 %   | 17 %   | 99 %    | **−43 ±8** |
| 625 kbit/s: snapshots                          | 52 %   | 10 %   | 97 %    | **−42 ±7** |
| 625 kbit/s: `rtc`-only presence                | 48 %   | 10.5 % | 99 %    | **−38 ±9** |
| No cap, with or without stalls: all kinds      | 100 %  | 100 %  | not run | none       |

W sends all of the game's fallback sends over the server, not only `live`.

- **Mark 5 is missed at 625 kbit/s.** Events and snapshots are `notification` sends with a fallback. Under A the links are so full that 83 % of the events and 42 % of the snapshots are refused there and go over the server. Under N `live` leaves, the links take the
  events and snapshots again (81 % and 91 % of them) and still do not carry them in time: the median age of an event rises from 0.8 to 1.9 s. "Exactly as today" for the other kinds holds for the code, not for the outcome.
- **Mark 2 is missed with stalls.** In 5 of 5 runs 71 % ±5 of the `live` sends go over the server, under A none. Each start is within 0.7 s after a stall ends. The page's clock runs on during the stall, but the page does not learn what left meanwhile, so bytes that left long ago
  look unsent for 3 s. The bench's own stalls (`live` each 200 ms) did not show it. Nothing arrives late; the cost is the server's.
- So N as built is not proposed. The first fault is in what moves, the second in how the wait is measured.
