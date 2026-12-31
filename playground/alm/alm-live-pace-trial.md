# A `live` pace that slows while the path is full: the trial

The trial of D1484, for the outcome "`live` slows before it fails" of the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md). Its [rules](alm-live-pace-rules.md) were committed before any product code. **Nothing of it is built or merged.**

**Forms of the adaptive pace tried: three. Runs seen: 68 uncounted pilot runs, and 10 more that were discarded. Counted runs: none.** The trial ended before them, by conditions written before the last form. So every figure here is of one or two runs, not a judged comparison.

**The question:** when a player's upload is full, should Rallar by itself send that player's `live` values, of which only the newest counts, less often? The app would state the slowest pace it accepts. `rtc` goes from page to page, `ws` over the server, and "fallback" is `rtc` first and the server when that fails. "#1514's form" is another trial: it sends `live` over the server for 60 s once a peer link has stood still for 1 s.

## The answer

**The harm that a slower pace did in the real AR Eye Hunter was not reproduced on this bench.** So no figure here says that a slower pace is good in general (see "Where the game shows harm").

**None of the three forms tried is shown to be worth building. By the measure set beforehand a fixed slower pace did better at every full upload where the last form was run beside one.** On a good network the last form keeps values 0.04 to 0.05 s fresher than a fixed 200 ms. That is a verdict on these forms, not on slowing in general: the last one has a weakness of its own, found only after its runs (see below).

- **The weakness of today is real on all three carriers.** While a sender's upload is full, the newest value that a receiver holds is mostly 2 to 5 s old, 1.3 to 1.7 s with fallback at 500 kbit/s.
- **A fixed 200 ms repairs an upload of 500 kbit/s over `rtc`:** the newest value is younger than 500 ms for 99 to 100 % of the time, against 3 % today. It needs no code. On a good network it costs about 0.05 s of age.
- **The last adaptive form reaches 9 to 37 % there.** It had to reach half of what the fixed pace does, a condition written before its code. So `rtc` ended.
- **Over `ws` no place was found where it beats the fixed paces by the measure set beforehand,** so nothing was counted. By another measure, how long the picture stands still, it is the best way at 100 kbit/s.
- **"Slower is fresher" does not hold everywhere.** A pace that does not fit the upload gains little, and in the real game half the frames did harm at 0.75 Mbit/s. See "Where the game shows harm".
- **Best with fallback at 400 kbit/s, one run:** a fixed 200 ms together with #1514's form, 84 and 86 %, where today and the fixed pace alone give 2 to 7 %.

## The figures

Three players; two send a `live` value of 2.5 kB each 100 ms, and a `command` and a `notification` a second. 25 ms each way unless marked. 30 s of bad time. The share of the time in which the newest value of the weak sender is younger than 500 ms, for its two receivers; "today" is 100 ms.

| Upload            | Today | Fixed 200 ms      | Fixed 400 ms | Fixed 600 ms | Fixed 800 ms | First form | Second form | Last form     |
| ----------------- | ----- | ----------------- | ------------ | ------------ | ------------ | ---------- | ----------- | ------------- |
| `rtc`, 500 kbit/s | 3, 3  | 100, 100; 99, 100 | 94, 75       | not run      | not run      | 3, 13      | 4, 6        | 37, 21; 27, 9 |
| `rtc`, 240 kbit/s | 2, 2  | not run           | not run      | 50, 25       | 35, 17       | 2, 2       | 1, 2        | 2, 2          |
| `ws`, 160 kbit/s  | 6, 6  | 100, 100          | 97, 97 *     | not run      | not run      | 44, 45     | 95, 95      | 95, 95        |
| `ws`, 100 kbit/s  | 3, 3  | 21, 21            | 89, 89       | not run      | not run      | not run    | not run     | 6, 6          |

\* Without added delay, so only roughly comparable. A semicolon separates two runs. Every run that is used is in [the table of the pilots](alm-live-pace-pilots.csv).

**The mean age on a good network** and the values that leave a second, one run each:

| Carrier | Today       | Fixed 200 ms | Fixed 400 ms | Fixed 800 ms | Last form   |
| ------- | ----------- | ------------ | ------------ | ------------ | ----------- |
| `rtc`   | 0.14 s, 9.9 | 0.19 s, 5.0  | 0.30 s, 2.5  | 0.50 s, 1.2  | 0.15 s, 9.9 |
| `ws`    | 0.22 s, 9.8 | 0.26 s, 4.9  | not run      | not run      | 0.23 s, 9.8 |

- `command`s arrived in time in 100 % under the adaptive pace in all of its runs. Today it was 90 % at 100 kbit/s and 92 % at 120 kbit/s over `ws`.
- **Two other measures speak better of the adaptive pace.** They were looked at after the runs; the 500 ms were fixed before any adaptive form had run and are not changed. "Stands still" is the share of the time beyond 205 ms without a new value, which AR Eye Hunter's report uses, since the game carries a movement on for that long.

  | Upload, and way         | Younger than 1 s | Mean age     | Stands still |
  | ----------------------- | ---------------- | ------------ | ------------ |
  | `rtc` 500, today        | 9, 15 %          | 2.9, 2.4 s   | 88, 84 %     |
  | `rtc` 500, fixed 200 ms | 100, 100 %       | 0.3, 0.2 s   | 7 to 9 %     |
  | `rtc` 500, last form    | 94 to 100 %      | 0.5 to 0.7 s | 11 to 20 %   |
  | `ws` 100, today         | 6, 6 %           | 4.5 s        | 94 %         |
  | `ws` 100, fixed 200 ms  | 43, 43 %         | 2.5 s        | 56 %         |
  | `ws` 100, fixed 400 ms  | 100, 100 %       | 0.35 s       | 48 %         |
  | `ws` 100, last form     | 96, 96 %         | 0.7 s        | **18 %**     |
  | `ws` 160, fixed 200 ms  | 100, 100 %       | 0.26 s       | 4 %          |
  | `ws` 160, last form     | 100, 100 %       | 0.38 s       | 0 %          |

  A fixed 400 ms stands still for 48 % of the time on a good network too, a fixed 800 ms for 74 %, a fixed 200 ms for 0 to 5 %. So a fixed pace slower than about 200 ms has a price that the 500 ms do not show.
- **One slow receiver** (256 kbit/s down, second form, one run): the mean age of what it holds is 0.97 s, against 4.3 s today without added delay. The others keep 100 %.

## The three forms

All three let the channel's turn pass while the path is full, up to the slowest pace the app accepts, here 800 ms. They differ in how the page tells that the path is full.

1. **Every open peer link holds unsent bytes; over `ws`, the server answers a clock question later than 250 ms.** Wrong over `rtc`: two peer connections share a full upload unevenly. One stood at 64 KiB while the other was nearly empty.
2. **Each link has a pace of its own, by its unsent bytes; over `ws`, an answer 100 ms later than the quickest one.** The links are even, and one slow receiver does not touch the others (they stay at 100 %). But the page holds only 4 KB unsent while a ping takes about 570 ms instead of 55: the queue stands in the network.
3. **Over `rtc` a ping on each link, too, by the rule of `ws`.** Signals that exist were looked at first and are too slow: the platform's own ping goes each 5 s from one side of a pair, and the browser's `getStats()` renews its round trip each 2.6 to 2.9 s, while the queue is full after about 0.75 s (calculated).

**Why the third fails.** Measured from the moment a value is handed over to its arrival, it is 380 to 450 ms on its way at the median, against 55 to 150 ms under the fixed pace, although both deliver about 5 values a second. So a queue stands. Two causes, not separated by a run:

- **The detector forgets a late answer as soon as it comes** (found by the independent check, from the code and the send times). The next question then counts as free for about 150 ms, so two values follow into a queue that is still full. After every longer gap came one of 100 ms, no gap was above about 400 ms, and the slowest pace of 800 ms was never used at 500 kbit/s. The check's rough simulation gives 39 and 9 %
  for the code as it is, and 64 and 47 % if a late answer is remembered. That would be at the condition's edge, not above it, and still below the fixed pace. It would do worse at 160 kbit/s over `ws`. It was not built or run.
- **It uses all of the upload,** 62.5 kB a second, where the fixed pace uses 59.

**The pace flaps, and steps were not tried.** The plan's own wording is that `live` "recovers in steps"; all three forms came back at once. The rules said that steps are tried if this flaps. It does, but the trial was limited to a last form before that was known.

**At 240 kbit/s the slowest pace alone fits, and the adaptive form still fails:** about 25 of 30 kB a second at 800 ms. The channels fill to 64 KiB in the first six seconds, before the pace is slow enough. One stays there to the end, the other swings between 10 and 68 KiB. Frames sent again and more receipts take most of the 5 kB a second that would be left to drain them. A pace that was slow from the start never fills them.

**Harm seen under the last form:** the healthy player's values to the weak one. Their ping's answer waits in the weak player's full upload, so the healthy sender slows on that link for nothing. Their mean age rises from 0.14 to 0.23 s at 500 kbit/s, and at 240 kbit/s they are younger than 500 ms for 54 % of the time, not 97. The questions cost about 6 % more upload on a good network. In a room of 8 a relay with six links would send about 18 kB a second for them (calculated).

## Smaller and fewer copies

From the runs over `rtc`: a value of 2.5 kB costs about 4.5 kB on the link for each receiver, and everything else about 14 kB a second. So, calculated:

| What the app sends                       | The fastest pace that fits 500 kbit/s | 240 kbit/s |
| ---------------------------------------- | ------------------------------------- | ---------- |
| 2.5 kB to two receivers                  | 186 ms                                | 560 ms     |
| 1.25 kB to two receivers                 | 135 ms                                | 405 ms     |
| 2.5 kB to one receiver over `rtc`        | 93 ms                                 | 280 ms     |
| 2.5 kB over the server, once, compressed | 36 ms                                 | 78 ms      |

- So 240 kbit/s is not impossible, but a pace near 560 ms cannot keep a value younger than 500 ms all the time. The best run there, a fixed 600 ms, gives 50 and 25 %. No way can do much better by pace alone.
- **Sending one copy wins more than any pace.** Over `ws` a value costs about 2.1 kB, once. Today's code at 500 kbit/s over `ws` was at 100 % (one run without added delay). That is what #1514 moves towards.
- Over `ws` 100 kbit/s carries a value each 215 ms, so a fixed 200 ms is just too fast there. This is the weakness of a fixed pace: it must be known.

## Where the game shows harm

[#1570](https://github.com/intact-software-systems/ar-eye-hunter/pull/1570) (D1445) measured the real AR Eye Hunter, with fallback. Half the frames helped at 1.25 Mbit/s, but at 0.75 Mbit/s 42 % of the frames came in time instead of 81 % today. This bench had run the fixed paces over `rtc` alone. So a row with fallback was added, nine more uncounted runs:

| Upload, with fallback | Today: younger than 500 ms, of its values over the server | Fixed 200 ms           | Fixed 200 ms with #1514's form |
| --------------------- | --------------------------------------------------------- | ---------------------- | ------------------------------ |
| 500 kbit/s            | 3, 3 %; 12 %                                              | 100, 100 %; 0 %        | not run                        |
| 400 kbit/s, two runs  | 2, 2; 2, 2 %; 50 %                                        | 4, 6; 7, 6 %; 0 to 1 % | 84, 86 %; 85 %                 |
| 325 kbit/s            | 2, 2 %; 53 %                                              | 4, 3 %; 22 %           | not run                        |

- **The harm is not reproduced.** Here today's values are late as well, although half of them go over the server at 400 kbit/s.
- **The likely reason is the RTC circuit breaker, by #1570's session.** At 0.75 Mbit/s and 100 ms its recordings hold unbroken stretches over the server of 10 to 12 s, 19 in five runs, while no link was full. The breaker opens for 10 s after more than ten refusals with no success between them. Under half the frames there was one such stretch in five runs. That these stretches are the breaker is presumed, since its state was not recorded.
- **On this bench there is no such stretch.** The longest over the server lasts 3.4 s, and in each one above 1.5 s every link was full in every reading. So today's way is not saved here by that accident, and slowing cannot take it away. The breaker's state was not recorded here either.
- Also, the server path is dearer here: about 2.1 kB a value, since the letters hardly shrink. The game's frames shrink to about a twelfth there (#1570).
- **So this bench misses a case, and its figures for a fixed pace must not be carried over to an app with fallback below the upload that fits it.** There a slower pace can take away what sends the values over the server today.

## What an app can do today

- Over `rtc` alone or `ws` alone: choose a `cadenceMs` that the narrowest upload it cares about carries with a little to spare. 200 ms instead of 100 costs about 0.05 s of age.
- With fallback: measure first. A slower pace that still does not fit can be worse than none.
- AR Eye Hunter's director sends its frame of positions on an ALM `live` channel, with fallback, and its own report (D1445, #1570, not merged) recommends to build neither of the two changes tried there.

## What this does not show

- **No counted run.** One or two runs a case say nothing of the spread. The failures are far from their marks; the small differences are not judged.
- **With fallback the adaptive pace was not judged.** The rules say that fallback is judged alone when `rtc` fails. This was departed from: its first carrier is `rtc`, by the same signal that failed. One run of the first form with #1514's gave 18 and 19 % at 240 kbit/s.
- A room of 8 with a relay, loss, a slow page, a short full moment and a longer way were planned as counted conditions and were not run with the adaptive pace.
- One machine, simulated paths, letters that hardly compress.
- Ten first runs were made two at a time. The machine was up to 91 % busy on average. They are left out, and no figure here is from them. The first runs without added delay are marked.

## What building it cost

About 390 lines of product code in 12 files, two constants (100 ms, 60 s), and for each link the time of its last copy, one open question and its quickest answer. Known faults that were not repaired, since nothing is proposed: a way that becomes longer for good is taken for a full one until the page reconnects; the app is not told of the slower pace; a free link in another room hides a full one.

## Open, for a later trial with rules of its own

- A pace that measures what the path carries and stays below it. This is the most promising of what was not tried, since the fixed pace wins by exactly that distance.
- A form that remembers a late answer until the queue is gone.
- Recovery in steps, as the plan words it.
- "The picture stands still" as a measure fixed beforehand, beside the age.
- With fallback, the state of the circuit breaker and the carrier of each value recorded in every run. Otherwise a faster pace can look good only because it trips the breaker.

## What is kept

The product code of all three forms, their tests and the harness stand at [69a1626da](https://github.com/intact-software-systems/ar-eye-hunter/tree/69a1626daa1eb51f46887064cc52a82288ec0abf) and were then taken off the branch of [#1568](https://github.com/intact-software-systems/ar-eye-hunter/pull/1568). The commits 9e4eae819, 2d58c7062 and e5b1213ff hold the first, second and last form. The raw files of the runs stay in the session's container and go with it.
