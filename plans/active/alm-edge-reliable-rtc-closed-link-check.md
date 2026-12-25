# Does a closed link defeat a resend in a real mesh room?

A check for [the plan](alm-edge-reliable-rtc.md), item 4 of its slice 2, ordered in
[D1372](../../docs/decisions/alm/d962-onwards.md#d1372). Under D1370 an RTC room send without a receipt to fewer than
half of the room takes one shortest path to each recipient.

## Conclusions

1. **Yes, the dead end is real in a browser room.** In a mesh of 16 pages with one badly placed link closed, the watched pair lost its
   messages for as long as the link stayed closed, in 15 of 15 runs: about 50 s of 50 s, and 180 s of 180 s in two longer runs. The runs ended the closure, not the platform. Sending
   again after 2, 4 and 6 s did not help while it was closed.
2. **Nothing in the platform ends it.** Both ends notice within half a second and report the link after 1.5 and 5 s, but the server does not plan a mesh
   anew for one dead link ([D1324](../../docs/decisions/alm/d962-onwards.md#d1324)). The dead end ends when the link comes back. A new layout for
   another reason, such as a join, ends it only by luck.
3. **It hurts the new design, but not by losing messages.** Data to the whole room goes every way and arrived. The **confirmation** goes to one page, on one path, and dies.
   So `ends-only` told 46 of 400 messages `failed` although everyone had them. `today` told none.
4. **A link that dies in silence is worse for about 7 s**: until the browser notices, every copy sent into it is gone. There `ends-only` lost 1 pair for good, because all
   its resends fell inside that time, and `today` lost 9.
5. **The cause is a wrong guess in the routing rule, for most dead ends.** The copy does find its way around the closed link and reaches a page with an open way
   to the recipient. That page wrongly takes the copy for one on its normal path, and leaves the recipient to a page that the
   copy will never reach. That is 77 % of the dead ends. In the other 23 % the only way left leads back.
6. **AR Eye Hunter's director can lose a relayed player for as long as the link is down**, with no upper limit, when that player's path meets a dead end.

How often a link is bad: over the 38 different meshes of the runs without joins and leaves, 342 of 1,102 links (31 %) leave at least one pair without a way when closed. One
closed link cuts 0.38 % of all pairs, about one of 264, and 5.2 % of the pairs whose path uses it. The runs above used the worst link of each room on purpose. How often links close
in real networks was not measured.

## Which links can be closed, and for how long

From the code. "Noticed" means that a page stops sending over the link.

| Kind                                  | Noticed                                | What the platform does                                                                | How long it lasts                                                                                                                                                                      |
| ------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Closed, both ends told                | At once (6 to 482 ms in the runs)      | Dials again at once, and reports the link after 1.5 s at one end and 5 s at the other | Until a new dial succeeds: 50 to 330 ms after the way was free, in the runs; 4 s in the median and 49 s at most in the runs of [D1321](../../docs/decisions/alm/d962-onwards.md#d1321) |
| Closed at one end only                | Within about 1 s                       | That end closes its side too, and both dial again                                     | As above                                                                                                                                                                               |
| Open, but every packet vanishes       | 6.0 to 7.6 s, when the browser says so | Restarts the connection, and reports the link after 18 to 30 s                        | Until packets pass again                                                                                                                                                               |
| Never opens: two pages cannot connect | It is never counted as open            | Six dials in 180 s, a pause of 30 s, and so on. Reports it after 10 s                 | **As long as the layout names the link**, so possibly for the whole session                                                                                                            |

- **What the server does with a report depends on the layout.** A tree is planned anew around the link
  ([D1225](../../docs/decisions/alm/d962-onwards.md#d1225)). A mesh is not, unless the reports show that players can no longer all reach each other. So
  the hope in the order for this check, that a new layout soon goes around the link, does not hold for a mesh.
- A guest cannot report. A link between two guests is not reported at all.
- The page's own heartbeat only writes a log line. It closes nothing.
- In 2 of the 15 silent runs an end took the dead link for open again for 5 to 6 s, while the browser was restarting it. No frame passed. Whether the platform or the trial's way of holding the link causes this is not known.

## What the runs show

41 runs, all valid: no frame crossed a closed link, and the machine was 51 to 78 % busy. The ends of the silent link refused 3, 2, 2 and 1 sends for a full queue in four of the five `ends-only` runs of B. Without the exception written before, those four rounds would be void. The criteria are those below, written before.

| Criterion (set A)                                      | Result                                              | Verdict   |
| ------------------------------------------------------ | --------------------------------------------------- | --------- |
| Dead end in at least 4 of 5 rounds                     | 5 of 5, in every arm                                | **Real**  |
| Median of the longest outage over 8 s                  | 50.0 s, the whole closure                           | **Lasts** |
| `ends-only` tells more false `failed` in 4 of 5 rounds | 13, 0, 8, 4 and 21 against 0 each: 4 of 5, just met | **Hurts** |

The lost copies of A never crossed the link. In 2 of 15 runs they stopped at its end, and in 13 at a page further along the way around it, which the wording of the
criterion ("before the closed link") did not foresee. "Hurts" rests on the false `failed` alone: with one round fewer it would have failed. No arm of A lost data.

The probe, a message every 100 ms to one page, as the position relay sends it:

| Set                                     | Longest outage, each run in seconds                   | Lost with all three repeats |
| --------------------------------------- | ----------------------------------------------------- | --------------------------- |
| A, closed 50 s, worst link (15 runs)    | 49.2 to 50.2 in all 15                                | 6,397 of 7,271 lost copies  |
| B, silent 50 s, busiest link (15 runs)  | 6.1 to 7.5 in 11 runs, then another way. 50 in 4 runs | In every run                |
| C, as A, with joins and leaves (9 runs) | 1.3, 6.3, 13.9, 14.0, 14.2, 30.5, 32.0, 44.9, 50.1    | In 8 of 9 runs              |
| D, closed 180 s (2 runs)                | 180.0 and 180.1                                       | 3,461 of 3,581 lost copies  |

In A and D the copies whose repeats got through are those of the last 6 s, repeated after the link was back.

The room's own messages, one a page every 10 s, sent while the link was closed:

| Set | Arm              | Messages | Pairs | Missed | Told `failed` | Of those, everyone had it |
| --- | ---------------- | -------- | ----- | ------ | ------------- | ------------------------- |
| A   | `today`          | 400      | 6,000 | 0      | 0             | 0                         |
| A   | `today-fallback` | 400      | 6,000 | 0      | 0             | 0                         |
| A   | `ends-only`      | 400      | 6,000 | 0      | 46            | 46                        |
| B   | `today`          | 401      | 6,015 | 9      | 9             | 0                         |
| B   | `today-fallback` | 401      | 6,015 | 0      | 0             | 0                         |
| B   | `ends-only`      | 401      | 6,015 | 1      | 13            | 12                        |
| C   | `today`          | 223      | 3,068 | 5      | 13            | 0                         |
| C   | `today-fallback` | 219      | 3,017 | 0      | 15            | 6                         |
| C   | `ends-only`      | 220      | 3,023 | 0      | 22            | 17                        |
| D   | `ends-only`      | 576      | 8,640 | 0      | 70            | 70                        |

- Repair time, median and 95th percentile in ms: in A 582 and 844 for `today`, 778 and 1,058 for `ends-only`. In B 665 and 1,023 against 731 and 4,201.
- One round of A had no false `failed` although the dead end was there. Pages whose messages fall within 250 ms are confirmed together, and a
  confirmation to several pages takes several paths. So the count depends on who sends at the same time, not only on the link.
- `today` lost its 9 pairs of B all in the first 7.1 s, before the browser noticed. The lost pair of `ends-only` was sent 1.0 s after the closing. The page's
  last resend, at 6 s, was still before 7.3 s, when it noticed, and that page was refused two sends because its queue was full.
- Of the 17 false `failed` of `ends-only` in C, 12 had a recipient who left before the end, so they do not count against the closed link. Nor do the 6 of `today-fallback`, which all had one.
- In C the layout changed 8 times while the link was closed, and every one of these layouts still named it. A changed layout moved the path of the probe in most
  runs, and not always at once.

## The cause, traced hop by hop

Round 204 of set A, `ends-only`. The link p12 to p16 is closed. p16 sends a message to the room 5.91 s after the closing. p1 has it 40 ms
later and must confirm it to p16. Normal path: p1 > p12 > p16.

| Time after the closing | Confirmation from p1 to p16                        |
| ---------------------- | -------------------------------------------------- |
| 6.21 s                 | p1 > p12 > p3 > p10 > p13, and no page sends it on |
| 10.24 s                | the same                                           |
| 12.19 s                | the same                                           |
| 13.91 s                | p16 tells its application `failed`, missing p1     |

p12 knows that its link is closed and sends the copy around. That works: **p13 has an open link to p16**. But p13 does not send it.
All of p16's messages of the next 30 s failed in the same way, and the first one after 45.9 s was confirmed when the link was back.

Why p13 stops, in `resolve-al-audience-path-peer-ids.ts`: a page on the normal path serves only the recipients behind it, and leaves the others to the page responsible
for them. A copy that left the normal path is carried on to everyone it has not visited. To tell the two apart, `hasLeftTree` compares the visited
pages with the tree of shortest paths. p13 got the copy from p10, which is also its predecessor in p1's tree. The other visited pages, p12 and p3, are neighbours of p1, and
the check takes those for pages to which p1 sent its own copies. So p13 concludes that the copy never left the tree and that p12 serves p16. But p1 sends a message to one page only
along that one path. **p13 is not on it, so the copy can only have come by a detour.**

The same function over all 38 meshes, each link closed in turn (264,480 cases): 1,004 dead ends. In 778 the last page had an open way ahead that visits no page
twice, and in 226 it had none.

In the runs, the missing confirmations of A and D are those of the pairs that the function predicts, except for 5 of 213 in round 204, where a confirmation to several pages
stopped in the same way. The pages where the probe's copies stopped are also the predicted ones.

## AR Eye Hunter's position relay

A player with an open direct link to the director uses it. The relay (`arena-pose-relay.ts`) serves the others, one position every 100 ms to the director alone, on
one path, without a receipt. A full room is a mesh of 16, where few pairs have a direct link. The probe has the relay's form, so its figures apply:

| What happened to a link on the player's path                 | The director loses the player's positions for                                                              |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Closed or silent, another way is found                       | About 0.5 s at most when closed (until it is noticed, not measured with the probe), 6 to 7.5 s when silent |
| Closed or silent, a dead end                                 | **As long as the link is down**: 50 s of 50 s and 180 s of 180 s, no limit found                           |
| Two pages that can never connect, and a dead end behind them | Until the layout drops that link, possibly the whole match                                                 |

The director leaves a player out of its frames after 1 s without a position. The next position repairs it, so only the time of the outage is lost, not a state.
The chance is small for each link: one closed link, any one, gives a room of 16 about 6 % that one player is cut off this way (15 players times 0.38 %). A silent link stops the
positions of about one player (15 times 7.3 %) for 7 s. The game itself was not run.

## Ways out

Way 1 has been built since, in a slightly wider form ([D1370](../../docs/decisions/alm/d962-onwards.md#d1370)). The figures of this page are from before it.

| Way                                                                                                                                                          | Heals                                                                                                      | Cost                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Correct the guess**: a page that is on no recipient's normal path knows that the copy came by a detour, and a visited page on no such path shows it too | 778 of the 1,004 dead ends for one recipient, for the pose relay as well. Only 12 of 341 for sends to four | Two conditions in one function, nothing on the wire. The same number of frames in a room with all links open, and 0.2 % more with one closed. No pair that arrived is lost. Calculated only, and not while two layouts overlap |
| **2. A resend, and the confirmation of a repeated message, go every way**                                                                                    | All 1,004, once the ends know that the link is closed                                                      | About 30 link crossings instead of 2 for each repeat, and none without a repeat. Needs a mark that says "this one goes every way". Does nothing for the pose relay                                                             |
| **3. The server plans a mesh around a reported link**                                                                                                        | Every dead end, and only this helps when two pages can never connect                                       | A new layout for each report, after 1.5 to 5 s, or about 19 s for a silent link. Changes D1324's rule. Not between two guests                                                                                                  |
| **4. The WebSocket for the missing recipients**                                                                                                              | All, where the application allows it                                                                       | Server work for each repeat, and the per-recipient fallback plan first. The pose relay may not use it                                                                                                                          |
| **5. A page with no way ahead hands the copy back**                                                                                                          | The 226 that the first way leaves, by its idea                                                             | A new rule on the wire. Not calculated                                                                                                                                                                                         |

**Advice:** 1 and 2 together. The first is small, helps today's code and the pose relay, and makes repeats rare. The second gives the new design what item 4 of the
plan asks for. The second alone is enough for the plan, the first alone is not.

**One more finding for the ledger:** its last resend goes out at 6 s, and a silent link is noticed after 6.0 to 7.6 s. Going every way does not
cover that either, because the page in front of the silent link marks the other one as served: 1.0 % of the pairs would still be missed, mostly those between the link's own ends. A last resend after
about 8 s would cover it.

## Checked by a second pair of eyes

A sub-agent that was not told the conclusions computed the figures again from the stored runs with its own code: the closure, the probe, the messages, the trace of round 204, and the
calculation over the meshes with way 1. All agree. Its review of the trial found nothing that changes a figure. What it proved was corrected, test first where it decides a figure: a frame over the closed
link now voids the run, the refusals for a full queue are printed, an earlier probe cannot hide a loss, and the trace reads the layout from a page that stayed. Judged again, all 41 runs give the same figures.

## Not checked

- **How often links close in real networks**, and how many pairs of pages can never connect. All pages ran on one machine.
- A link closed at one end only, and two pages that can never connect, were read from the code, not run.
- A page that hangs while its connection stays up. It would swallow what it should pass on, and the browser would not notice.
- Rooms of 17 and more in a browser. In calculated meshes of 18 and 20 pages the shares of bad links were alike (36 and 30 %).
- Resends of data to one recipient, apart from the one lost pair, and own sends to a few recipients. The probe stands for them.
- Two links closed at once, other ways to choose the link, and the way out 1 while two layouts overlap.
- 5 rounds are few. "Real" and "lasts" hold in every run. "Hurts" was just met, and its size depends on who sends when. C and D are hints.

## Written before the counted runs

Seen already, in three short trial runs that do not count (seeds 1,901 and 1,902): a dead end did occur, in the runs and for the
pairs that the routing rule predicts, and a mesh kept its layout. So the criteria below are not blind to the direction,
only to the size and to how regular it is.

**Room.** 16 pages, the server's default mesh, one message a page every 10 s, 90 s of sending, the pages read 32 s after. One link
of the accepted layout is closed 15 s or more after the start for 50 s, and nothing else is disturbed. Machine: 4 cores, nothing else
running. The arms of a round share a seed, and their order turns.

**Which link.** The layout and the platform's own rule for the next hop are used to compute what each closed link would do.
`dead-end` takes the link that leaves most pairs without a way although both its ends know that it is closed. So those runs show what a
bad link does, not how often a link is bad. `busiest` takes the link that most single paths cross. How often a link is bad is
calculated from every layout that the runs record.

**How it is closed.** `closed`: one page ends the connection as the platform does, the other hears of it, and no new one can come up because
the browsers do not learn each other's address. `silent`: every packet between the two pages is dropped (`iptables`), and no new
connection can come up.

**Probe.** One page sends another one a message every 100 ms, without a receipt, to live 1 s, to that recipient alone: the form of
AR Eye Hunter's position relay. The pair is one whose path uses the link, and where possible neither is an end of the link.

| Set | Fault, link            | Joins and leaves | Rounds, seeds | Arms                                   |
| --- | ---------------------- | ---------------- | ------------- | -------------------------------------- |
| A   | `closed`, `dead-end`   | none             | 5, 200 to 204 | `today`, `today-fallback`, `ends-only` |
| B   | `silent`, `busiest`    | none             | 5, 210 to 214 | the same                               |
| C   | `closed`, `dead-end`   | every 6.5 s      | 3, 220 to 222 | the same                               |
| D   | `closed`, 180 s closed | none             | 2, 230, 231   | `ends-only`                            |

**A run is valid** when no frame came over the link from 0.5 s after it was closed until it was released. A round is void when a page had a
rate or congestion refusal or the machine was more than 90 % busy. One exception: a congestion refusal at an end of the closed link
does not void a round, because a dead link fills that page's queue. It is reported.

**What counts, by set A:**

- **The dead end is real** when in at least 4 of 5 rounds the probe lost copies of which the copies 2, 4 and 6 s later, the times of
  the ledger's resends, were lost too, and the frame record shows that they stopped at a page before the closed link.
  It is **not real** when that happens in at most 1 round. Otherwise it is open.
- **It lasts** when the median of the probe's longest outage is more than 8 s, the time after which a message is given up. It is **short**
  when that median is under 2 s, before the first resend.
- **It hurts the new design** when `ends-only` tells more messages `failed` that every recipient had, among those sent while the link was
  closed, than `today` does, in at least 4 of 5 rounds, or misses more pairs.

Set B gives the same figures for a link that dies in silence, set C shows whether a new layout ends the dead end, and set D how long it lasts
when nobody comes to help. With 5 rounds the smallest possible one-sided p is 1 in 32, so sizes are rough and C and D are hints.
