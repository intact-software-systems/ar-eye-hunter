# A switch to the server while an upload is full: the second and the third form

A finished trial of the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md) (D1448). It follows [the first form's comparison](alm-server-path-hold-comparison.md) (D1378).

**The question:** when a player's upload is full, should Rallar by itself send some of that player's messages over the server for a while?

**The answer: no. Rallar should stay as it is, since none of the three forms tried passes.** Each failed a mark written down before its counted runs. Nothing is on `main`, and nothing here needs a decision.

The words used: a `live` value counts only while it is the newest, such as a position; a `notification` must arrive, such as an event of the game; a `command` must arrive and is confirmed. "Fallback" is `rtc`, page to page, first and the server when that fails; `rtc`-only messages have none. A receipt tells the sender that a message arrived. An ordering key keeps messages in their order.

The code and the marks as they were committed stand at `8e4adf3c5e`, on the branch of [#1514](https://github.com/intact-software-systems/ar-eye-hunter/pull/1514):
[the plan with its marks](https://github.com/intact-software-systems/ar-eye-hunter/blob/8e4adf3c5e/plans/active/alm-server-path-second-form.md).

## In short

- **What a player with a full upload suffers today:** with 3 players at 240 kbit/s 54 % of their `live` values arrive within 1 s, with 7 players at 1,000 kbit/s 19 %. In rooms of 7 the healthy players' values suffer as well.
- **What an app can do now:** name `ws` for a channel. In nearly every place with a full upload that delivered most. It costs the server on every network, and it cuts off a player whose own path to the server is silent.

| Form   | What goes over the server                                                                 | It starts when                                                  | What it failed                                                                                                                   |
| ------ | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| First  | Everything that has a fallback                                                            | 64 KiB wait on one link                                         | Starts on a good network. More `command` copies lost while the server is silent                                                  |
| Second | `live` alone                                                                              | Bytes handed to one link are still unsent 1 s later             | AR Eye Hunter at 625 kbit/s: the game's other messages arrive far less often in time. Starts falsely there in a page that stalls |
| Third  | `live` and `notification` without an ordering key, at most 15 a second, 10 of them `live` | The same, but a gap between two looks counts for 250 ms at most | More `notification` copies lost when the server falls silent                                                                     |

- **What was gained is real.** In most places with a full upload the weak player's `live` values arrive in time far more often. In the third form's 40 counted pairs with a silent server, `live` within 1 s rose from 22 to 47 %, and 1.9 of 100 fewer `command` copies were lost.
- **What sank the third form** is one gap of 4 s. A page needs that long to know that the server does not answer, and what it hands to the server meanwhile has no way back to the peer links: every `notification` copy the weak player sent in those 4 s was lost, 320 of 320, today 144 of 320.
- **Not known: whether the third form repairs AR Eye Hunter.** The trial's rule was to stop at the first miss, so five of its seven places were not run.
- **No simpler part was shown to pass.** See [what is left](#what-is-left).

## The ways

| Name | What it does                                                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | Today, `main` 664c41f6f8                                                                                                                                                          |
| H    | The first form                                                                                                                                                                    |
| N    | The second form. It lasts 60 s or until the link that started it is gone, and only while the server answers: after 2 s without a frame the page asks, and gives up after 2 s more |
| T    | The third form. Lasts and ends like N                                                                                                                                             |
| W    | Always over the server                                                                                                                                                            |

`command`, `rtc`-only and ordered `notification` messages stay on today's way in N and T.

The bench is browser pages on one machine with a simulated network: two pages send 5 `live` values a second of about 3 kB, one `command` and one `rtc`-only message a second, in the third form's trial also one `notification` with receipts. "The weak player" is the one whose upload is limited. AR Eye Hunter is the real game with 3 pages and its
director as the weak player. "In time" is within 1 s. "±" and the brackets are 95 % ranges of the paired difference; a difference is **clear** when the range leaves zero out. Each counted run of the second and third form is a line in [the bench's values](alm-server-path-later-forms-bench.csv) and, for each kind of message, in [the game's values](alm-server-path-later-forms-game.csv).

In the files, "second round" in the condition marks the repeat of a close place. `others_live_in_1s` is the sender whose upload is free, `false_failed` counts messages reported as failed that everyone had, `server_ms_per_s` is the processor time of the server and its database. The cost runs, the breaker runs and the pilots are not in them. The smallest gain worth having was set at 10 points.

## The second form on the bench

245 runs, 5 a way and condition, and 30 more where a result was close (both rounds averaged). Share of the weak player's `live` in time:

| Condition                                  | Players | A     | H     | N               | W     |
| ------------------------------------------ | ------- | ----- | ----- | --------------- | ----- |
| 240 kbit/s                                 | 3       | 54 %  | 93 %  | 96 %, clear     | 100 % |
| 240 kbit/s                                 | 7       | 8 %   |       | 13 %, not clear | 14 %  |
| 500 kbit/s                                 | 3       | 92 %  | 100 % | 100 %, clear    | 100 % |
| 500 kbit/s                                 | 7       | 53 %  | 64 %  | 64 %, not clear | 100 % |
| 625 kbit/s                                 | 7       | 41 %  |       | 87 %, clear     | 100 % |
| 1,000 kbit/s                               | 7       | 19 %  | 95 %  | 97 %, clear     | 100 % |
| One receiver with 256 kbit/s down          | 3       | 51 %  | 96 %  | 98 %, clear     | 100 % |
| 384 kbit/s, server silent 20 to 50 s       | 3       | 26 %  | 44 %  | 54 %, clear     | 47 %  |
| 625 and 1,000 kbit/s                       | 3       | 100 % |       | 100 %           |       |
| Good network                               | 3       | 100 % | 100 % | 100 %           |       |
| Good network                               | 7       | 100 % |       | 100 %           |       |
| A 60 kB message each 10 s                  | 3       | 100 % | 100 % | 100 %           |       |
| 5 % loss; or the page stalls 3 s each 20 s | 3       | 100 % |       | 100 %           |       |
| A player vanishes                          | 3       | 100 % | 100 % | 100 %           |       |

**The healthy players in rooms of 7 gain most.** Share of `live` in time from a player whose upload is not limited:

| Upload of the weak player | A    | H    | N    | W     | N − A              |
| ------------------------- | ---- | ---- | ---- | ----- | ------------------ |
| 240 kbit/s                | 26 % |      | 98 % | 100 % | +72 ±18, clear     |
| 500 kbit/s                | 36 % | 78 % | 80 % | 100 % | +44 ±32, clear     |
| 625 kbit/s                | 48 % |      | 68 % | 100 % | +20 ±31, not clear |
| 1,000 kbit/s              | 35 % | 66 % | 84 % | 100 % | +49 ±24, clear     |

Probably the weak player's own `live` leaves the links on which that page passes on the others' messages. The cause was not measured.

- Without a full upload N did not start on the bench, also not in the page that stalls: 0 % of `live` over the server, and 3 % with the 60 kB messages, as today. When a player vanishes it was 10 % under N and 96 % under H.
- **The first form** shows a clear gain with 7 players at 1,000 kbit/s, 19 to 95 %. Its own trial had found none with 7 players, where it was measured at 384 kbit/s.
- With the silent server N lost fewer `command` copies than today: 36 of 1,200 against 68. H lost 165, W 294.
- **The good network with 7 players is not shown safe.** The mean age of `live` was 8.5 ms ±13.7 higher than today: the mean is within the mark of 20 ms, the end of its range is not. It was not counted as a miss. Nothing went over the server there.
- **The price against the first form:** at 500 kbit/s with 7 players `command` arrives within 1 s in 38 % under N, 74 % under H and 34 % today. A `command` that stays on a full link stays slow.
- A player who vanishes looks like a full upload until the page drops the link: `live` then goes over the server for 1.2 to 7.4 s. Calculated, not measured: each remaining player that was directly linked causes about 150 rows inserted, 90 updated and 60 to 90 deleted for each vanished player. In a room of 7 those are up to five senders. A room of 50 is not
  measured; a page has only a few direct links there too, so the number of such senders should not grow with the room, but each message goes to 49 players.

## The second form in AR Eye Hunter

50 runs, counted twice with separate scripts. Share in time from the director's page:

| Message                                    | 625: A | N          | W    | 1,000: A | N    | W     |
| ------------------------------------------ | ------ | ---------- | ---- | -------- | ---- | ----- |
| `live`                                     | 62 %   | 61 %       | 98 % | 37 %     | 94 % | 100 % |
| Events (`notification`)                    | 60 %   | **17 %**   | 99 % | 35 %     | 95 % | 100 % |
| Snapshots with a fallback (`notification`) | 59 %   | **14 %**   | 97 % | 38 %     | 93 % | 100 % |
| Snapshots, `rtc`-only                      | 44 %   | **5 %**    | 98 % | 27 %     | 91 % | 100 % |
| Presence, `rtc`-only                       | 48 %   | **10.5 %** | 99 % | 37 %     | 95 % | 100 % |
| Heartbeats, always over the server         | 68 %   | **53 %**   | 97 % | 58 %     | 94 % | 99 %  |

- **"Exactly as today" for the other kinds is true for the code and false for the outcome.** Today 83 % of the events go over the server, because the full links refuse them, or because the breaker that those refusals open sends everything there. When `live` leaves, the links take the events again and still do not carry them in time.
- **False starts.** In a page that stalls for 3 s each 20 s, 71 % ±5 of `live` went over the server although nothing was full. Right after a stall the page reads bytes as unsent that have long left.
- At 1,000 kbit/s the same form is a clear gain for every kind.

### How much of today's result is the circuit breaker

Six runs of today's code with the state of the `rtc` circuit breaker recorded, two for each upload. This answers an open point of [D1445](../../docs/decisions/alm/d1445.md): there the breaker was presumed, not seen. Of the director's `live` messages:

| Upload       | Over the server, breaker open | In time, of those | Over the server, breaker closed | In time     | Over `rtc`  | In time    |
| ------------ | ----------------------------- | ----------------- | ------------------------------- | ----------- | ----------- | ---------- |
| 625 kbit/s   | 66 and 71 %                   | 87 and 86 %       | 20 and 14 %                     | 48 and 53 % | 14 and 14 % | about 15 % |
| 750 kbit/s   | 57 and 34 %                   | 87 and 91 %       | 19 and 31 %                     | 34 and 59 % | 24 and 34 % | about 15 % |
| 1,000 kbit/s | 0 and 34 %                    | – and 97 %        | 27 and 24 %                     | 70 and 70 % | 73 and 42 % | 5 and 15 % |

So at 625 and 750 kbit/s more than half of what arrives in time does so because the breaker is open and sends everything over the server for about 10 s at a time. It opens less often at 1,000, which is why today is worse there than at 625. Two runs a cell show the direction, not the size: at 750 the two runs give 82 and 58 %.

## The third form

Seven places were to decide, in a fixed order, and the first miss was to end the trial.

**The stalls: passed.** 5 pairs in AR Eye Hunter without a cap. The switch sent nothing over the server in any run, and every kind arrived in time as today.

**The silent server: missed.** 384 kbit/s, the weak player's path to the server silent from 20 to 50 s of the measured minute, 3 players, 20 pairs. The first round was close, so all seeds ran once more in reversed order, as the rules say. 80 runs, none void, the machine at most 37 % busy. All counted twice from the recordings, with separate scripts. Copies missed, both senders:

| Kind           | First round, A / T of 4,800 | Second round, A / T of 4,800 | T − A, both rounds, of 100 copies |
| -------------- | --------------------------- | ---------------------------- | --------------------------------- |
| `notification` | 311 / 361                   | 304 / 381                    | **+1.32** [+0.68 +1.97]           |
| `command`      | 284 / 191                   | 276 / 187                    | −1.90 [−2.23 −1.57]               |
| `rtc`-only     | 117 / 188                   | 204 / 125                    | −0.08 [−1.54 +1.37]               |

- **The mark:** failed when the whole range is above zero, even if its upper end is under 2 of 100. **It was changed after the third form's code and its one uncounted pilot,** and before the counted runs. The old one, for `notification` here: not clearly more than today, and in the mean not more than 1 of 100 above it. The result misses that one too.
  It was changed because today's build would have missed the old marks for the other kinds against itself in 41 to 48 % of the draws. The end of the stall window, the bar of 85 % in AR Eye Hunter, the order of the places and the number of runs were changed at the same time.
- **Could it be chance?** Drawn from today's own runs, an unchanged build misses these marks in 15 to 18 % of the draws, over all places together. Here both rounds agree and the cause is seen, so chance is not the likely reason.
- **The cause, measured.** In the 5 s before the silence all of the weak player's `notification` copies went over the server under T, 60 % under A. Of the copies sent in the first 4 s of the silence T lost 320 of 320 and A 144 of 320.
- **A second way to lose them,** seen in one of the 40 runs and found in the recount. There the other sender, whose upload is not limited, moved to the server too, for a reason that is not known. Its own path to the server answered, so it stayed there. But the weak player's did not, and 23 `notification` copies in a row to that player were lost, and 146 `live` copies.
  This lasts as long as the receiver's path is silent, and the sender cannot see it. Without those 23 copies the mark is still missed: +1.08 [+0.77 +1.40].
- **For the player,** in a minute with 30 s of silence, of 120 copies each: 16.3 `notification` copies lost instead of 13.9, and 7.8 `command` copies instead of 12.5.
- **Better in both rounds:** `live` in time +25 points [+23 +26], `command` in time +16 [+15 +18], `notification` in time +12 [+11 +14]. `live` during the silence is not worse, +0.9 [−0.5 +2.4]. The other players' values and duplicates are unchanged.
- For `rtc`-only messages a harm under about 4 of 100 would hardly be seen in one round.

**Not run:** AR Eye Hunter at 625 and 750 kbit/s, 30 small notifications a second at 500 kbit/s, 240 kbit/s with 3 pages, 1,000 kbit/s with 7. In the one uncounted pilot run at 625 kbit/s every kind reached 96 to 98 % in time, against 54 to 76 % in today's run beside it. One run is a direction, not a result.

## What it costs the server

**It writes outside AppInbox.** No form adds writing code, but each makes existing writes happen more often, in `alm-inbound-admission`, `alm-outbound-admission` and `alm-receipt-record`, which [the registry](../../docs/app-inbox-direct-write-registry.md) holds as approved. The maintainer was not asked whether they may, since no form is proposed.

Measured on a good network, two senders with 5 messages a second each of about 3 kB, 36 runs of 60 s, recounted; for each message, less what a silent room costs:

| Each message                      | Rows inserted, 3 / 7 players | Updated     | Processor ms of the server | Of the database | Median age, ms |
| --------------------------------- | ---------------------------- | ----------- | -------------------------- | --------------- | -------------- |
| `live` over the server            | 5 / 5                        | 3 / 3       | 12 / 13                    | 11 / 16         | 121 / 122      |
| `notification`, no receipt        | 4 / 4                        | 2 / 2       | 12 / 12                    | 11 / 13         | 119 / 121      |
| `notification`, receipts from all | 15 / 19                      | 13.5 / 13.6 | 36 / 44                    | 52 / 55         | 122 / 129      |
| CRDT append through AppInbox      | 21 / 21                      | 13 / 13     | 39 / 37                    | 44 / 32         | 361 / 1,132    |

The append stands for what the same message would cost through AppInbox: about four times the rows of a `live` message, and with 3 players 3.6 times the processor time. With 7 players it had filled the test machine, so its 1,132 ms are not the way's own.

**The gain and its price side by side:**

| Place                                   | Gain, `live` in time                         | Processor time of server and database, today → form |
| --------------------------------------- | -------------------------------------------- | --------------------------------------------------- |
| N, 240 kbit/s, 3 players                | 54 → 96 %                                    | 296 → 328 ms a second, not clear                    |
| N, 500 kbit/s, 3 players                | 92 → 100 %, below the 10 points worth having | 88 → 207                                            |
| N, 1,000 kbit/s, 7 players              | 19 → 97 %                                    | 320 → 416                                           |
| T, 384 kbit/s, silent server, 3 players | 22 → 47 %                                    | 190 → 228                                           |
| N, good network, 3 or 7 players         | none                                         | unchanged                                           |

- The server's one thread takes about 80 `live` messages a second, calculated from the first table. A weak AR Eye director that moves 10 a second takes about an eighth of it, so **about 8 rooms with one such player fill one server.** A gain that a few weak rooms pay for with everybody's delay is not one: how the delay of other rooms grows before the server is full was not measured.
- For 30 players or more every figure would be a straight line drawn through 3 and 7, not a measurement.

## What is left

- **`command` gains when others leave the links,** clearly so with 3 players; with 7 no clear gain was seen. In the runs with a silent server the harm came only from moving a message that must arrive without a way back.
- **`live` alone may move without that harm,** as the second form did. But alone it makes AR Eye Hunter worse at 625 kbit/s. So the two failures pull in opposite directions, and no form measured escapes both.
- **Counting a gap between two looks for 250 ms at most** cured the false starts in 5 of 5 runs with stalls. But the sign under it is unreliable, see [below](#what-the-sign-really-reads). In one of 40 runs with a silent server a page with a free upload started, and why is not known.
- **Sending less does not repair AR Eye Hunter either.** It was measured beside this trial and is not built ([D1445](../../docs/decisions/alm/d1445.md)): 38 % against today's 81 % at 0.75 Mbit/s, no gain at 1.0, a gain at 1.25, on a device that keeps up. A slowed device gained at 1.0 and lost at 0.75.
- **An app can choose `ws` today** for a channel. In every place with a full upload and a server that answers, that delivered most, but for 240 kbit/s with 7 players, where nothing helps the weak player. It costs the server on every network, and it cuts off a player whose own path to the server is silent.
- A way back for a message that reached no one, or not everyone, over the server, or both ways at once, would be a new form with a trial of its own. Neither is built or measured, and no further form is planned. A fallback for each recipient alone, for one full link among others, has [its own plan](../../plans/active/alm-per-recipient-fallback.md).

## What the sign really reads

Added on 31 December 2026, after the verdict. Both forms call a link standing when bytes handed to it one second ago are still unsent, and they read that from the channel's `bufferedAmount`. **That number does not follow the bytes closely.** Another session measured on two bare pages without Rallar code that in Chromium it falls only after more than 100 KiB have left, or when nothing waits any more.
Our channels hold about 64 KiB at most, so on a slow link the page can read "nothing has left" while the messages arrive at the other side.

Checked in this trial's recordings, 3 players, no new runs. A channel is ordered, so when a message sent after the mark has already arrived, the marked bytes have arrived too, and the reading was false. The recordings do not say which of the page's two links leads to which player, so there are two figures: false for certain (such a message had arrived at both players), and false at most (at one of them).

| Upload of the weak player            | Way | Readings that a link stands | False for certain | False at most | First such reading of a run, false for certain |
| ------------------------------------ | --- | --------------------------- | ----------------- | ------------- | ---------------------------------------------- |
| 240 kbit/s                           | A   | 2,431                       | 15 %              | 52 %          | 0 of 5                                         |
| 240 kbit/s                           | N   | 268                         | 61 %              | 87 %          | 0 of 5                                         |
| 500 kbit/s                           | A   | 819                         | 98 %              | 100 %         | 5 of 5                                         |
| 500 kbit/s                           | N   | 11                          | 100 %             | 100 %         | 5 of 5                                         |
| 384 kbit/s, server silent 20 to 50 s | A   | 16,661                      | 54 %              | 91 %          | 31 of 45                                       |
| 384 kbit/s, server silent 20 to 50 s | N   | 947                         | 77 %              | 97 %          | 4 of 5                                         |
| 384 kbit/s, server silent 20 to 50 s | T   | 7,933                       | 59 %              | 92 %          | 20 of 40                                       |

- **So the sign does not say that a link stands.** It says that bytes have waited in the page and that the browser has not reported progress for a second. With a narrow upload that mostly comes together with late messages, which is why the switch still helped. At 500 kbit/s it started although both links were moving.
- **The figures of the runs stand,** since they count what arrived and when. The verdict stays: not proposed.
- The figures under A come from replaying the rule on the unsent bytes recorded each 100 ms. They are not recounted. Rooms of 7 and AR Eye Hunter were not checked. This may also explain the false starts after a stall and the one start on a free upload; neither was tested.
- **A further attempt needs another sign,** for example bytes that the other side has confirmed, and rules of its own.

## What this does not show

- Rooms of 3 and 7 on one machine with a simulated network, in Chromium. For 2 players, for 8 to 200, and for real phones nothing is measured. A room of 2 gains no upload, since there is only one copy to send.
- Many senders to one weak receiver through the server, and a full connection between the server and a page. The page does not check how much waits on its own connection to the server.
- A relay with a full link holds messages of others, and their senders cannot see it. The forms help there only indirectly, when the relay's own messages leave its links.
- A page that seldom sends starts late: with one message each 5 s after 15 to 20 s.
- The same place in AR Eye Hunter can differ by up to 15 points from one round to another ([D1445](../../docs/decisions/alm/d1445.md)), so compare only within a round.
- Whether players meet such uploads often is not known.
