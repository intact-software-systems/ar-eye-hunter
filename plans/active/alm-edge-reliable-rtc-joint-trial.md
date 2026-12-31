# One trial for the bad networks and for 15 pages: four ways in turn

Rules only, written on 2026-12-31. **Nothing was run or built for this page.** It belongs to [the search for the best way](alm-edge-reliable-rtc.md) and takes the place of F against today alone in [the trial of the wait](alm-edge-reliable-rtc-resend-wait.md#the-comparison). Figures are **measured**, **calculated** or **assumed**, as marked.

It answers two questions with the same rounds:

1. **Does F bring rooms of 15 down?** F had 2 collapses in 7 runs, today 1 in 14 (measured, 2026-12-27).
2. **How does a finished form of the two ends do on a bad network?** An unfinished one, without the server, missed 21 of 3,073 pairs on poor (measured).

## In short

- **Two of the four ways have run in browser rooms: T and O.** EB is built but was found in no browser room. F has no code on today's base. F and probably EB need the maintainer's answer on their writes first. None of O, EB and F runs on the newest `main` yet.
- **45 rounds** are needed to see 2 in 7 against 1 in 14 in 8 of 10 trials, 58 for 9 of 10 (calculated). For all four ways that is 7.1 and 9.1 hours at 15 pages alone.
- **It can be had for less:** 20 rounds of all four, and rounds 21 to 45 of T and F only if F collapsed twice or more by then. That is 3.1 to 5.1 hours.
- **The whole trial takes 11.3 to 13.3 hours** of runs (calculated), one after the other on this machine, without void rounds and without the building.
- **The old 2 in 7 may no longer hold.** Those runs handed over to the whole room. Since #1473 the server gets only who is missing.
- **So a fourth room is proposed:** one page is slowed on purpose. It makes the start of a collapse happen in every round and does not wait for chance.

## The four ways

| Way    | What it is                                                                                                                                               | Sends again over RTC                                             | The server gets who is missing         |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------- |
| **T**  | Today, as `main` is                                                                                                                                      | After 2, 4 and 6 s                                               | After 8 s                              |
| **O**  | T, whose relays hold confirmations up to 25 ms and send them in one frame, handled in one step                                                           | As T                                                             | After 8 s                              |
| **F**  | T without a resend over RTC                                                                                                                              | Never                                                            | After 2 s                              |
| **EB** | The two ends own delivery and relays only pass on. A relay sends the confirmations for one neighbour together, as O does. Setting as judged on the bench | Once, after the measured round trip, 0.5 s at least, 8 s at most | After the last wait, 8 s at the latest |

- **All four:** a first copy that RTC refuses goes to the server at once.
- **EB against F or O is not a test of one thing.** EB differs from both in design and in times: it resends after 0.5 s or more and hands over sooner. On the good bench its earlier arrival came from its times and not from its design (the "Fairness" part of the comparison page on `claude/alm-large-room-today`). EB runs as it was judged there, and nothing is tuned for this trial.
- **EB says `acknowledged` more strictly.** It counts only who confirmed. T counts a player who left as outside once the server has the message (D532). So "told undelivered" is read apart for messages whose missing player had left.

### Which can already run in browsers

Merges were tried without writing them, against `main` at 139d6f1ae. That a merge has no conflict does not show that it works.

| Way    | Code                                                                                                             | Has run in browser rooms                                             | Missing for the newest `main`                                                                                                                                |
| ------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **T**  | `main`, arm `today-fallback`                                                                                     | **Yes,** on all networks used here, on `main` of 2026-12-31          | Nothing but laying the harness over it                                                                                                                       |
| **O**  | `claude/alm-bundled-confirmations`, ddc4113be; product code, not on `main`                                       | **Yes,** at 7 and 15 pages on the good network. **Not on a bad one** | Three code files, a README and two test files conflict, two of the code files where confirmations are taken in. Then its tests and the bench check once more |
| **EB** | `claude/alm-large-room-today`, arm `ends-joining`; in the harness, with the one-path rule (D1370) in the product | **None found.** One page alone in Chromium with recorded traffic     | One conflict in the product and one in the page of the harness. A pilot in browsers. And the limit for a full channel, see below                             |
| **F**  | **None.** The old switch replaces a line that only that trial's branch had, and handed over to the whole room    | Its old form: 7 and 15 pages good, 30, poor and mobile-like          | **The maintainer's answer,** since it writes outside AppInbox more often. Then under 30 lines (assumed)                                                      |

- **The ways need three or four checkouts of one `main`,** because O and F change the product and EB needs the one-path rule. T stays exactly `main`. One small script runs them in turn; the harness turns only the arms of one checkout.
- **One harness for all.** The options needed lie on three branches: leaving by tab and crash and the count of rows here, `ends-joining` on the large-room branch, the slowed page (`--slow`) on `claude/edge-rtc-early-handover`.
- **EB's joining partly escapes the product's limit for a full channel** (read, not measured). The product checks when it hands a frame over; what the joining then holds for up to 25 ms goes out without a second look. On a slow uplink that limit sets how long the queue gets. **EB runs only with the limit in its joining.** The large-room session set out to add it for its own test of one page; that form is used, and no second one is built.
- **EB's setting is given in full,** since the browser harness has other defaults than the bench: `--ack-timeout 500 --min-wait 500 --max-wait 8000 --resends 1 --refused-retry 250 --hand-over 8000 --ack-delay 50 --confirmation-ttl 30000`. Its session confirms this line before the first run.

**This trial builds nothing for F.** If the answer is no, the other three run by the same rules.

## How many rounds

### What is known at 15 pages

Every page sends each 2.5 s. **Collapsed** is a run with more than 1,000 pairs later than 3 s, void ones included, as before.

| Way, where                                  | Runs | Collapsed | Pairs missed in these runs | Machine busy in them |
| ------------------------------------------- | ---: | --------: | -------------------------- | -------------------- |
| T, earlier hand-over trial                  |   14 |         1 | 0                          | 88 %                 |
| T, trial of bundling, rounds 21200 to 21217 |   36 |         1 | 31                         | 98 %                 |
| T, this branch, `main` of 2026-12-31        |    6 |         0 |                            |                      |
| **T together**                              |   56 |     **2** |                            |                      |
| F's old form                                |    7 |     **2** | 29; 719                    | 91 %, 91 %           |
| One resend, then the server                 |   14 |         2 | 1; 1,254                   | 96 %, 83 %           |
| O as it is now, with one step               |   18 |         0 |                            |                      |
| Bundling alone, in both of its trials       |   50 |         4 | 2; 553; 2; 287             | 98 to 99 %           |
| The two ends alone, without the server      |    7 |         0 |                            |                      |

All measured; the rows of O and of bundling were counted for this page from the stored figures. Three things follow:

- **Today's rate may be nearer 1 in 28 than 1 in 14,** and today's collapses lose pairs too.
- **O's clean record says little:** 17 of its 18 runs lie in void rounds, and only one is of its last code.
- **A full machine is part of nearly all of them.** Eight of the ten were more than 90 % busy. On this container ten runs at 15 pages were 69 to 80 % busy, and none collapsed (measured). So collapses may be rarer here for every way.
- **2 in 7 is a weak figure.** Such a count fits any true rate from 4 to 71 % (calculated, 95 %, two-sided). All other upper limits on this page are one-sided, 95 %.

### Rounds to see a difference

Two ways, as many runs each, one-sided Fisher test, p at most 0.05. All calculated, exactly:

| True rate of F       | True rate of T | Rounds, seen in 8 of 10 trials | In 9 of 10 |
| -------------------- | -------------- | -----------------------------: | ---------: |
| **2 in 7 (29 %)**    | **1 in 14**    |                         **45** |     **58** |
| 29 %                 | 1 in 28        |                             32 |         39 |
| 40 %                 | 1 in 14        |                             24 |            |
| 20 %                 | 1 in 14        |                             98 |            |
| 14 %, twice as often | 1 in 14        |                            255 |            |

- With 20 rounds the first line is seen in only 4 of 10 trials.
- Three ways against T with a correction for three tests take 61 rounds. It is not used: F's collapses are one question, asked beforehand. For O and EB the rate is stated.
- **That EB collapses less than T cannot be shown here.** 0 against 1 in 14 takes 93 rounds.

### The way chosen: 20 rounds, then 25 more only if needed

| After round | F and T                                                                         | Then                                                                                |
| ----------: | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
|          20 | p at most 0.05: F collapsed 5 times or more against 0, 6 against 1, 8 against 2 | **Harm shown.** Stop                                                                |
|          20 | F collapsed not at all or once                                                  | **Cleared up to 22 %:** a higher rate is ruled out. Stop                            |
|          20 | Else                                                                            | Rounds 21 to 45, T and F only                                                       |
|          45 | p at most 0.05: 5 against 0, 7 against 1, 8 against 2, 10 against 3             | **Harm shown**                                                                      |
|          45 | Else, and F collapsed 5 times or less                                           | **Cleared up to a stated rate:** 13 % with 2, 16 % with 3, 19 % with 4, 22 % with 5 |
|          45 | Else                                                                            | **Undecided,** with both counts and their ranges                                    |

- **It loses nothing against 45 rounds at once** (all calculated):

| True rate of F and T | Harm shown | Cleared | Undecided |
| -------------------- | ---------: | ------: | --------: |
| 2 in 7 and 1 in 14   |       81 % |     1 % |      17 % |
| 20 % and 1 in 14     |       46 % |    13 % |      41 % |
| 1 in 14 both         |        2 % |    91 % |       8 % |
| 30 % both            |        5 % |     1 % |      94 % |

- **"Cleared" is no proof that F is as good as T.** It rules a high rate out. The verdict says the rate.
- **The first 20 and the first 45 rounds that formed count,** by their number. A round run in place of a void one is not among them.
- **O and EB stop at 20.** They miss mark 2 where the first line of the table shows harm. Else it counts as held, and the rate is told: with no collapse in 20 runs up to 14 % stays possible, with one 22 %.
- **If F is undecided but collapsed no more often than T, that is said beside it.**

## The slowed page: a proposal beside the three rooms

**A collapse began with a slow page** in the one run that was traced. An earlier trial made that on purpose: 10 pages, each sending every 1.5 s, nobody leaves, and the page that most others rely on runs 8 times slower for a stretch, with one page joining meanwhile. Pages other than the slow one lost messages in 15 of 18 runs with a hand-over to the whole room and in none of 12 with one to the missing players only, six of these with a single resend (measured).

- So this room asks what the collapses ask: does the hand-over keep a room down once it stumbles? It does so in every round. 20 rounds find 50 against 5 % in 94 of 100 trials, and 40 against 5 % in 81 (calculated).
- **It runs first.** If F fails there, F is out and runs in no further room. The other three go on, their order turning among three. The trial then takes 9.3 hours (calculated), and how often F collapses at 15 pages stays unanswered.
- **The runs of a round may start unlike.** Whom the slowed page serves is read before the stretch, as the earlier trial did. A round in which that share of the pairs differs by more than 0.15 between two ways is told apart, and the result is given with and without such rounds. All rounds decide.
- **It does not take the place of the 15 pages.** Nobody leaves in it, and a slowed page is one cause among several.

**Recommended.** Without it the trial is 3.1 hours shorter and leans on chance alone.

## The runs

| Room, in this order    | A page sends every | Rounds, all four ways   | Seeds, 1,000 and | A pair counts if both stay | Hours (calculated) |
| ---------------------- | -----------------: | ----------------------- | ---------------- | -------------------------: | -----------------: |
| Slowed page, good, 10  |              1.5 s | 20                      | 65300 to 65319   |                        9 s |                3.1 |
| Poor, 7                |                4 s | 20                      | 65000 to 65019   |                       31 s |                3.1 |
| Mobile-like, 7         |                1 s | 12                      | 65100 to 65111   |                       31 s |                1.9 |
| Good, 15               |              2.5 s | 20                      | 65200 to 65219   |                        9 s |                3.1 |
| Good, 15, T and F only |              2.5 s | 25 more, only if needed | 65220 to 65244   |                        9 s |                2.0 |
| **Together**           |                    |                         |                  |                            |   **11.3 to 13.3** |

- **A run takes 2.4 minutes** with forming the room, so a round of four 9.4 (measured from the times of the files of this branch's 40 runs in turn: 39 steps in 92 minutes). For 10 pages it is assumed to be the same.
- **Void rounds come on top.** At 15 pages a third of the rounds were void in the first trial of bundling, nearly all in the second one at this pace, and none of ten runs on this container. A third would add up to 1 hour (calculated). **If more than half of the first ten rounds are void, the 15 pages stop there:** this machine is then too small for the room. Marks 1 and 4 are then undecided at 15 pages. Mark 2 reads the rounds that ran: p at most 0.05 is harm, else it is undecided. Which way was too busy is told, and the other rooms stand.
- **Two equal machines halve the wait** and not the work. A round never splits over two.
- **Alike in all runs:** 200 bytes, 90 s of sending, 32 s after it, over `rtc-with-ws-fallback`, the API on PGlite, rows counted. But for the slowed room somebody leaves or joins every 6.5 s, half of the leavers close the tab and half crash. The slowed page: 8 times, from second 15, for 30 s.
- **The ways of a round share the seed and run directly after one another. Their order turns** by one from round to round, so each way is first, second, third and last equally often. In the 25 rounds T and F take turns.
- **The code is fixed before the first counted run,** with the commit of `main`. All ways stand on that commit. If `main` moves meanwhile, the trial does not. A repair of the code sets the runs so far aside, and that is said.
- **A pilot of one round a room** that does not count. It shows that the four run, that EB's joins and limit work, and that rows are counted.

**Void,** with all ways of its round: the machine more than 90 % busy in one of the runs, a rate refusal, traffic beside the relays, or on the good network a refusal for a full channel.

- **It is replaced once,** from a block of its own: 65400 on for poor, 65420 on for mobile-like, 65440 on at 15 pages. If the replacement is void too, the round stays empty. The slowed page has no replacements, since every round there counts for its one mark.
- **A replacement counts for marks 1 and 4 to 7,** not for marks 2 and 3. If it collapses, it is named in the verdict and not replaced again.
- **Under 14 rounds left on poor or at 15 pages, or 8 on mobile-like,** mark 4 is undecided there.
- **A failed run** ends with an error, or its room does not form. It is told by way with its cause, and its round is run again for all ways, from 65470 on. That one takes the place of the first in every count. If a way has three failed runs or more in a room and T none, that counts as missing mark 1. If T has one too, the two are compared as in mark 3.

## What decides

Read in this order. Against T, by round. "Beyond chance" is p at most 0.05, one-sided, by flipping the signs of the differences between rounds. "Not worse" needs the worse end of the range that holds 95 % of 4,000 redraws to lie inside the margin; on the margin is not inside. If the whole range lies beyond the margin the mark is missed, else it is **undecided**.

| No. | Mark                                                                                                                                                                                                                                     | Limit                                                                                  |
| --: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
|   1 | **Truth in a way's calm runs** on poor, on mobile-like and at 15 pages: misses no pair, gives nothing twice, tells no wrong `acknowledged`, where T has no such case in the room                                                         | One case fails                                                                         |
|     | Told undelivered though everybody had it and stayed: the difference to T, by round and by room, read as mark 4 is                                                                                                                        | 1 point of the messages                                                                |
|   2 | **Collapses,** at 15 pages only, void rounds in                                                                                                                                                                                          | The table above for F, its first line for O and EB                                     |
|   3 | **Rounds with a case:** a pair missed, something given twice, or a wrong `acknowledged`. In every room, void and collapsed rounds in, each kind by itself. In the slowed room pairs with the slowed page are told apart and do not count | More often than T, Fisher, p at most 0.05                                              |
|   4 | **Not later:** share later than 8 s on poor and on mobile-like, 3 s at 15 pages                                                                                                                                                          | 5 points, 1 point, 0.3 point                                                           |
|     | 99th percentile of each run, mean over the rounds, on poor only                                                                                                                                                                          | A quarter above T's                                                                    |
|   5 | **Sooner on a bad network:** share later than 3 s                                                                                                                                                                                        | Beyond chance                                                                          |
|   6 | **The server's price:** copies sent on, and rows inserted for a message by table                                                                                                                                                         | A quarter above T's. Under two copies half a copy more, under five rows two and a half |
|   7 | **The busiest page:** its bytes for a message, and its processor share                                                                                                                                                                   | A quarter above T's                                                                    |

- **A calm run** is one that is neither void nor collapsed itself. Another way's void or collapsed run in the same round does not take it out of mark 1.
- **Marks 1 and 3 read all rounds that ran,** so 45 for F and T if it comes to that, and mark 1 the replacements as well. Mark 4 to 7 read the first 20, so all ways are measured alike.
- **Mark 1 is strict and can hit a way that is no worse than T.** How often depends on how many of T's own calm runs have a case. None of the 20 stored ones has, so the true share may be 0 or as high as 14 %. If it is 0.5, 1 or 2 %, an equal way fails mark 1 in at least one of the three rooms in 21, 35 or 50 of 100 trials (calculated).
- **So each case is traced before the verdict.** It is taken back only if the cause is shown to lie in the trial itself, its harness, its bench server or its count, and not in the way. If T has a case in the same room, mark 3 decides there, once without and once with the replacements; if the two disagree, it is undecided.
- **Pairs missed in a collapse are judged by marks 2 and 3,** since T's collapses lose pairs too. A way that is cleared there although it lost some is reported with their number. Whether that is good enough is for the maintainer.
- **Why these limits:** later than 15 s hardly happens on poor, so it would test nothing. 0.3 point is today's whole share at 15 pages and was the margin for 16 KiB. The 99th percentile is told without a mark on mobile-like and at 15 pages, since its range there is about ± 28 and ± 43 %, wider than any margin of a quarter (calculated).
- **Lost to a leaver,** the players who stayed and never got a message of somebody who left, is counted for each way and has no mark.
- **A round with a collapsed run** is left out of marks 4 to 7 for all ways and told by mark 2.
- **Told besides:** hand-overs by reason and how many were needless, refusals, resends, the time to `acknowledged`, how busy the machine was.

**What the rounds can see on the bad networks** (calculated from the spread of today's eight and four rounds of 2026-12-31):

| Room            | Later than 3 s today | Found in 8 of 10 trials, if this many points apart | 99th percentile: the range is about |
| --------------- | -------------------: | -------------------------------------------------: | ----------------------------------: |
| Poor, 20        |           33 to 50 % |                                                4.8 |                               ± 7 % |
| Mobile-like, 12 |             3 to 9 % |                                                2.7 |                              ± 28 % |

- F's old gain on poor was 32 points, so 20 rounds are far more than that needs. **They are there for EB's truth:** no miss in 20 rounds leaves at most 14 % of the rounds with one, in 12 rounds 22 %.
- **Two equal ways pass mark 4** in about 8 of 10 trials on poor and nearly always in the other rooms (calculated from few rounds, so roughly).

### The verdict

**First each way alone.** It **fails** if it clearly misses mark 1, 2, 3 or 4 in any room. It is **undecided** if one of these cannot be judged; F's mark 2 counts as held where it is "cleared". Else it **holds**. Marks 6 and 7 do not end a way here: they are told as its price, and the plan's own limit of a quarter is named beside them. **Then the questions:**

| Question                             | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **F's collapses**                    | **Out** if F misses mark 1, 2 or 3. **Cleared up to a stated rate** if the table for 15 pages says so and marks 1 and 3 hold. Else undecided, and F does not ship on that. "Cleared" speaks of collapses only; F's own result, mark 4 included, stands beside it                                                                                                                                                                                          |
| **The two ends on a bad network**    | **Good enough there** if EB holds marks 1, 3 and 4 on both bad networks, and **better there** if it holds mark 5 on one of them as well. **Not good enough** if it misses one of 1, 3 and 4 on either. Else undecided. If it misses a pair, the cause is named, as was done for the 21                                                                                                                                                                    |
| **O against EB on the bad networks** | Only if neither failed. Mark 5 between the two, in both directions. The plan lets a clear gain on poor come before simplicity, not before the other network: **if they point opposite ways, neither wins and both are told.** A gain of EB is one of its times and its design together and does not rule O's design out: O with shorter waits would have to run first. Without a gain they are close there, and the bench's figures and simplicity decide |
| **F against the winner of O and EB** | Told, not judged: F could go on top of O, which is a way of its own and is not run                                                                                                                                                                                                                                                                                                                                                                        |

**"Better there" is less than the plan's "beats today".** The plan's mark 2 asks for a better 99th percentile and slowest delivery on the good and the mobile-like network, and for 99.9 % within 3 s on the good one. Both are told for each way; with these rounds the first will mostly stay undecided. So this trial can take a way out or keep it in, and crowns none.

**Where these marks are softer than the plan's.** The plan says a way "tells no wrong outcome" where today manages that. **These three are for the maintainer to accept or refuse with the trial:**

1. One point of messages told undelivered though everybody had them is allowed. T had none in the 20 stored rounds.
2. A case in a void or collapsed run does not fail a way by itself, since T has such cases too. It has to come more often than with T.
3. So a way can lose messages in 4 of the 20 slowed rounds where T loses none and still pass, as chance could explain it (p 0.053).

This page decides nothing about rooms above 15, phones, `live`, ordered or stored messages, or a server that goes silent. **A silent server is what F leans on most;** its own room stays in [the trial of the wait](alm-edge-reliable-rtc-resend-wait.md#the-runs) and comes before F could ship.

## Writes outside AppInbox

**This writes outside AppInbox.** The rule is "AppInbox is mandatory for every incoming database mutation". No way here adds a write place or a kind of row. But whatever hands over more often than today makes the registered ALM stores (`alm-inbound-admission`, `alm-receipt-record`, `alm-outbound-admission`) write more often on an incoming path, partly for messages that would have arrived anyway.

- **F does,** by design. Rows, paths and counts are in [its own part](alm-edge-reliable-rtc-resend-wait.md#more-writes-at-the-server-for-wh-and-f). No code comes before the answer.
- **EB probably does.** It can hand over after about 1.5 s where the round trip is short, against 8 s today. It sends an ordinary message through the server, from the harness alone, so the rows are those of F's table and a new message's admission. How often on a bad network is not known. The maintainer said "Test edge with bundling" (2026-12-30), for the large-room comparison, and nothing was said to them of more rows. **So EB in browsers is to be asked together with F, before the pilot,** with these rows and this path. This page does not count the earlier answer as a yes.
- **O should not.** It hands over by the same rule as T.
- What AppInbox would cost instead: not measured.

**The question to the maintainer, word for word** (as it stands in the plan on its own branch, 2026-12-31; it is put by the session that owns the plan): "May the test versions let the server take over sooner than today, both for the 2-second idea and for the edge design?" The options: "Test both" (the joint trial of today's way, today's with bundling, F and EB on a trial branch, about 11 to 13 hours of machine time, for measurement only), "Wait for the verdict", "Through AppInbox" (a design of its own first, cost not measured), "Drop it" (only today's way and today's with bundling can run on bad networks). **The answer: open.**

## Before the first run

1. The maintainer's answers on the writes of F and of EB, a yes for this trial, and a word on the three softer marks.
2. The large-room comparison's verdict may take O or EB out. Then that way is not run.
3. O, EB and F on one `main`, each with its tests, and the harness in one piece.
4. EB's joining with the product's limit.
5. The pilot, and the commit of the code.
6. Afterwards somebody who does not know which way is which counts the figures again.

**Read by an agent that did not write it,** against the code, the stored runs and with calculations of its own. The figures held. It found that the marks contradicted the table for F, that two marks could hardly be passed by an equal way, that F could not be cleared after 45 rounds, and that EB's writes had been left to a session. All are corrected above; A second agent, new to the page, then walked through the corrected rules case by case and calculated them again. The figures held. It found cases with no rule: collapses of O and EB, one way's void run hiding another's loss, replacements, rounds 21 to 45, an early stop, and opposite signs for O and EB. These are corrected above, and that last correction has been read by nobody else.
