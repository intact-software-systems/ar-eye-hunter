# A `live` pace that slows while the path is full: the trial

The trial of D1484, for the outcome "`live` slows before it fails" of the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md). Its [rules](alm-live-pace-rules.md) were committed before any product code. **Nothing of it is merged.**

**Forms of the adaptive pace tried: three. Runs seen: 59 uncounted pilot runs, and 10 more that were discarded. Counted runs: none.** The trial ended before them, by conditions written before the last form. So every figure here is of one or two runs, not a judged comparison.

## The answer

**An adaptive pace is not shown to be worth building. A fixed slower pace does better wherever it fits the upload.**

- **The weakness is real on all three carriers.** While a sender's upload is full, the newest value that a receiver holds is 2 to 5 s old.
- **A fixed 200 ms repairs an upload of 500 kbit/s over `rtc` completely:** the newest value is younger than 500 ms for 99 to 100 % of the time, against 3 % today. It needs no code. Its price on a good network is about 0.05 s of age.
- **The last adaptive form reaches 9 to 37 % there.** It had to reach half of what the fixed pace does. It failed, so `rtc` ended.
- **Over `ws` no place was found where it beats the fixed paces** by the measure set beforehand, so nothing was counted there either.
- **Why:** a pace that slows only once the path is full keeps a queue standing. A pace a little below what the path carries never builds one.

## The figures

Three players; two send a `live` value of 2.5 kB each 100 ms, and a `command` and a `notification` a second. 25 ms each way unless marked. 30 s of bad time. The share of the time in which the newest value of the weak sender is younger than 500 ms, for its two receivers; "today" is 100 ms.

| Upload            | Today | Fixed 200 ms      | Fixed 400 ms | Fixed 600 ms | Fixed 800 ms | First form | Second form | Last form     |
| ----------------- | ----- | ----------------- | ------------ | ------------ | ------------ | ---------- | ----------- | ------------- |
| `rtc`, 500 kbit/s | 3, 3  | 100, 100; 99, 100 | 94, 75       | not run      | not run      | 3, 13      | 4, 6        | 37, 21; 27, 9 |
| `rtc`, 240 kbit/s | 2, 2  | not run           | 2, 4 *       | 50, 25       | 35, 17       | 2, 2       | 1, 2        | 2, 2          |
| `ws`, 160 kbit/s  | 6, 6  | 100, 100          | 97, 97 *     | not run      | not run      | 44, 45     | 95, 95      | 95, 95        |
| `ws`, 100 kbit/s  | 3, 3  | 21, 21            | 89, 89       | not run      | not run      | not run    | not run     | 6, 6          |

\* Without added delay, so only roughly comparable. A semicolon separates two runs. Every run is in [the table of the pilots](alm-live-pace-pilots.csv).

**The mean age on a good network** and the values that leave a second, one run each:

| Carrier | Today       | Fixed 200 ms | Fixed 400 ms | Fixed 800 ms | Last form   |
| ------- | ----------- | ------------ | ------------ | ------------ | ----------- |
| `rtc`   | 0.14 s, 9.9 | 0.19 s, 5.0  | 0.30 s, 2.5  | 0.50 s, 1.2  | 0.15 s, 9.9 |
| `ws`    | 0.22 s, 9.8 | 0.26 s, 4.9  | not run      | not run      | 0.23 s, 9.8 |

- `command`s arrived in time in 100 % under the adaptive pace in all of its runs. Today it was 90 % at 100 kbit/s and 92 % at 120 kbit/s over `ws`.
- **By a softer measure the adaptive pace looks better.** Younger than **one second**, the last form reaches 93 to 100 % at 500 kbit/s over `rtc` (today 8 to 22 %) and 96 % at 100 kbit/s over `ws`, where a fixed 200 ms reaches 43 %. A fixed 400 ms reaches 100 % in both. The measure was fixed at 500 ms before any adaptive form had run, and is not changed.

## The three forms

All three let the channel's turn pass while the path is full, up to the slowest pace the app accepts, here 800 ms. They differ in how the page tells that the path is full.

1. **Every open peer link holds unsent bytes; over `ws`, the server answers a clock question later than 250 ms.** Wrong over `rtc`: two peer connections share a full upload unevenly. One stood at 64 KiB while the other was nearly empty.
2. **Each link has a pace of its own, by its unsent bytes; over `ws`, an answer 100 ms later than the quickest one.** The links are even, and one slow receiver does not touch the others (they stay at 100 %). But the page holds only 4 KB unsent while a ping takes about 570 ms instead of 55: the queue stands in the network.
3. **Over `rtc` a ping on each link, too, by the rule of `ws`.** Signals that exist were looked at first and are too slow: the platform's own ping goes each 5 s from one side of a pair, and the browser's `getStats()` renews its round trip each 2.6 to 2.9 s, while the queue is full after about 0.75 s (calculated).

**Why the third fails, measured.** At 500 kbit/s it delivers about 5 values a second to each receiver, as the fixed 200 ms does. But a value is 380 to 450 ms on its way at the median, not 55 to 150. The last form uses all 62.5 kB a second of the upload, the fixed pace 59. That small distance from the limit is the whole difference.

**At 240 kbit/s the slowest pace alone fits, and the adaptive form still fails:** about 25 of 30 kB a second at 800 ms. The channels fill to 64 KiB in the first six seconds, before the pace is slow enough, and stay there to the end. A pace that was slow from the start never fills them.

**Harm seen under the last form:** the healthy player's values to the weak one. Their ping's answer waits in the weak player's full upload, so the healthy sender slows on that link for nothing. Their mean age rises from 0.14 to 0.23 s at 500 kbit/s, and at 240 kbit/s they are younger than 500 ms for 54 % of the time, not 97. The questions cost about 6 % more upload on a good network. In a room of 8 a relay with six links would send about 18 kB a second for them (calculated).

## Smaller and fewer copies

From the runs over `rtc`: a value of 2.5 kB costs about 4.5 kB on the link for each receiver, and everything else about 14 kB a second. So, calculated:

| What the app sends                                          | The fastest pace that fits 500 kbit/s | 240 kbit/s |
| ----------------------------------------------------------- | ------------------------------------- | ---------- |
| 2.5 kB to two receivers                                     | 186 ms                                | 560 ms     |
| 1.25 kB to two receivers                                    | 135 ms                                | 405 ms     |
| 2.5 kB once, as over the server or `rtc` with one neighbour | 93 ms                                 | 280 ms     |

- So 240 kbit/s is not impossible, but a pace near 560 ms cannot keep a value younger than 500 ms all the time. The best run there, a fixed 600 ms, gives 50 and 25 %. No way can do much better by pace alone.
- **Sending one copy wins more than any pace.** Over `ws` a value costs about 2.1 kB, once. Today's code at 500 kbit/s over `ws` was at 100 % (one run without added delay). That is what #1514 moves towards.
- Over `ws` 100 kbit/s carries a value each 215 ms, so a fixed 200 ms is just too fast there. This is the weakness of a fixed pace: it must be known.

## What an app can do today

- Choose `cadenceMs` a little below what the narrowest upload it cares about carries. 200 ms instead of 100 costs about 0.05 s of age. An app that sends to several neighbours over `rtc` gains most.
- AR Eye Hunter's director sends its frame of positions on an ALM `live` channel, so this holds for it.

## What this does not show

- **No counted run.** One or two runs a case say nothing of the spread. The failures are far from their marks; the small differences are not judged.
- **With fallback the adaptive pace was not tried in its last form.** One run of the first form together with #1514's gave 18 and 19 % at 240 kbit/s, #1514's alone 2 and 2 % (without added delay). The pair named as the one to beat, a fixed 200 ms with #1514's form, was not run.
- A room of 8 with a relay, loss, a slow page, a short full moment and a longer way were planned as counted conditions and were not run with the adaptive pace.
- A pace that stays **below** the limit, by measuring what the path carries and keeping a distance, was not tried. It is a different and larger thing: an estimate of the rate. The orchestrator of the plan ruled out a fourth form in this trial.
- One machine, simulated paths, letters that hardly compress.
- Ten first runs were made two at a time. The machine was up to 88 % busy, which spoiled those over `ws`. They are left out and were run again where a figure is used. The first runs without added delay are marked.

## What building it cost

About 390 lines of product code in 12 files, two constants (100 ms, 60 s), and for each link the time of its last copy, one open question and its quickest answer. Known faults that were not repaired, since nothing is proposed: a way that becomes longer for good is taken for a full one until the page reconnects; the app is not told of the slower pace; a free link in another room hides a full one.

## What is kept

The code of all three forms and the harness are on the branch of [#1568](https://github.com/intact-software-systems/ar-eye-hunter/pull/1568), which is not to be merged. The raw files of the runs stay in the session's container and go with it.
