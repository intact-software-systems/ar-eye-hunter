# AR Eye Hunter: a busy device with a full upload

**Build none of the three ways of sending less, for a busy device either** (D1445). This is the second round of [AR Eye Hunter: fewer positions only while the director's upload is full](alm-ar-eye-full-upload.md), under the same answer of the maintainer, "Build and measure". The first round left the busy device open. The rules below were
written before the counted runs. The code of the trial is not in the repository.

**The questions.** Does sending less help a busy device because it has less to compute, or because its upload has less to carry? And can a page notice by itself, simply, that it is too busy?

## What changes in the bench

- **The load:** the browser slows the main thread of the director's page four times (`Emulation.setCPUThrottlingRate`, rate 4), the same for every way, from just before the measured minute on. The machine itself stays free, so the players who watch, the server and the simulated network are not slowed. In the first round painting slowed them all.
- **What it does not slow:** the browser's network threads. So it is a device whose game is slow, not one whose radio is.
- **B, a way for the cause only:** today's way with a frame every 122 ms, not 100, on a device without load. It sends as many frames as today's way does under load, 8.1 a second against 8.2, and has nothing extra to compute.
- A, D, R and F are the ways of the first round, from the same `main` (5b32daf9e0): A is today; D sends the director's own position once, not twice; R is D with half the position frames, always; F is D with half the frames while the upload is full. Three players, 50 ms each way, pages that do not paint.

## The rows

Eight repeats each. Every repeat runs all 22 cells once; the order turns round from one repeat to the next.

| Row              | Load | Upload                    | Ways       |
| ---------------- | ---- | ------------------------- | ---------- |
| BUSY75, 100, 125 | yes  | 0.75, 1.0 and 1.25 Mbit/s | A, D, R, F |
| BUSYGOOD         | yes  | no cap                    | A, D, R, F |
| FREE75, 100, 125 | no   | 0.75, 1.0 and 1.25 Mbit/s | B          |
| FREE100          | no   | 1.0 Mbit/s                | A, R       |
| FREEGOOD         | no   | no cap                    | A          |

## What the pilots showed before these rules

One uncounted run each, at 1.0 Mbit/s unless said otherwise. The rules are not blind to them.

| Way, load       | Frames a second | Frames in time | Fresh | Stands | Jumps a minute |
| --------------- | --------------- | -------------- | ----- | ------ | -------------- |
| A, no load      | 9.8             | 73 %           | 74 %  | 11 %   | 8              |
| B, no load      | 8.1             | 37 %           | 34 %  | 28 %   | 22             |
| A, load         | 8.2             | 37 %           | 34 %  | 26 %   | 14             |
| R, load         | 4.6             | 70 %           | 55 %  | 49 %   | 52             |
| F, load         | 4.7             | 71 %           | 64 %  | 48 %   | 56             |
| R, load, no cap | 4.5             | 100 %          | 100 % | 17 %   | 114            |

- A load of 8 and 12 was tried and left out: the director fell 6 to 11 s behind with what came in, so sending was no longer its trouble. At 6 it was 0.5 s.
- A page that only draws less often (85 ms, not 52) and has no load still sent 9.8 frames a second, with 77 % in time.

## What is measured

As in the first round: frames, events and shots in time (within 1 s), fresh, stands, new positions a second. New:

- **Jumps:** how often a minute a new position ends a stand of more than 205 ms and lies more than 1 m from the last one. The game draws a player who stands too long at the last position, so the picture jumps by that much. The largest jump is given too.
- **The page's own pace:** its frames a second, and the time its main thread works in them.

## What decides

"Clear" means that the mean of the eight differences is further from zero than 2.36 times their standard deviation divided by the square root of 8.

1. **Helps in time.** A way helps at an upload if frames in time and fresh are both 10 points or more above today's, and clearly.
2. **Harms the picture.** It does at an upload if, clearly, the director stands 5 points or more longer than today or jumps 10 times a minute or more oftener.
3. **Busy and well connected.** In BUSYGOOD a way does harm if frames, events or shots in time are 1 point or more below today's, or if rule 2 holds there.
4. **Verdict.** A way is recommended only if it helps at two of the three uploads or more, is nowhere 5 points or more below today in frames, events, fresh or shots, and does no harm by rules 2 and 3. If it helps in time and harms only the picture, it is a trade that the maintainer decides, with both figures beside each other, and not a recommendation.
5. **The cause.**
   - Number of frames: explains the loss if, in FREE100, B loses at least three quarters of what A loses from FREE100 to BUSY100, and if B without load and A with load are less than 10 points apart in frames in time at every upload. If B loses at most a quarter, it is the load itself. Between the two, both.
   - Less to compute: is real if in BUSYGOOD the page of R makes 10 % or more frames a second more than under A, or takes in shots 10 % or more sooner, clearly.
6. **"I am too busy."** The page judges itself busy when 5 % or more of its frames in the last 5 s came later than one and a half times their usual distance. The rule is replayed on the recorded frame times, not built. It is good enough if it holds for 90 % of the seconds in every run with load and for 5 % at most in every run without.

**Void:** the room did not form, the machine was more than 85 % busy on average, or the main thread of the director's page worked outside its band: 25 to 40 % of the time with load, up to 15 % without. Then that repeat is run again for all ways of its row. The band replaces the limit on the busy device; the machine keeps its limit because it is not the device here.

## Limits known before the runs

- One slowdown, four times. A real phone paints, gets warm and slows its radio too.
- The bench's pages run at 19 frames a second, a real one at up to 60, so the numbers of rule 6 are for the bench. Its form is what is tested.
- With this many comparisons one of twenty can look clear by chance. A single clear cell without its neighbours is not a finding.

## Results

**No way is recommended for a busy device either.** Sending less helps clearly only at 1.25 Mbit/s. At 0.75 it is 25 to 55 points worse than today, and at every upload the director stands longer and jumps oftener.

- **What hurts a busy device is that it sends a little less, not that it lacks computing power.** Today's way with as many frames as under load, but without load, loses as much.
- **A page can notice that it is too busy,** from its own frame times. But that does not tell it what to do: at 0.75 Mbit/s and on a good network sending less is the wrong answer.

176 counted runs on 28 December 2026, eight per cell. None failed, none is void (busiest run 72 %, the director's main thread 27 to 37 % with load, 9 to 13 % without). A second set of scripts, written independently from the raw files, gave the same figures and verdicts. The values of every run are in [`alm-ar-eye-busy-device-values.csv`](alm-ar-eye-busy-device-values.csv).

| Row, upload           | Way | Frames in time | Events in time | Fresh | Stands | Jumps a minute | New positions/s | Frames sent/s | Over the server |
| --------------------- | --- | -------------- | -------------- | ----- | ------ | -------------- | --------------- | ------------- | --------------- |
| Load, 0.75 Mbit/s     | A   | 83 %           | 83 %           | 73 %  | 16 %   | 6              | 9.7             | 8.2           | 84 %            |
|                       | D   | 56 %           | 54 %           | 48 %  | 44 %   | 20             | 4.5             | 8.1           | 58 %            |
|                       | R   | 33 %           | 31 %           | 18 %  | 71 %   | 44             | 1.5             | 4.5           | 26 %            |
|                       | F   | 32 %           | 33 %           | 20 %  | 71 %   | 45             | 1.6             | 4.6           | 26 %            |
| Load, 1.0 Mbit/s      | A   | 60 %           | 60 %           | 58 %  | 17 %   | 4              | 9.0             | 8.1           | 55 %            |
|                       | D   | 41 %           | 37 %           | 32 %  | 56 %   | 28             | 3.3             | 8.2           | 22 %            |
|                       | R   | 84 %           | 80 %           | 71 %  | 42 %   | 41             | 3.8             | 4.5           | 2 %             |
|                       | F   | 78 %           | 75 %           | 65 %  | 45 %   | 45             | 3.5             | 4.6           | 3 %             |
| Load, 1.25 Mbit/s     | A   | 40 %           | 34 %           | 47 %  | 16 %   | 3              | 9.5             | 8.1           | 19 %            |
|                       | D   | 76 %           | 75 %           | 64 %  | 31 %   | 19             | 6.0             | 8.2           | 4 %             |
|                       | R   | 100 %          | 100 %          | 100 % | 27 %   | 69             | 4.5             | 4.5           | 0 %             |
|                       | F   | 93 %           | 94 %           | 93 %  | 28 %   | 61             | 4.8             | 5.2           | 1 %             |
| Load, good network    | A   | 100 %          | 100 %          | 100 % | 0.3 %  | 0              | 11.0            | 8.2           | 0 %             |
|                       | D   | 100 %          | 100 %          | 100 % | 3 %    | 8              | 7.8             | 8.2           | 0 %             |
|                       | R   | 100 %          | 100 %          | 100 % | 17 %   | 87             | 4.5             | 4.5           | 0 %             |
|                       | F   | 100 %          | 100 %          | 100 % | 4 %    | 13             | 7.7             | 8.1           | 0 %             |
| No load, 0.75 Mbit/s  | B   | 75 %           | 74 %           | 63 %  | 18 %   | 14             | 9.1             | 8.1           | 78 %            |
| No load, 1.0 Mbit/s   | A   | 81 %           | 78 %           | 80 %  | 11 %   | 6              | 11.2            | 9.8           | 77 %            |
|                       | B   | 51 %           | 50 %           | 51 %  | 21 %   | 14             | 9.0             | 8.1           | 51 %            |
|                       | R   | 58 %           | 51 %           | 47 %  | 57 %   | 55             | 2.9             | 5.0           | 5 %             |
| No load, 1.25 Mbit/s  | B   | 35 %           | 28 %           | 45 %  | 18 %   | 8              | 11.0            | 8.1           | 19 %            |
| No load, good network | A   | 100 %          | 100 %          | 100 % | 0 %    | 0              | 12.7            | 9.8           | 0 %             |

Shots of the others reached the director in time in 99 % or more everywhere. The load made them about 0.2 s older, the same for every way.

### The rules of this round

| Rule                  | Verdict                                                | What decided it                                                                                                                                                  |
| --------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Helps in time      | D, R and F at 1.25 only                                | R at 1.25: frames +60 ± 3, fresh +53 ± 3. At 1.0 R's frames +24 ± 15, but fresh +12 ± 17 is not clear; F is clear in neither. At 0.75 all are worse, by 25 to 55 |
| 2. Harms the picture  | D, R and F at every upload                             | Stands +11 to +55 points, jumps +15 to +66 a minute, all clear                                                                                                   |
| 3. Busy, good network | R does harm, F too but at the edge, D does not         | R: stands +17 ± 1, jumps +87 ± 24. F: jumps +13 ± 5; D: +8 ± 3. Both are near the limit of 10                                                                    |
| 4. Verdict            | **None is recommended, and none is a trade to choose** | One upload each, not two, and far worse than today at 0.75                                                                                                       |
| 5. Number of frames   | **Explains today's loss**                              | At 1.0 B loses 30 ± 15 without load, A 21 ± 12 with it. The two are 8, 9 and 5 points apart at the three uploads                                                 |
| 5. Less to compute    | Not shown                                              | On a good network R's page makes -0.2 ± 1.6 frames a second against today's, and takes shots in no sooner                                                        |
| 6. "I am too busy"    | **Good enough,** if "usual" is known from before       | Holds for at least 93 % of the seconds in every run with load, 2 % at most without                                                                               |

### What it teaches

- **The path decides.** Today's way is good where nearly everything goes over the server (0.75 Mbit/s: 84 %) and bad in the middle (1.25: 19 %, with 40 % in time). Fewer frames make it likelier that a page drops off the server path onto the clogged links. The other good end is a load that the upload carries, as R at 1.25.
- **Some frames are never sent to one of the players,** see [below](#frames-that-were-sent-to-one-player-only).
- **F starts without need on a busy page.** In one of eight runs on the good network it slowed inside the minute, although its frames still arrived after 0.06 to 0.17 s. Replayed on all 32 loaded runs there, its rule would start in 7. A slowed page probably sees its unsent bytes go down late; that was not tested.
- **The busy signal is a fact without an answer.** It is true at 0.75 and on a good network too, where sending less does harm. So it cannot be the switch by itself.

### Frames that were sent to one player only

When only one of the director's two links is over its limit, the frame goes to the other player only. It does not go over the server for the one who is left out. The next frame may meet the same. In five cells with many such frames (A at 1.0 and 1.25 and F at 0.75 with load, B at 1.0 and 1.25 without), 5,160 of them, exactly one link held 64 KiB or more unsent at the last look before the frame in 98 %, and both did in 1 %. What ended the missing copy, a newer frame or its lifetime, was not recorded.

Share of the due frames that the director never sent to a player by any path, mean and highest single run. The first round is in its own values file:

| Upload                      | A, today    | D           | R           | F           | B           |
| --------------------------- | ----------- | ----------- | ----------- | ----------- | ----------- |
| 0.75 Mbit/s, load           | 1 and 2 %   | 13 and 23 % | 15 and 28 % | 18 and 26 % |             |
| 1.0 Mbit/s, load            | 11 and 22 % | 13 and 26 % | 1 and 2 %   | 1 and 3 %   |             |
| 1.25 Mbit/s, load           | 13 and 21 % | 3 and 6 %   | 0 %         | 0 and 1 %   |             |
| 0.75 Mbit/s, no load        |             |             |             |             | 5 and 8 %   |
| 1.0 Mbit/s, no load         | 4 and 11 %  |             | 5 and 10 %  |             | 15 and 29 % |
| 1.25 Mbit/s, no load        |             |             |             |             | 18 and 30 % |
| First round, 1.0 Mbit/s     | 5 and 8 %   | 11 and 16 % | 2 and 5 %   | 1 and 4 %   |             |
| First round, 1.25 Mbit/s    | 9 and 20 %  | 5 and 7 %   | 0 %         | 0 and 1 %   |             |
| First round, 4 players, 2.3 | 14 and 40 % | 8 and 12 %  |             | 1 and 2 %   |             |

On a good network it is at most 0.5 % in any run. This is evidence for [`plans/active/alm-per-recipient-fallback.md`](../../plans/active/alm-per-recipient-fallback.md), which plans the hand-over to the server for just the players whose link did not take the message. What that would bring here was not measured: the server copy shares the same upload.

### Limits of this round

- The cause was tested at 1.0 Mbit/s only: there is no A without load at 0.75 and 1.25 here. "Less than 10 points apart" holds for the means; at 1.0 it is 8.5 ± 15.
- "Less to compute" was tested on the good network only. With a full upload F's page made 14 to 25 % more frames a second than today's, so a full upload does cost a slowed page computing.
- R at 1.0 Mbit/s hangs on few runs: they spread from 62 to 94 %. Without one of them it would help there by rule 1. Rule 4 would fail all the same.
- The same cell of R without load at 1.0 had 74 % in the first round and 58 % here. **Differences of 15 points between rounds are possible,** so a figure of one round is best compared with the same round.
- Rule 6 fails if "usual" is taken from the busy seconds themselves. A device that is slow from the start has no "before".
- The load slows the main thread only. Painting, heat and a slow radio are not in it, and no phone was measured. Three players, one machine.

### What the first round got wrong

- **It said that on a busy machine the comparison turns.** Its extra runs loaded the machine by painting, and that slowed the players who watch, the server and the simulated network too, not only the director. It had 32 % in time for today and 95 % for R at 1.0 Mbit/s; with only the director slowed it is 60 and 84 %.
- The comparison turns at 1.25 Mbit/s, partly at 1.0, and is the reverse at 0.75, which the first round had not run with load.
- It could not separate the lower rate from the load. The lower rate alone is enough at 1.0 Mbit/s.

### The values

`alm-ar-eye-busy-device-values.csv` has one line per run. `frames`, `events` and `shots` are percent within 1 s; `fresh`, `stands`, `server`, `work`, `slow`, `cpu` and `not_sent_to_a_player` are percent; `busysignal` is the percent of the seconds in which rule 6 holds.
`shotage`, `age` and `gap` are milliseconds, `bigjump` is metres, `offered` is 1,000 bytes a second, `jumps` is a minute, and `rate`, `live` and `fps` are a second. A cell of the tables is the plain mean of its eight lines.

### Recommendation

1. **Build none of the three ways, for a busy device either.**
2. Do not build the busy signal: it is simple and reliable, but it has no right action to start.
3. The lead stands and is sharper now: not how many frames are sent, but **where a frame goes and what becomes of it when a link is full.** Two questions for the platform, each with its own evidence first: should a frame go over the server for the one player whose link is full ([planned for `live`](../../plans/active/alm-per-recipient-fallback.md)), and should an old frame hold up a newer one?
