# A live lifetime that stretches to a limit the app sets: the trial

The trial of D1383, for the [Adaptive ALM plan](../../plans/active/alm-adaptiveness.md). It changes nothing in the product.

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
