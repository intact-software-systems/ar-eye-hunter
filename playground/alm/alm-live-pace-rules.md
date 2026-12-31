# A `live` pace that slows while the path is full: the rules of the trial

The trial of D1484, for the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md), outcome "`live` slows before it fails". The maintainer was asked "Should I start both trials, to build and
measure only?" and answered "Start both trials" (2026-12-30). **Build and measure only: nothing of this is merged.**

This page was committed before any product code and before any counted run. What had been run by then is the uncounted pilot below, on unchanged code. A later change of this page is dated and says why. No
mark moves after its figures are seen.

**The trial has ended before any counted run** (added on 2026-12-30): the last form over `rtc` did not meet its pilot's condition, and over `ws` no place was found to win. See [the report](alm-live-pace-trial.md), which also names the commit that holds the code and the harness.

## The question

An app states for a `live` channel the pace it wants (`cadenceMs`) and the slowest pace it accepts (here "the ceiling"). Rallar uses that room only while the path is full. Do receivers then hold fresher
values than today, without a clear loss anywhere, and better than an app that simply chose a slower fixed pace?

## The pilot, uncounted

Three players, one run a case on `main` f79f67a02. `live`: a value of 2.5 kB each 100 ms from two of them. "Younger" is the share of the time in which a receiver's newest value of the weak sender is younger than 500 ms, for its two receivers.

| Upload of the sender | Carrier  | 100 ms (today) | 200 ms   | 400 ms    | 800 ms  | #1514's form |
| -------------------- | -------- | -------------- | -------- | --------- | ------- | ------------ |
| free                 | `rtc`    | 100, 100 %     | 100, 100 | 99 to 100 | 55, 55  | not run      |
| 500 kbit/s           | `rtc`    | 3, 3 %         | 100, 100 | 95, 79    | not run | has no part  |
| 240 kbit/s           | `rtc`    | 2, 1 %         | not run  | 2, 4      | 47, 28  | has no part  |
| 500 kbit/s           | fallback | 5, 4 %         | not run  | not run   | not run | 85, 85       |
| 240 kbit/s           | fallback | 2, 2 %         | not run  | not run   | 21, 39  | 2, 2         |
| 160 kbit/s           | `ws`     | 8, 8 %         | not run  | 97, 97    | not run | has no part  |

- Added on 2026-12-30, after the trial's end: the figures for `rtc` at 500 kbit/s, those for `rtc` at 240 kbit/s with 100 and 400 ms, and #1514's form at 500 kbit/s come from the first ten runs, made two at a time on a busy machine. The report leaves these runs out, and they are not in its table of values.
- **The weakness is there on all three carriers.** Over `ws` it needs a narrower upload, because each value leaves the page once.
- **A fixed slower pace gives the whole gain where it fits the upload, and nothing where it does not.** On a good network it makes the newest value older: 0.11 s on average at 100 ms, 0.16 s at 200, 0.27 s at 400 and 0.46 s at 800.
- So an adaptive pace can only be worth its code if one setting does well on every upload and costs nothing on a good network. That is what the marks ask.
- **When the page can see it.** Over `rtc` the unsent bytes of the channels show a full upload within a second. Over `ws` they show it after 12 to 24 s, since the operating system takes them first; the answer to a clock question over the socket took 2.6 to 12 s instead of 1 ms.
- These runs had no added delay. Three later ones with 25 ms each way gave the same picture (500 kbit/s over `rtc`: 3 and 3 %; 160 kbit/s over `ws`: 6 and 6 %).

## Pilots of P, uncounted, 2026-12-30

Added after the first version of this page. **P has now been run and its figures seen, before any counted run.** Whatever form is counted is therefore made after these figures; the marks below are older than all of them and unchanged. Three players, 25 ms each way, 30 s of bad time, one run each.
"Younger than 500 ms", for the two receivers of the weak sender (the third row: the weak receiver, then the other):

| Condition                              | Today                  | A fixed pace                     | P, first form | P, second form |
| -------------------------------------- | ---------------------- | -------------------------------- | ------------- | -------------- |
| Upload 500 kbit/s, `rtc`               | 3, 3                   | 200 ms: 100, 100 (without delay) | 3, 13         | 4, 6           |
| Upload 240 kbit/s, `rtc`               | 2, 1 (without delay)   | 800 ms: 47, 28 (without delay)   | 2, 2          | 1, 2           |
| A receiver with 256 kbit/s down, `rtc` | 2, 100 (without delay) | 400 ms: 14, 100 (without delay)  | not run       | 4, 100         |
| Upload 160 kbit/s, `ws`                | 6, 6                   | 400 ms: 97, 97 (without delay)   | 44, 45        | 95, 95         |

- **The first form failed over `rtc`:** it took one free link as a sign of room. Two peer connections share a full upload unevenly: one stood at 64 KiB while the other was nearly empty.
- **The second form** keeps the pace for each link, and over `ws` calls the way full 100 ms after the quickest answer seen, not after a fixed 250 ms. The links are even now and one slow receiver does not touch the others. **It still fails the named measure over `rtc`**, though the mean age at 500 kbit/s fell from 2.4 to 2.9 s to 0.8 to 0.9 s.
- **Why, measured:** with 500 kbit/s the page holds 4 KB unsent at the median, while a ping over the same channel takes 330 to 1,209 ms, about 570 at the median, instead of 55. The queue stands in the network, where unsent bytes cannot show it. Over `ws` P asks a question and sees that queue; over `rtc` it does not ask.
- An independent review of this page and of the harness found points that are repaired before any counted run: no fixed pace is run with fallback; "not clearly worse" can be passed by a wide spread; the evaluator is not committed; lifting the cap throws its queue away; `command`s of the last 15 s are read before their 30 s are over; the load is not
  averaged over the bad time alone; a run file does not name the build of its page.

## The third and last form over `rtc`: what its pilot must show

Written on 2026-12-30, after both failed pilots and before any code of this form. The orchestrator of the plan allowed one more form because the cause of the failure was measured, and set these conditions.

- **The form.** Over `rtc` the page asks as it does over `ws`: a ping on the peer channel, which the platform has and the other side answers already. A link is busy while an answer is more than 100 ms later than the quickest answer of that link. This replaces the look at unsent bytes, so both carriers have one rule. At most one question is open for each link.
- **Why no signal that exists is enough,** measured in two runs at 500 kbit/s. The platform's own ping goes each 5 s, from one side of a pair only. The browser's `getStats()` renews `currentRoundTripTime` each 2.6 to 2.9 s and has no figures of the data channel's transport. The queue of 500 ms is full after about 0.75 s, by calculation.
- **To go on over `rtc`:** with 500 kbit/s, in two runs, each receiver's newest value is younger than 500 ms for at least half of the time that a fixed 200 ms reaches, also in two runs, all with 25 ms each way. **If not, `rtc` ends as failed and there is no fourth form.**
- The fixed paces are run again with the delay, on a good network and at 500 and 240 kbit/s. The bytes of the questions are counted, also in the room of 8.
- **`ws` is counted only if** a place can be named where the adaptive pace could beat a fixed one. Otherwise the trial ends with the finding on fixed paces.
- **The pair to beat with fallback** is a fixed 200 ms together with #1514's form. If the trial goes on, that way joins the rules.

## The ways

| Name             | What it is                                                                                                                     | Carriers |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------- |
| A                | Today: 100 ms                                                                                                                  | all      |
| F200, F400, F800 | The app simply chose this fixed pace. No product code                                                                          | all      |
| P                | The adaptive pace: wanted 100 ms, ceiling 800 ms                                                                               | all      |
| S                | #1514's form as it stands on its branch, at 100 ms: `live` goes over the server for 60 s after a peer link stood still for 1 s | fallback |
| SP               | S and P together                                                                                                               | fallback |

**P, exactly** (the first form; what the second changed stands under the pilots above). One opportunity of the channel comes each `cadenceMs`, as today. It passes its turn while the path is full, and the value stays on the stage, where a newer one replaces it. It never passes a turn once the ceiling has gone by since the last opportunity that sent. There is no mode, no factor and no memory beyond the last opportunity: when the path is free
the next turn is taken. So the pace comes back at once and not in steps, which departs from the plan's wording; steps are tried only if this flaps.

- **Over `rtc`** the path is full while every open peer link still holds unsent bytes. One link that is free is enough to go on, so one slow receiver does not slow the others.
- **Over `ws`** the page asks the server for its clock when a turn comes, at most one question at a time (corrected on 2026-12-30 with the code, before any counted run; it said "after a hand-over"). The path is full while a question has been unanswered for 250 ms. The question and its answer exist today, so nothing on the wire changes.
- With fallback the rule of the carrier the value would take first holds: `rtc`, or the server while S has moved the page there.
- Without a ceiling nothing changes: no look at a link, no question.
- Only the page that sends adapts. A relay forwards as today.

## What is measured

**The named measure:** the share of the bad time in which the newest value a receiver's application holds of the weak sender is younger than **500 ms**, the mean of its receivers. Age is now less the moment the sending application offered the value; all pages share one machine's clock. It is read every 20 ms over the whole
bad time, its first seconds included. Slowing cannot win it by itself: at 800 ms on a free network it is 55 %.

**The second measure:** the mean age of the newest value on the good network, a value older than 5 s counted as 5 s.

**Watched:** `command` and `notification` in time (30 s); the healthy pairs' share younger than 500 ms, that is all pairs that neither start at, end at nor pass the weak player's narrow direction; the 95th percentile of age; values that leave the page a second; time to come back; bytes sent; the machine's load.

## The conditions

25 ms each way between any two players and to the server (52 ms there and back), except "far". Upload queue 500 ms. Ten settled seconds, 40 s of bad time, 10 s after. Players 0 and 1 send `live` each 100 ms with 2,500 bytes of letters that hardly compress, a `notification` and a `command` of 600 bytes each a second. PostgreSQL,
a fresh server and database a run, one run at a time.

| Id   | Condition                                                                                                                                                                             | Carrier: ways                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| U500 | The sender's upload 500 kbit/s                                                                                                                                                        | `rtc`: A, F200, F400, F800, P; fallback: A, S, P, SP                   |
| U240 | The sender's upload 240 kbit/s                                                                                                                                                        | the same                                                               |
| W160 | The sender's upload 160 kbit/s                                                                                                                                                        | `ws`: A, F200, F400, P                                                 |
| G    | Good network                                                                                                                                                                          | `rtc`: A, F200, F400, F800, P; `ws`: A, F200, F400, P; fallback: A, SP |
| FAR  | Good network, 75 ms each way                                                                                                                                                          | `rtc`, `ws`: A, P                                                      |
| L    | 5 % loss each way, no full queue                                                                                                                                                      | `rtc`, `ws`: A, P                                                      |
| M    | The upload is 240 kbit/s for 4 s, then free. Judged over those 4 s and the 10 s after                                                                                                 | `rtc`: A, P                                                            |
| R    | A receiver, which also sends, has 256 kbit/s down                                                                                                                                     | `rtc`, `ws`: A, P; fallback: A, S, SP                                  |
| O    | The sender's page runs at a sixth of its speed                                                                                                                                        | `rtc`, `ws`: A, P                                                      |
| T    | Eight players in a tree; the player with most links has 1,000 kbit/s up and also sends. Three send, five values of 1,500 bytes a second; wanted pace 200 ms, the others half as often | `rtc`: A, P                                                            |

Eight players at the full load kept this machine 91 % busy, so T is lighter; at that load a healthy room gave 95 to 100 % in the named measure.

## The runs

- Five runs of each way and condition, the ways of one number in a row, the first way moving by one place from number to number. The two ways of a pair stand beside each other in time on one machine.
- Two ways are compared number by number. The mean of the five differences is **clear** when it is further from zero than 2.78 times their standard deviation divided by the square root of 5. Otherwise it is close (section 7 of the plan).
- **A second run** of each number, in reversed order, only where a named mark is close or a watched measure is clearly worse. The two differences of a number are averaged first. That judgement is final.
- **Void:** a peer link missing before the bad time, a page or server that crashed, or a machine more than 85 % busy on average over the bad time. All ways of that number are then run again. Every void is listed.
- Every run's file names the commit, the build, the processor's load in each second and the layout.

**The order, and what ends it.** First U500, U240 and G over `rtc`: the gain and the fixed paces. Then what could sink P: FAR, L, O, M, R, T. Then `ws`, then fallback. If P fails its gain or its comparison with the fixed paces over `rtc`, the rest of `rtc` is not run; `ws` and fallback are judged alone, since their signal and their
rival differ.

## What decides

Each carrier is judged alone. **P is worth proposing on a carrier only if all of this holds:**

1. **Gain over today:** clearly better by **10 points or more** of the named measure in each deciding place: U500 and U240 over `rtc` and with fallback; W160 over `ws`.
2. **Better than every fixed pace that was run on that carrier:** each of them is clearly beaten somewhere, by 10 points of the named measure under a full upload or by 40 ms of mean age on G; and P is nowhere clearly worse than it by more than 5 points of the named measure under a full upload. If one fixed pace is not beaten, the fixed pace wins, because it is the simpler one.
3. **A good network stays good:** on G and FAR the mean age is at most 15 ms higher than under A and the values that leave a second at least 95 % of A's. "At most" means the whole interval.
4. **No slowing without a full queue:** on L at least 90 % of A's values leave a second, and the mean age is at most 25 ms higher.
5. **Nobody else pays:** in every condition the healthy pairs are not clearly worse by more than 3 points, `command` and `notification` in time not clearly worse by more than 1 point, and over all runs of a condition not more `command` copies missed than under A beyond one in a hundred.
6. **R, O, M and T:** the named measure (in R the values to the weak receiver, in T those of the weak relay) is not clearly worse than A by more than 5 points, and the values the weak receiver of R sends itself neither.
7. **It comes back:** after U500 and U240 the first second from which on every gap between the values that leave is at most 200 ms begins at most 3 s after the network is free, or as soon as under A. **It does not flap:** under U500 the 95th percentile of age is at most 200 ms above that of the best fixed pace there.

**With fallback, the simplest wins.** S is first held against A by mark 1. SP is taken over P or S alone only if it is clearly better than it by 5 points somewhere and nowhere clearly worse by 5. If P and S are that close, both sets of figures go to the maintainer, with their lines, constants, state and server cost.

**What each way costs** is stated beside its figures: lines of product code, constants, what a session remembers, rows and frames for the server.

## Limits known beforehand

- One machine, simulated paths, letters that hardly compress; a game's values shrink more on `ws`.
- Rooms of 3 and 8 are run. What is said of 2 or of up to 200 is calculated and marked so.
- One ceiling and one wanted pace. The name and shape of the ceiling, and whether an app is told of the slower pace, are the maintainer's.
- Nothing here writes to the database on a new path: P sends less over the same paths. S does move values to the server, as #1514 states.
