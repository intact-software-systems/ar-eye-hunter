# A live lifetime that stretches to a limit the app sets: the trial

The trial of D1383, for the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md). It changes nothing in the product.
The trial's code ran on one prepared machine and no check covers it, so it is not on `main`. It is at
[5d3d5a25d](https://github.com/intact-software-systems/ar-eye-hunter/tree/5d3d5a25d/playground/alm/tools/live-lifetime), and `tools/live-lifetime/` below means that
folder.

**In short.**

- The scenario is real: with 350 ms between players and a lifetime of 250 ms nobody gets anything, and the sender is told nothing.
- Over `ws` the app's own lifetime of 1,000 ms, today's default, repairs it. Over `rtc` at that distance no lifetime does, and with the fallback only sometimes.
- A rule that stretches the lifetime to the app's limit repairs it over `ws` too, and is worse than that fixed lifetime elsewhere. It is not built.
- A receiver could tell a sender that it keeps nothing, cheaply. That is on paper only.

**Since then:** the trial is finished and nothing of it is built. A signal like the one of section 7 is built in [#1503](https://github.com/intact-software-systems/ar-eye-hunter/pull/1503) (D1432): one report a channel names every sender
the player keeps nothing of, where section 7 has one message for each sender. Sections 7 and 10 were written before it, when no sender was told. The switch trial (D1378) is finished too: [its comparison](alm-server-path-hold-comparison.md).

## 1. The scenario on unchanged `main`

Measured on 2026-12-26 on 49f0f466, before the rules of section 2 were written. Five players in one room, each sending ten
`live` values a second that live 250 ms. **One session a case, so nothing here says how much runs differ.** A player's link has
a delay up and one down, which its server connection and its peer connections share. "175" is 175 ms each way to the
server and 350 ms from player to player.

| Case                       | `ws`              | `rtc`, after 20 s                                               | With fallback |
| -------------------------- | ----------------- | --------------------------------------------------------------- | ------------- |
| All 175 ms                 | 0%                | 0%                                                              | 0%            |
| All 140 ms, all 125 ms     | 0%                | 0 to 4%                                                         | 0 to 4%       |
| All 110 ms                 | 2 to 10%          | 94 to 100% to a direct neighbour, 0% to a player two links away | the same      |
| Three at 10 ms, two at 300 | near 100%, far 0% | near 100%, far 0%                                               | the same      |
| 50 up and 300 down         | 0%                | 0%                                                              | 0%            |
| 300 up and 50 down         | 0%                | 0%                                                              | 0%            |
| All 10 ms                  | 100%              | 100%                                                            | 100%          |

- **Dropped at the receiver.** Over `ws` it refuses every copy as expired. Over `rtc` a neighbour does, and a page that relays
  does not pass an expired copy on, so a player further away never sees one. The lifetime has to cover the whole way.
- **"Expired" is not the copy's age.** A receiver judges by the latest time its server clock could show, which runs ahead by its
  own delay up to the server: 190 ms at 175, 315 at 300. The sender's head start works the other way. So with two far players
  their values reached the near ones at an age of 343 ms, all of them, and values the other way were refused at 348 ms, all
  of them.
- **The sender is told nothing.** The receiver plans a NACK `expired`, and ends the copy before anything is written
  (`al-inbound-message-admission.ts`, `ATTEMPT_EXPIRED`). A throwaway test of the RTC receive path saw none leave, with or without
  a receipt, while an ACK left. The link estimate has no latency sample, since `live` asks for no receipt. Each value's
  handle ends `transport-accepted`. A page's clock sample holds its own way to the server and no other player's.
- **Just after connecting, `rtc` at 350 ms carries nothing useful for about 14 s, whatever the lifetime.** Copies came 2.5 to 3.3 s
  late for 4 s, then none for 10 s, which fits the carrier's circuit breaker (inferred). A bare data channel of the browser,
  without ALM, needed 14 s to carry the same 22 kB/s, and at 125 ms no time at all.
- **Ages tell delay from a full queue; the share that expired does not.** At 175 ms the refused copies were 356 to 363 ms old. With an
  uplink of 30 kB/s they were 0.2 to 3.4 s old, and packets were dropped.

## 2. The rules of the trial, written before any candidate ran

**What is compared.** In one session the same five pages send with each lifetime in turn, over each carrier.

- **T, today:** 250 ms, the app's target.
- **L, the app simply chooses its limit:** 1,000 ms, fixed.
- **M, between them:** 500 ms, fixed.
- **S, the rule:** 250 ms, stretched towards 1,000 ms. It is run only where it can still win, as follows.

**Why S comes last.** At any moment S is some lifetime between T and L. If L is best, or as good as M and T, in every case, no rule that
picks between them can beat it, and S has no reason to exist. S is built for the trial only if L is worse than M or T somewhere.

**Measures,** for each segment and each receiver, over the values sent in the judged part:

- **share:** of the values the four others sent, those that reached the player;
- **age held:** the age of the newest value the player holds of another, read every 20 ms, its median. An age above 2 s
  counts as 2 s, so that a player who got nothing has a figure.

Each segment is judged by its worst-off player: the lowest share and the highest age held. Reported and not judged: the
95th percentile, and the share of delivered values older than 250 ms, which is what the short target prevents.

**Smallest gain worth having:** 100 ms of age held, or 10 points of share.

**Harm:** 50 ms of age held or 5 points of share lost, and clear. It is looked for with near players, on a good network, with a
full link and in the 3 s after a route recovers.

**Cases,** five sessions each, the order of the lifetimes rotated from session to session:

| Case        | Links                                                              | Carriers        | Judged                |
| ----------- | ------------------------------------------------------------------ | --------------- | --------------------- |
| far         | all 175 ms                                                         | all three       | gain                  |
| some far    | three at 10 ms, two at 300 ms                                      | all three       | gain; harm to near    |
| good        | all 10 ms                                                          | all three       | harm                  |
| full        | all 10 ms, uplink 30 kB/s, and 150 kB/s; values of 1,500 bytes     | `rtc`, fallback | harm                  |
| full `ws`   | all 10 ms, uplink 15 kB/s; values of 1,500 bytes, not compressible | `ws`            | harm                  |
| recovers    | 175 ms, then 10 ms; and at 10 ms a stall of 1.5 s                  | all three       | harm in the 3 s after |
| larger room | eight players at 60 ms, five values a second                       | `ws`, `rtc`     | gain, by links passed |

A session warms `rtc` up for 20 s before anything is judged. The first 14 s after connecting are not part of the comparison.

**Clear** is section 7 of the plan: for each case and carrier the five differences within a session; their mean is clear
when it is further from zero than 2.78 times their standard deviation divided by the square root of 5. Sessions are not joined over
cases. A difference that is close is reported as not shown. With this many comparisons about one in twenty looks clear by chance.

**What ends it.** If L is nowhere clearly worse than T or M by the size of a harm, the adaptive rule is dropped, and the finding is
that the app's own choice of a longer lifetime does the same. If L is worse somewhere, S is run in every case. S is worth showing
the maintainer only if it beats L there by the smallest gain and is nowhere clearly worse than L by the size of a harm.

**S, as it would run:** every 0.5 s each player tells each other which of its last values arrived, which were refused, and when. A
sender uses 1,000 ms as soon as one player got less than half of the last second's values, unless the ages of the refused copies
spread over more than 100 ms, which is a queue. It returns to the smallest lifetime that covers 1.25 times the oldest age
reported, never below 250 ms, after 5 s in which that holds. The telling is done by the trial's page over the product's own
messages; nothing in the product does it today.

### Changes to the rules, before the runs that count

Two rounds were thrown away on 2026-12-26, because the machine did not keep up with several sessions at once. The first was
stopped unread. Of the second, one session a case, the figures were read: that is how the fault was found. With the server
behind, it passed on only the newest `live` value, as it may, so over `ws` half of the values were never sent on, and none of that
was expiry. The measures, the smallest gain, the harms and what ends the trial are unchanged. What changed:

- Sessions run one at a time.
- A session counts only if 99% of the gaps between a page's sends are at most 1.2 times the interval; otherwise it is run again.
- The larger room has eight players and not ten, with five values a second each, since this machine cannot carry ten pages.

### S is run, and exactly what it does

Written on 2026-12-26, after the 45 sessions of T, M and L and before any session of S that counts. L was clearly worse than T by
more than a harm in one place: after a stall of 1.5 s over `ws`, 8.0 ±6.6 points of share in the 3 s that follow (M against L: 5.7 ±4.8;
with the fallback 6.2 ±4.7). So the rule above calls for S, in every case, and S runs. It is known beforehand that T itself is only 8.0
points better there, while the smallest gain is 10. The bar stays where it was.

What the text of S left open, and how the trial settles it (`tools/live-lifetime/stretch-rule.ts`):

- Ages are measured as the product judges a lifetime: from the sender's latest possible server time to the receiver's.
- "The last second's values" are those whose lifetime ended in the last second before the report.
- A report goes to the room over `ws`, whatever carries the values, lives 2 s, and tells each outcome twice. It is sent only
  while S sends, so that no other lifetime pays for it.
- A queue is told from a delay by the spread of the refused copies' ages. When a queue begins there are one or two refused
  copies and no spread to see, so S does stretch at the start of one. This is a weakness of the rule as written; it is left in.

The sessions of S hold L and S on the same pages, in alternating order; those with a stall hold T as well.

## 3. The clock margin: rules, written before its sessions that count

**What was seen first.** One session a distance, three near players (10 ms each way) and two far ones, `live` for 250 ms, over `ws`. Far
players at 110, 150 and 175 ms refused every value of the near ones, although 98, 98 and 96% of them came within 250 ms of
real time. In the other direction all values were kept. This section repeats that with five sessions and tries another judgement.

**What is compared,** on the same pages, in alternating order:

- **latest, today:** a lifetime starts and is judged at the latest time it can be on the server.
- **middle:** both are read from the middle of the page's clock window. It is a change of the shared browser clock reading, so it
  was made in a throwaway copy only (`tools/live-lifetime/judge-by-middle.patch`) and is not proposed for merging here.

**Cases,** five sessions each, `ws` and `rtc`: far players at 110, 150 and 175 ms each way; everybody at 10 ms; far players with 200 ms up and
20 ms down; and with 20 up and 200 down. In the last two the middle is wrong by half the difference, 90 ms, one way in one and the
other way in the other.

**Measures,** by the machine's one clock, for near to far, far to near and far to far: the share kept, by the receiver who kept
the least; of the values that came in time, the share refused; and how far past its 250 ms the oldest kept value was.

**The change is worth asking the maintainer about** if near to far at 110 and at 150 ms it keeps at least 10 points more, clearly, over `ws`,
and nowhere keeps clearly 5 points less. **Its price is stated and not judged:** the oldest value used past its lifetime, for even
and uneven paths apart. The maintainer weighs that. A session counts by the same limit as in section 2.

## 4. The silence of 10 s over `rtc`: rules, written before its sessions that count

**What was seen first,** in two sessions that began to send right after connecting, 350 ms from player to player: on all ten pages the bytes
not yet sent rose evenly to 64 KiB within 3.7 s and stayed there; 1.2 to 2.1 s later the RTC circuit breaker opened for 10 s. Near players' pages
never held more than 6 KiB and no breaker opened.

**From reading:** a send that finds every next hop's channel full ends `refused`, `congested` (D185), and
`is-rtc-enqueue-breaker-success.ts` counts that as a failed carrier. It exempts `unauthorized`, `unsupported` and, by #606, `capacity`. Nobody
ruled that `congested` counts: the function was last changed on 2026-09-29, and the reason came with #650 on 2026-10-08.
It falls under the function's "another refusal".

**What is compared:** today, and the same with `congested` exempt too (`tools/live-lifetime/exempt-congested.patch`, a throwaway
copy). A breaker outlives a segment, so each session holds one side; sessions of the same number are the pair, and the
side that runs first alternates. Values live 1,000 ms, today's default.

**Cases,** five pairs each: at 350 ms, sending from the first second, 30 s, all of it judged, `rtc` and with the fallback in sessions of
their own; three near players and two far ones (300 ms each way), the same way, `rtc`; an uplink of 30 kB/s with values of 1,500 bytes,
`rtc` and then the fallback, judged from the 12th to the 24th second; and everybody at 10 ms.

**Measures, smallest gain and harm** are those of section 2.

**It is a defect worth repairing alone** if over `rtc` at 350 ms the worst-off player clearly gains 10 points or 100 ms, and no case shows a clear
harm. **A harm is expected** with the fallback at 350 ms: the open breaker sends everything over `ws` for 10 s, where it arrives, while
a channel that is nearly full takes copies that will expire in it. If that is seen, the exemption alone is not the repair.

## 5. Result: the app's own longer lifetime

45 sessions, all within the limit of section 2. Worst-off player; share of the values that arrived, and the difference with its 95%
interval. "Close" is a difference that five sessions do not show.

| Case                   | Carrier  | 250 ms    | 500 ms     | 1,000 ms                                    | 1,000 against 250            |
| ---------------------- | -------- | --------- | ---------- | ------------------------------------------- | ---------------------------- |
| far, 350 ms            | `ws`     | 0%        | 97 to 100% | 100%                                        | +100 points                  |
|                        | `rtc`    | 0%        | 0 to 24%   | 1 to 26%                                    | +11.5 ±11.8, close           |
|                        | fallback | 0%        | 4 to 25%   | 12 to 49%                                   | +31.3 ±21.4                  |
| some far               | `ws`     | 0%        | 0%         | 98 to 100%                                  | +99.5 ±1.1                   |
|                        | `rtc`    | 0%        | 0%         | 23 to 90%                                   | +67.3 ±32.2                  |
|                        | fallback | 0%        | 0%         | **100%, and 8 to 100% in the second batch** | +100 points, not repeated    |
| eight players, 120 ms  | `rtc`    | 14%       | 70 to 96%  | 99 to 100%                                  | +85.5 ±0.7                   |
|                        | `ws`     | 93 to 99% | 100%       | 99 to 100%                                  | +3.0 ±3.7, close             |
| good                   | all      | 100%      | 100%       | 100%                                        | none                         |
| full, 15 kB/s          | `ws`     | 88 to 100 | 99 to 100% | 100%                                        | +6.3 ±7.0, close             |
| full, 150 kB/s         | `rtc`    | 0 to 25%  | 0 to 25%   | 3 to 35%                                    | +5.9 ±4.0                    |
|                        | fallback | 0 to 25%  | 0 to 25%   | 7 to 31%                                    | +7.2 ±2.0                    |
| full, 30 kB/s          | `rtc`    | 0%        | 0%         | 0%                                          | none                         |
|                        | fallback | 12 to 35% | 4 to 51%   | 30 to 53%                                   | +19.0 ±20.6; age -868 ±267   |
| recovers               | `ws`     | 94 to 98% | 93 to 98%  | 95 to 97%                                   | -0.3 ±2.8, close             |
|                        | `rtc`    | 48 to 92% | 22 to 91%  | 0 to 90%                                    | -9.5 ±57.2, says nothing     |
|                        | fallback | 91 to 98% | 86 to 98%  | 91 to 98%                                   | +0.2 ±4.5, close             |
| after a stall of 1.5 s | `ws`     | 97 to 100 | 94 to 100% | 85 to 96%                                   | **-8.0 ±6.6**                |
|                        | `rtc`    | 98 to 99% | 100%       | 89 to 100%                                  | -2.5 ±6.6, close             |
|                        | fallback | 98 to 99% | 100%       | 90 to 100%                                  | -4.9 ±4.6, just below a harm |

- **Near players pay nothing that these sessions show** when far ones are in the room: their share changes by -0.3 ±1.5 points over `ws`, 0 with
  the fallback, and +0.1 ±19.8 over `rtc`, which is too wide to rule a harm out.
- **The fallback's good figure with some players far does not repeat.** On the same links the sessions of section 6 gave 1,000 ms 8, 100, 69, 19 and 100%.
  In the poor ones the values came over `rtc`, too late or never. There the segment began 65 to 75 s after the first one, here 86 to 107 s, so the
  time since connecting is a likely cause (inferred). So over `ws` the longer lifetime repairs the scenario; with the fallback it can, and over `rtc` at 350 ms
  it does not.
- **The one harm is in the 3 s after a stall.** The values lost were never seen by a receiver. Inferred: at 250 ms the values that waited are
  dropped as expired, at 1,000 ms the server works through them and passes on only the newest. The sessions of section 6 show it
  again, smaller: `ws` -5.8 ±6.9, close; fallback -4.7 ±3.8.
- **With the stall itself counted the picture turns.** Over seconds 3 to 7.5 the long lifetime gives +12.4 ±5.4 points over `rtc` and +10.2 ±4.4 with the fallback,
  since values sent during the stall still arrive; `ws` -4.2 ±4.5, close. The second batch agrees (+10.6 ±3.7, +9.7 ±2.8, -2.9 ±5.0). This window was
  chosen after the runs, by the reviewer, so the ruled figure stands beside it.
- **The price: older values are shown.** Of the values delivered at 1,000 ms, those older than 250 ms are all at 350 ms, 70% over `ws` with some players far, 75% over `rtc` with
  eight players, 57 to 97% with the fallback on 30 kB/s, 1 to 8% after a stall over `rtc`, and none on the good network.
- **At 350 ms `rtc` is poor with every lifetime.** A longer lifetime does not repair that; section 9 looks at one cause.

**What the short lifetime buys an app.** One thing: no value older than 250 ms is ever handed to it. It does not make values fresher. By the median, the newest value a player holds was nowhere shown to be older at 1,000 ms than at 250 ms, since `live` keeps only the newest of a stream. After
a stall the 95th percentile can be: with the fallback +28 ±28 ms in the second batch. An app that must
not use an old value can compare the value's own time when it uses it, and still have it to show meanwhile.

## 6. Result: the stretching rule works on the scenario and loses to the fixed lifetime

45 sessions with L and S on the same pages. Four of them missed the limit of section 2 narrowly (98.65 to 98.94%): one of "full `ws`" and three of the larger
room. They were run again and the figures are of the new ones. The first four had been read before that. With them the
larger room's age was +80 ±61 ms, a harm; with the new ones it is just below one. No other verdict changes.

**S does what the maintainer's scenario asks.** At 350 ms over `ws` it stretches after about 1 s and then delivers 98 to 100%, where 250 ms delivers nothing. It adds
nothing for an app that simply sets its limit as the lifetime:

| Case                    | S against a fixed 1,000 ms                                                           |
| ----------------------- | ------------------------------------------------------------------------------------ |
| after a stall, `ws`     | share -6.3 ±6.9, close; age +21.8 ±13.4 ms, clear                                    |
| after a stall, fallback | share +4.0 ±3.4, clear, below the gain of 10                                         |
| full, 15 kB/s, `ws`     | share **-10.2 ±6.5**, clear, a harm                                                  |
| eight players, `ws`     | age +46.2 ±21.1 ms, clear, just below a harm; share -9.3 ±11.2, close                |
| every other case        | no gain of the smallest size shown; `rtc` and the fallback too noisy to rule one out |

S had to be 10 points better after a stall and nowhere clearly worse by 5. It is neither, so it is not worth building.
That bar was out of reach from the start, as section 2 says: 250 ms itself was only 8 points better there. Against 250 ms on the same pages S is 12.2 ±6.6 points worse
after a stall.

**Why, two causes that these sessions do not separate.** The signal is late: it hears of a loss only once a lifetime has run out and a report has come back, about a second later. With the full uplink
the delay rises by some 100 ms for 1.5 s near second 14, whatever the lifetime; the cause was not looked for. A fixed 1,000 ms rides
through it. In three of the five sessions S loses about 90% for 1 to 1.5 s and has stretched when the rise is over; in one it loses 5 to 50% almost throughout, never the half that makes it stretch. After the stall it stretches as the stall ends, and then
has the weakness of the long lifetime too. And S pays for its own reports: on the uplink of 15 kB/s it sends 13.6 to 14.1 kB/s where the fixed lifetime sends 13.0, by the reviewer's
count.

**What this does not cover.** S was tried with one limit, one signal and one speed. It says nothing about:

- **a limit above 1,000 ms.** Where 1,000 ms itself is too short a fixed 1,000 ms fails too, and nothing here was run beyond it;
- **`rtc` at a long distance.** At 350 ms the sessions differ so much (±29 to ±49 points) that a gain of 10 could be hidden;
- **a signal that comes before the loss,** such as ages that rise towards the lifetime. S hears of a loss after it has happened, and most of what it loses, it loses
  in that second. A sender told of the ages in good time could avoid that. It would still have to beat a fixed lifetime whose only measured harm is
  after a stall.

## 7. Which signal would tell a sender

**Today none does.** With five players at 350 ms and 250 ms over `ws` nothing arrives, and all 1,978 sends read `transport-accepted`. No page sent a
NACK in the 45 sessions of section 5. (That none came in from the server was not checked apart.)

| Signal                    | Exists today                        | Tells a `live` sender that values come too late                                                        |
| ------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------ |
| NACK `expired`            | Planned, ended before it is written | Would, for each refused copy: as many messages as copies lost. Not from behind a relay that dropped it |
| Slice 1's estimate        | Yes                                 | No: `live` asks for no receipt, so it has no latency sample                                            |
| RTC heartbeat, every 5 s  | Yes                                 | Only the way to a direct neighbour, and for at most five peers; nothing of a player behind it          |
| Clock sample, every 15 s  | Yes                                 | Only its own way to the server, half of the way over `ws`                                              |
| Report of every value (S) | Trial only                          | Yes, about a second late                                                                               |

**The report's cost,** computed from the measured 632 bytes for 40 values, without the envelope, ten values and two reports a second:

| Players | One report | Reports a player receives a second | Bytes a player receives a second |
| ------- | ---------- | ---------------------------------- | -------------------------------- |
| 5       | 0.6 kB     | 8                                  | 5 kB                             |
| 50      | 6.9 kB     | 98                                 | 0.7 MB                           |
| 200     | 28 kB      | 398                                | 11 MB                            |

So it is out for larger rooms.

### A signal by exception, on paper

**The rule.** For each sender a receiver keeps three figures: when it last kept a value, how many copies it has refused as expired since, and when it last
spoke. When it has kept nothing for 3 s and refused at least three copies, it tells that sender once, and again each 30 s while that lasts. While
values arrive it says nothing.

**The bound.** A receiver sends at most one such message a second, whatever the number of senders, and takes the senders in turn from a random
start. Worst case, everybody loses everybody, computed, with one message of about 940 bytes (an unsigned NACK, built with the product's own code):

| Players | Pairs  | Without the bound, at second 3 | With it: messages in the room a second | A sender hears, on average | Until every pair has spoken | Beside the room's deliveries at 10 values a second |
| ------- | ------ | ------------------------------ | -------------------------------------- | -------------------------- | --------------------------- | -------------------------------------------------- |
| 5       | 20     | 20 messages, 19 kB             | 5, then 0.7                            | 1 a second, 0.9 kB         | 4 s                         | 2.5%                                               |
| 50      | 2,450  | 2,450, 2.3 MB                  | 50                                     | 1 a second, 0.9 kB         | 49 s                        | 0.2%                                               |
| 200     | 39,800 | 39,800, 37 MB                  | 200                                    | 1 a second, 0.9 kB         | 199 s                       | 0.05%                                              |

With random starts about 95% of the senders have heard from somebody 3 s after the first messages. In a large room the count of lost receivers fills up
slowly; that somebody is lost is known at once.

**Replayed on the 45 recorded sessions of section 5** (`tools/live-lifetime/replay-exception-signal.ts`, the rule without the bound):

- Over `ws` each of the 180 pairs that kept nothing would have been reported, at 3.0 to 3.1 s.
- It stays silent with the good network, the stalls of 1.5 s, the full `ws` uplink, and 1,000 ms at any distance over `ws`.
- **Over `rtc` a receiver behind a relay cannot speak.** The relay drops the expired copy, so that receiver sees nothing: at 350 ms and 250 ms, 60 of the
  100 lost pairs. The sender still hears from others: all 25 senders at 350 ms, and all 38 in the room of eight. So over `rtc` the count is a lower
  bound. At 1,000 ms, 16 of the 29 lost pairs would go untold, and 2 of the 15 senders who lost a receiver would hear nothing.
- It also speaks when a full `rtc` channel makes values late for 3 s. That is true, but a longer lifetime does not help there. The refused
  copy's age, `observedAtEpochMs` less the time the value was sent, tells the sender how late it was.

**What the app would be told.** For a `live` channel: which players keep none of its values because they come too late, how old the last refused one was, and
that a player's report has not been renewed for two of its rounds, 60 s or twice the number of senders in seconds, whichever is longer. The app decides what to do.

**Is the NACK `expired` the right carrier?** Its form is: it names one message, the receiver, the origin and the time, and nothing has to be added. The way it is
planned today is not, for four reasons, read in the code and not tried:

- It is planned for each refused copy. That is the flood the rule avoids.
- It is addressed to the neighbour the copy came from, not to the origin, and a relay does not pass an `expired` NACK on (`is-al-relayed-nack-reason.ts`).
- Where a receipt is asked, `expired` ends the message for its sender (`is-al-terminal-nack-reason.ts`). The new use must be for sends without a receipt only.
- The sender's handle has ended as `transport-accepted` by then, so the word has to reach the channel and not the handle.

So: the existing NACK, sent by exception and to the origin over `ws`, rather than a new message. **It must go live only and write no row**, as the
`identity-conflict` NACK does. A control whose target has no socket on the server's instance is otherwise written to an outbox row, and for this one that would
be a new write outside AppInbox, which only the maintainer can approve. The price of live only: with several instances, a sender on another one
hears nothing. Whether the server's path for a client's NACK writes anything else has to be settled before a build.

**"Doomed send"** (plan, section 5.3) should not apply to `live`. It needs the one-way delay to the receivers, which a `live` sender does not have. And one
value goes to many: ending it for a far player takes it from the near ones. If an app's limit is ever built, a send may end early
only when even the limit is too short for every receiver.

## 8. Result: the clock margin

30 sessions, all within the limit. **By the rule of section 3 the other judgement fails, narrowly.** The gain asked for is there many times over, but at 175 ms
one direction loses clearly more than 5 points.

Share kept over `ws` at a lifetime of 250 ms, by the receiver who kept the least:

| Far players     | Near to far, latest (today) | Near to far, middle | Far to near, middle against latest |
| --------------- | --------------------------- | ------------------- | ---------------------------------- |
| 110 ms each way | 0 to 1%                     | 93 to 100%          | -1.5 ±3.0, close                   |
| 150 ms each way | 0%                          | 93 to 99%           | -3.5 ±4.7, close                   |
| 175 ms each way | 0%                          | 83 to 95%           | **-5.1 ±4.2, a harm**              |
| 200 up, 20 down | 0 to 1%                     | 86 to 100%          | -3.9 ±4.9, close                   |
| 20 up, 200 down | 0 to 2%                     | 98 to 100%          | -2.6 ±1.9, clear, small            |
| everybody 10 ms | 100%                        | 100%                | none                               |

- **What the margin costs today.** At 110 to 175 ms the far players refuse nearly all values of the near ones, and 90 to 98% of those that came had come within 250 ms.
- **Over `rtc`** the gain is clear only at 150 ms (+59.4 ±51.6 points) and points the same way elsewhere; the sessions differ much. No clear loss.
- **Players far from each other** gain nothing: their values really are too old.
- **The loss at 175 ms.** In five sessions the near players missed 117 of 2,400 values where today they miss 3. 48 were refused and really older than 250 ms, 6
  were refused in time, and 63 never reached them, which was not looked into.

**Today's judgement does not keep late values out either.** It favours whoever is less certain of the time when sending. The oldest value kept, past its 250 ms:

| Path          | Latest (today) | Middle |
| ------------- | -------------- | ------ |
| even, `ws`    | 129 ms         | 67 ms  |
| even, `rtc`   | 157 ms         | 3 ms   |
| uneven, `ws`  | 137 ms         | 155 ms |
| uneven, `rtc` | 202 ms         | 84 ms  |

With 20 up and 200 down, though, the middle keeps 1,788 of 2,398 near-to-far values that are past their lifetime, by 13 ms in the median and 91 at most;
today's keeps 2. The other way round, with 200 up and 20 down, today's keeps 1,821 of 2,400 far-to-near values past their lifetime and the middle 1,750.

**What the decisions say the latest bound is for.** D1166: "A send's deadline is judged by the latest time it can be on the server, the platform's rule for expiry,
unchanged". D1199: one limit on the uncertainty, "with the lifetime of a message counted from the latest possible server time". The code: "Expiry
decisions use the latest possible server time; unavailable calibration cannot authorize work." So it protects against work that is done after its deadline on a
clock that is behind. None of them speaks of the one-sided loss of short lifetimes.

**`command` and `notification` share it.** One reading of the clock serves all purposes and the check does not see the purpose. The margin can be at most 1 s of
their 30 s. A change of the shared reading would move their deadlines too, and whatever else expires by it; that was not tried. A change for `live` alone would need the purpose
at the check.

## 9. Result: the silence over `rtc`

**The cause is shown,** the reason itself in one session, whose page also recorded how each send ended. At 350 ms, cold, every refusal before the silence is `refused`, `congested` ("Carrier backpressure dropped
the send"), the first at 3.5 s; `circuit-open` follows from 4.8 s on. In a throwaway unit test three `congested` refusals open a breaker that allows two, and it then
refuses a send although the channels have drained. With the exemption the test passes, and in all 25 sessions with it no breaker opened.

**The exemption alone is not the repair.** 50 sessions, all within the limit. Lifetime 1,000 ms, exempt against today:

| Case                            | Carrier  | Share today | Share exempt | Difference                            |
| ------------------------------- | -------- | ----------- | ------------ | ------------------------------------- |
| 350 ms, cold                    | `rtc`    | 2 to 13%    | 17 to 21%    | +12.6 ±4.5                            |
|                                 | fallback | 46 to 76%   | 33 to 39%    | **-22.4 ±15.0**; age **+657 ±428 ms** |
| some far, cold, worst-off (far) | `rtc`    | 39 to 42%   | 39 to 43%    | -1.6 ±2.5, close                      |
| some far, cold, near players    | `rtc`    | 75%         | 91%          | +16.0 ±0.1                            |
| full, 30 kB/s                   | `rtc`    | 0 to 1%     | 0 to 1%      | -0.5 ±0.5, close                      |
|                                 | fallback | 35 to 56%   | 29 to 38%    | **-13.5 ±9.7**; age **+181 ±137 ms**  |
| good                            | both     | 100%        | 100%         | none                                  |

- **Over `rtc` alone the open breaker only does harm.** For 10 s nobody gets anything. It also silences a far player towards near ones, and that is the
  16 points of the near players.
- **With the fallback it helps by accident.** In those 10 s everything goes over `ws` and 99 to 100% arrives. Without it the hand-over ends once the channel is a
  little below its limit of 64 KiB: from second 6 on fewer and fewer arrive over `ws`, and over `rtc` only 21% at first and 44% by second 18, since a nearly full channel accepts copies that expire
  while they wait in it. The harm is in the first 15 s after connecting: -43.5 ±2.4 points there, -3.3 ±31.6 in the 15 s after.
- **For the switch trial (D1378):** with the fallback the open breaker already is an accidental switch to the server, and while it lasted at 350 ms 99 to
  100% arrived. That is evidence for D1378 from sessions made for another question. That trial's session reports the same in AR Eye Hunter at 1 Mbit/s: in three of five runs a stretch of 9 to
  11 s with all `live` over `ws`, inferred from its length. It also found that the breaker does not open while `command` messages get through between, and the sessions here
  sent `live` alone.
- So `congested` was left counting by nobody's decision, and yet something now rests on it.

**Candidates, named and not built:**

1. **The exemption for sends that have no other carrier.** Where there is a fallback, the breaker stays as it is. Each half is measured above, but
   not both in one page: the breaker belongs to the session and both kinds of send share it.
2. **A lower limit of unsent bytes for `live`, together with the exemption.** It goes to the cause, the copies accepted into a channel that cannot carry them in
   time. Not tried here; the plan has a first trial of the same idea.
3. **What a full uplink does with the fallback in general** is the switch trial's question (D1378), and it should be settled before 1 or 2.

## 10. A proposal for the app, not built

Two questions, and they can be answered apart. The sentence proposed for the API reference:

> Set a `live` channel's `ttlMs` to the greatest age at which a value is still worth showing, and leave it at the default 1,000 ms unless an older
> value would do harm: with 350 ms between players over `ws`, 250 ms delivered nothing and 1,000 ms everything. Over `rtc` at that distance no lifetime helps enough.

**What should an app set?** The longest age at which a value is still worth having, not the age it hopes for. Today's default, 1,000 ms, already is
that for motion, and no app in this repository sets less for `live`: Dropworks and AR Eye Hunter's relayed poses state 1,000 ms. So the
recommendation is to change no default and to say this in the guide, with the figures of section 5.

That leaves one gap open: an app that does set 250 ms gets nothing at 350 ms, and is not told. Only shape 2 below closes it.

**Should ALM ever stretch it?** By section 6, not by this rule. If the maintainer still wants an app to state a limit, these are the shapes:

| Shape                                              | An app writes                                                          | For                                                     | Against                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------- |
| **1. Nothing new (recommended)**                   | `ttlMs: 1000`                                                          | Nothing to learn, to test or to explain                 | An app that chose too short a lifetime is not told            |
| **2. Shape 1, and the sender is told** (section 7) | `ttlMs: 250`, and listens for "these players keep none of your values" | The scenario becomes visible; the app decides           | To be tried first; new public surface                         |
| **3. A second figure**                             | `ttlMs: 250, ttlLimitMs: 1000`                                         | Small                                                   | One more name for each further figure; needs a signal as well |
| **4. A bounds object**                             | `adapt: { ttlMs: { limit: 1000 } }`                                    | Other figures of the plan could use it later (ruling 1) | A frame for figures that do not exist; needs a signal as well |

In 3 and 4 an app would read the lifetime in effect from the send's handle, which already holds the message's `expiresAtMs`, and for a channel
from a diagnostic read beside `rallar.messages.readLinkEstimateDiagnostics()`.

## 11. How far the result reaches

- **Measured:** five and eight players, up to 350 ms from player to player, layouts of up to three links, ten or five values a second, one
  machine, simulated links, Chromium. The product is `main` at 49f0f466.
- **Follows by reading, not measured:** over `ws` the way is always two legs, so room size adds none. Over `rtc` each link adds its delay, so
  in a room of 200 a lifetime that is enough for a neighbour can be too short further out. With eight players at 120 ms a link, direct neighbours got
  everything at 250 ms and most relayed players nothing; at 1,000 ms the slowest pair took 554 ms in the median, and the slowest single value 816 ms.
- **Not known:** rooms of 50 and more, real networks, and whether 1,000 ms is enough for the deepest layout there.

**What the design leaves open.**

- The second run that the plan's section 7 asks for where a figure is close was left out for time. No verdict hangs on a close figure. "Close" here
  means not shown.
- The limit on the gaps between sends was applied to all pages of a session together. Page by page, 64 of the 170 sessions had one below 99%, the worst at 96.9%.
- The order of the segments rotates and is not balanced over five sessions, and `rtc` carries its state from one segment to the next. The time since connecting is not
  controlled.
- The good network, the stall and the full `rtc` uplinks warmed `rtc` up for 5 s and not for the 20 s that section 2 states.

**How it was checked.** A reviewer who had not made the trial recomputed sections 5, 6, 8 and 9 and the costs of section 7 from the raw files with code of their own. The figures agreed but for
small ones, corrected above, and several explanations were narrowed. Not checked again: section 1. The raw files, 0.5 GB, are not in the
repository. Each session's figures are: [sections 5, 6 and 9](alm-live-lifetime-sessions.csv), of the worst-off player but for the share older than 250 ms, which is over all delivered
values; and [section 8](alm-live-lifetime-clock-sessions.csv).
