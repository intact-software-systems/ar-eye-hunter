# Sending less when every route is bad: a trial

A trial for [Adaptive ALM](../../plans/active/alm-adaptiveness.md) (D1379). It asks whether a room stays alive longer, and
whether important messages arrive better, if ALM sends less, least important first, when every route of a player is bad at
once. The maintainer, 2026-12-26: "yes, start the trial of steps 2 and 3". The steps as named to the maintainer:
"2. sent less when every route is bad, dropping the least important messages first; 3. protected the traffic that keeps a room
online, whatever else has to wait."

**Nothing here goes into the product.** The rules are switches in a throwaway copy. If the trial shows no clear gain, the plan
needs a smaller promise.

## The answer

Measured on one machine, narrow paths without loss, one weak player, rooms of 3 (judged) and 8. Figures and their spread are under "Results so far".

- **Step 2, sending less: yes in a room of 3, but not by sending less alone.** Refusing `live` alone won nothing. Together with a later resend (R), and over `ws` and with fallback a limit
  at the server (S), the weak player's `command`s in time rose from 43 to 50 % to 89 to 92 % over `ws`, from 36 to 50 % to 92 to 100 % with fallback, and over `rtc` (R with L) from 75 to 78 % to 90 to 95 %.
- **Step 3, staying online: yes with the server's part, and not completely.** Connected 58 to 77 % of the bad time became 86 to 89 % over `ws`, and 58 to 73 % became 91 to 100 % with fallback. The connection
  was still lost once in every run over `ws`, and in 2 of 5 with fallback, against 5 of 5 today. Over `rtc` alone it was never lost, so there is nothing to gain.
- **It is not free.** Over `ws` without the server's part `notification`s fall from 42 to 50 % to 27 to 29 %. On "too much" over `rtc` the healthy players' `live` falls from 94 to 99 % to 31 to 39 %.
- **In a room of 8 over `rtc` it is the wrong first step.** There one weak player takes most of the `live` from the healthy ones on unchanged code, and sending less does not
  help that. Two causes were found: the weak player's full lane slows its neighbours' own sending, and the weak player passes messages on for others. A small repair of the lane (P+R) removes most of the first. A mesh from 5 players
  removes the second, but does not pass the rule for a healthy room and costs 1.6 times the bytes.
- **The smaller promise that these figures carry:** under a full link ALM can keep `command`s flowing and the player online for longer; it cannot promise that nobody is disconnected, nor `live` to and from the weak player (0 to 7 % in time, 11 to 16 % at best).

**Browser alone, and with the server.** The plan has no ruling for a part at the server (section 5.5), so the two are kept apart. Room of 3, judged:

| Carrier  | Measure of the weak player | Today      | Browser alone (R + O) | With the server (R + O + S) | Healthy `live`, all three |
| -------- | -------------------------- | ---------- | --------------------- | --------------------------- | ------------------------- |
| `ws`     | `command`s in time         | 43 to 50 % | 60 to 67 %            | 89 to 92 %                  | 100 %                     |
| `ws`     | Connected                  | 58 to 77 % | 67 to 79 %            | 86 to 89 %                  |                           |
| `ws`     | `notification`s in time    | 42 to 50 % | **27 to 29 %**        | 47 to 49 %                  |                           |
| Fallback | `command`s in time         | 36 to 50 % | 89 to 93 %            | 92 to 100 %                 | 100 %                     |
| Fallback | Connected                  | 58 to 73 % | 80 to 91 %            | 91 to 100 %                 |                           |
| Fallback | `notification`s in time    | 36 to 51 % | 78 to 79 %            | 77 to 86 %                  |                           |

The server keeps only the newest `live` of a sender already, but in its own backlog. It does not look at how full a player's connection is; that is what S adds.

### What would still be needed to keep the connection

- Every loss in the judged runs had one reason: no good clock answer in time. The page ends its connection when it no longer knows the server's time to within 1 s (D1199). That limit protects the meaning of a message's
  lifetime: without it a page would deliver as fresh what is too old. It is not to be raised for this.
- The answer waits in the same full download as everything else. S shortens that queue only as far as the server sees it: what the operating system holds is not counted. K, a smaller send buffer in the system, did no better in its screening.
- What was not tried: the clock answer ahead of other traffic. On one WebSocket nothing can overtake, so it needs a path of its own.

### What R costs, and two forms of it

R waits 10 s for a receipt and not 2 s. **Where a copy really is lost, R repairs it later: after 10 s and not 2 s.** These paths lose nothing, so that price is not measured, and R is
not shown to be good for a network that loses packets. Two runs would show it: `rtc` on "poor" of the severe profile, which loses packets, and a `ws` server that refuses sends as `overloaded`.
D262 found no gain for an adaptive retry before. Read from the code, not run:

| Form over `ws`                                                                  | What it does well                                                                           | What it can break                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) The timeout follows the measured time to a receipt (section 5.3, first row) | Works for every carrier; stays at 2 s on a good path                                        | It needs a sample to rise, and a resent send gives none: past 2 s it learns nothing (open question 10). It needs a floor, a ceiling and a state                                                                                                                                                                 |
| (b) No second copy into the same socket while the first is unanswered on it     | Needs no estimate and no figure. A WebSocket keeps order and loses nothing while it is open | **Refusal:** `overloaded` is an answer, and the send must still be offered again; today only the timer does that. **Reconnect and server restart:** the socket is new, so the copy must go again at once or by the timer. **A frame the server took and never answered** on an open socket would never go again |

(b) is the plainer one for `ws` and says nothing for `rtc`. Neither was built.

### What each way adds

Counted in the throwaway copy, tests not included.

| Way               | Lines         | Constants                        | State                                                            |
| ----------------- | ------------- | -------------------------------- | ---------------------------------------------------------------- |
| R                 | none          | one figure changes (2 s to 10 s) | none                                                             |
| L                 | about 5       | 8 KiB                            | none                                                             |
| O                 | about 30      | 500 ms and 1,500 ms              | the send time of each unanswered `command` and `notification`    |
| S                 | about 5       | 8 KiB                            | none; a product form must read the purpose, not search the frame |
| Lane repair (P+R) | 41, 7 removed | 20 ms                            | when each full channel was last tried                            |
| Mesh from 5       | one setting   | 16 to 5                          | none                                                             |

### Larger rooms, calculated and not run

The judged mix, everybody sends: 8 `live` of 2,600 bytes, one `notification` and one `command` of 600 bytes a second. The weak player takes 20 kB/s.

| Players | For the weak player, all messages | Without any `live` | Share of its path without `live` |
| ------- | --------------------------------- | ------------------ | -------------------------------- |
| 3       | 44 kB/s                           | 2.4 kB/s           | 12 %                             |
| 8       | 154 kB/s                          | 8.4 kB/s           | 42 %                             |
| 50      | 1,078 kB/s                        | 59 kB/s            | **294 %**                        |
| 200     | 4,378 kB/s                        | 239 kB/s           | **1,194 %**                      |

- **Past about 17 sending players dropping `live` is not enough** on such a path: the rest alone fills it, before receipts. A large room needs fewer senders, smaller messages or a smaller audience.
- What waits for the weak player is bounded whatever the room: up to 256 KiB in the page's WebSocket (13 s of its path) and up to 64 KiB for each `rtc` neighbour, at most five (16 s together).
- O looks at the oldest unanswered send once for each message over `ws`, whatever the size of the room. It holds one entry for each `command` and `notification` that waits, about 60 here (two a second, 30 s). S reads one number for each copy.
- **Rooms covered:** 3 (judged), 8 (three to five runs a case). 30 only without browsers. Nothing is shown for 50 to 200.

### Follow-ups, not started

- Slice 1 keeps the share of resends for each carrier, not for each peer; its latency over `rtc` is for each peer. A rule for one weak peer needs the first for each peer too.
- The election of a director assumes 150 ms where no round-trip time is known (`packages/shared-web/game/director/election.ts`).
- The two repairs of the measuring stay out: at 8 players no combination was clearly better than today.

## The rules of the comparison

Written and committed after the harm was measured on unchanged `main` and before any run of a rule. A later change is dated
and says why.

### The ways compared

Limits are bytes unsent in ALM's channel to a peer, or in the page's WebSocket.

| Name | What it does                                                                                                                              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| A    | Today: `live` is refused at 64 KiB unsent over `rtc` and 256 KiB over `ws`; everything else waits there                                   |
| N    | `live` only while nothing is unsent. Its next value takes the place of the one refused, so this is "`live` replaces its own unsent value" |
| L    | `live` only below 8 KiB                                                                                                                   |
| T    | In order: `live` below 8 KiB, `notification` below 24 KiB, `command` as today                                                             |
| Q    | A smaller queue for all, without an order: everything below 16 KiB                                                                        |
| E    | By slice 1's link estimate: `live` refused from 300 ms of receipt latency, `notification` from 1,500 ms                                   |
| S    | At the server: a `live` copy is not written to a player's WebSocket that holds 8 KiB unsent. Alone, and with the best rule of the browser |

- A refused send ends `rejected` with `congested`, today's typed value. None is dropped silently by the browser. S drops a copy
  without telling its sender; `live` asks no receipt today, so its sender learns no more about one that arrives expired.
- E reads the mean latency. A send resent after 2 s gives no sample, so where more than half are resent it reads as 2 s.
- S acts at the server, where the plan rules nothing adaptive yet (section 5.5). It is a fixed limit and a trial.

### What decides

- **Step 2, sending less.** Named measure: the share of the `command` copies to and from the weak player, due in the bad time,
  that arrive within their 30 s. A command the page could not offer because it was disconnected counts as due.
  Smallest gain worth having: **10 percentage points** over A.
- **Step 3, keeping the room online.** Named measure: the share of the bad time in which the weak player is connected.
  Smallest gain worth having: **10 percentage points**.
- Deciding places: `ws`, `rtc` and `rtc` with fallback, each judged alone. None decides for the others.
- **Watched:** the share of `notification` and `live` that arrive in time; commands reported failed that everyone had; the
  time until both `live` and `command` arrive again after the network is good; what the two healthy players receive from each
  other; the uplink's use.
- **Harm on a good network:** `live` arrives less by more than 1 point or is older at the median by more than 20 ms; a command
  is lost; a connection is lost; or more than 1 % of the `live` sends are refused.
- **A step is dropped** where no way passes its gain clearly, or where every way that does harms the good network.
- **The simplest wins.** E is taken over a fixed limit, and T over L or N, only if it is clearly better by 5 points of the named
  measure somewhere, and nowhere clearly worse by 5. For T and E against L the place is also "important too much" below.

### Conditions

One player of three is weak: everything it sends and receives, peer connections, WebSocket and HTTP, passes one queue in each
direction. All three send. Messages are 1,400 bytes of random letters.

| Condition          | The weak player's path, each direction          | Each player sends a second                    | Ways               |
| ------------------ | ----------------------------------------------- | --------------------------------------------- | ------------------ |
| Too much           | 160 kbit/s, 1 s of queue, for 120 s, then free  | 8 `live`, 2 `notification`, 2 `command`       | all, then the best |
| Important too much | the same                                        | 8 `live`, 8 `notification`, 2 `command`       | A, L, T, E         |
| Short queue        | the same with 300 ms of queue                   | as "too much"                                 | A, the best        |
| Good               | no limit, 60 s                                  | as "too much"                                 | A, the best, E     |
| Overloaded page    | no limit; one page's processor slowed six times | as "too much"                                 | A, the best, E     |
| Larger room        | 160 kbit/s for one player                       | set so that the weak path is as full as above | A, the best        |

### Runs

1. **Screening:** one run of each way on "too much". It only picks which ways go on, and none of its runs is counted after.
2. **Judging:** A, the best fixed way and E, five new runs of each for each carrier on "too much", in blocks of one run of
   each way; the order turns by one place from block to block. Other conditions get three blocks and are read as a range, not
   judged, except harm, which counts whenever it shows.
3. A difference is **clear** when the mean of the five differences, block by block, is further from zero than 2.78 times their
   standard deviation divided by the square root of 5 (D1347). There is no second look.
4. A run is void only when a peer link was missing before the network turned bad, a page crashed, or the machine was more than
   90 % busy. Void runs are listed and run again.

**Deviations from section 7 of the plan.**

- Not the severe profile's relays, but a network of its own in the operating system for each player. The relays limit each
  connection by itself, so a player's routes would not share one full path, and they hold up to 256 KiB themselves, which hides
  a lower limit on `ws` from the browser.
- This kernel cannot add delay or lose packets on purpose, so there is neither beyond what the full queue causes.
- A run has no seed: there is nothing to draw. Blocks take the place of seeds.
- Two runs go on at a time on one machine of four processors.

**Changes after the screening on "too much", 2026-12-26, before any judging run.** Refusing `live` alone won nothing there. Two
reasons are likely, and neither says that shedding cannot help:

- The mix gave it little to win: commands and notifications, with their receipts and resends, probably nearly fill that path by
  themselves. **A second mix, "mostly `live`"**: 8 `live` of 2,600 bytes and one `notification` and one `command` of 600 bytes a
  second. It becomes the deciding condition for both steps. "Too much" stays and is reported beside it.
- Over `ws` the unsent bytes do not show the queue. **A way W** counts the bytes sent since the newest message the server has
  answered: `live` below 8 KiB, `notification` below 12, `command` below 16. Over `rtc` it is T. It needs no estimate.
- **The ceiling**: an app that sends no `live` at all, with the build of A. No rule that sheds `live` can be expected to beat it.
- The server's timing log is off in every run from here on, because two busy runs side by side used 83 to 88 % of the machine.
  If a judging run still passes 80 %, runs go on one at a time.

**A second addition, 2026-12-26, after byte counts of the screening and before any run of it.** In one run of A on "too much" over
`ws`, 49 % of the bytes the weak page handed to its WebSocket were copies it had already handed to the same WebSocket, and 28 %
of what it received; over `rtc` 16 and 18 %. A WebSocket loses nothing, so such a copy only makes the queue longer. This is the
"server's second copies" of the baseline's report, on the sender's side too.

- **R**: a `command` and a `notification` wait 10 s for their receipt before they are sent again, not 2 s. The send option for
  it exists, so R changes no product code. It is the plain form of "timing follows the path" (section 5.3 of the plan): a fixed
  figure, chosen as the 30 s lifetime over the three tries. It refuses nothing.
- **R with the best way that refuses** is run too, since each may need the other.
- R is judged as a way of step 2 and of step 3, with the same measures and thresholds. If R alone reaches what refusing reaches,
  within 5 points, R is the simpler one and shedding is not needed for that gain.
- The two runs at a time used 92 % of the machine, so **the judging runs go on one at a time**.

**A third addition, 2026-12-26, after the screening on "mostly `live`" and before any run of it.** W kept the weak player
connected all the time over `ws` in its one run, against 58 % under A, but the two healthy players' `live` fell from 100 to 31 %:
a fast link also has more than 8 KiB unanswered when answers come twice a second. That is harm, so W is not judged.

- **O** asks for time and not bytes. Over `ws` it reads how long the oldest `command` or `notification` handed to the socket has
  waited for the server's first answer; an answer to a later one counts for it too, since a WebSocket keeps the order. `live`
  is refused from 500 ms, `notification` from 1,500 ms, `command` never. Over `rtc` it is L. The two times are chosen: half and
  one and a half times the 1 s that a `live` message lives and a clock answer may take.
- **The judging runs** are A, R, O, R with O, and R with O and S, on "mostly `live`"; over `rtc`, where S has no part, A, R, T and R with
  L. E is not judged: in its screening runs it stopped nearly all `live` and `notification` between the two healthy players over `rtc`.

**The last addition, 2026-12-26, after the screening of O and before any run of it.** Over `ws` O emptied the weak page's upload
and the connection was lost all the same: its download stayed full, and with S the clock answers still took 4 to 10 s. The server's
own count of unsent bytes misses what the system's send buffer holds, as the browser's does.

- **K** is S on a server whose system keeps at most 16 KiB of unsent bytes for each connection (`net.ipv4.tcp_notsent_lowat`, a
  setting of the machine and not of Rallar), so that S sees the queue. Its figure is chosen.
- **The judging runs, final:** on "mostly `live`", five blocks: over `ws` and with fallback A, R, R with O, and R with O and K;
  over `rtc` A, R and R with L. O without R and T are left out: in the screening each was behind the same rule with R, or paid with most of the
  notifications. If K does not do better than S in its screening, S takes its place.
- On the good network and on the overloaded page: A and the last way of each carrier. On "too much" and with the short queue: the
  same two.
- If no way keeps the player connected, step 3 is reported as not shown, whatever step 2 does.

**After the judging runs and one block of the other conditions, 2026-12-26, before any run of these ways.** In two single runs a way
that did well for the weak player took `live` from the two or six healthy ones: on "too much" over `rtc` R with L (39 % of their `live` in time,
A 99 %), and with fallback in the room of 8 (39 %, A 100 %). In the room of 8 over `rtc` A itself gave 27 %. In
these runs a healthy page's own `live` ended `superseded`, and its log counted 100,000 to 160,000 deferrals in 150 s: a copy
held back by the weak player's full channel is tried again every 50 ms. The suspicion is that these tries fill the lane that all peers
share. Two plain changes test it, over `rtc` and with fallback:

- **D**: a `live` copy whose next hop's channel is full, or past L's limit, ends there. It is not held and tried again.
- **B**: a copy held back by a full channel is tried again after 500 ms, not 50.
- First single runs in the room of 8 and on "too much": B and D alone, and each with the way judged. They only choose.
  If one keeps the healthy players' `live`, it is judged against A and against the way without it in five new blocks.
- The other conditions run one at a time too, not side by side. "Important too much" is dropped: it was there to
  tell T and E from L, and neither went on.
- The larger room is 8 players of whom 3 send, the weak one among them, on "mostly `live`".

**A third plain change, 2026-12-26, after a test of the lane without browsers and before any browser run of it.** In that test
most of the copies held at the full channel were `command` and `notification`, so D can end only a small part of the tries. B breaks three tests:
a lone held copy would wait ten times as long, and so would its hand-over to the server.

- **P**: the copies held for one full channel take turns, 50 ms apart, and none waits more than 500 ms. A lone held copy keeps today's 50 ms.
- P joins the single runs beside B and D. The room of 8 over `rtc` under A is run at least five times, with a control in which no
  player is weak. That is a weakness of `main` and is reported apart from the two steps.
- That test ran on the same machine during block 2 of the other conditions and used up to 88 % of it together with a run. Those runs are kept and marked.

**The room's layout, 2026-12-26, after five sessions of the room of 8 over `rtc` under A with their control, and before the runs named here.**
With a weak player 22 to 68 % of the healthy players' `live` came in time, without one 100 % in all five. Two faults of these runs
were found while reading them:

- The trial's server was started with a re-plan age of 120 s, the value of the ALM lane's scripts. The product's default is 15 s. All runs
  of the room of 8 over `rtc` and with fallback up to here have it. A room of 3 connects every pair, so the judged runs are not touched.
- The runs did not record who is connected to whom. A room of 8 is one tree, so a healthy player whose path leads through the
  weak one loses its `live` whatever the sender's lane does.

The case is run again at 15 s: five sessions with the weak player and five without, in turns, one at a time. Each page now also
records its neighbours, the unsent bytes for each and who handed on whose message. Read from that, for each `live` message
between two healthy players in the bad time:

- **through weak**: the weak player lies on the path. No change of the lane can help it; that is a question of the layout.
- **beside weak**: the weak player is not on the path, but the sender or a relay on it also serves the weak player. This is where the lane can do harm.
- **clear**: neither. A loss here has a cause not yet named.

Every session gets a row of its own. Only the share "beside weak" that comes late speaks for a repair of the lane, and a repair form is
run in the browser only if that share is large at 15 s. A fourth plain form joins the lane test: held copies are woken when the
channel drains (`bufferedamountlow`) instead of being tried again on a clock. D is left out of the browser runs: it ends messages
instead of delivering them. A form that makes fewer of the weak player's `command`s arrive is a trade to be ruled on, not a repair.

**Three checks after the ten sessions at 15 s, 2026-12-26, written before their runs.** All under A, room of 8, 15 s. They explain; they judge nothing.

- **Why a weak relay stays.** The pages also record each round-trip probe on their channels, and the trial's server prints each report it gets and
  each decision of the planner with its reason. Nothing it decides is changed.
- **The weak player's place.** It was always the third to join. Two sessions in which it joins last, two in which it joins second, over `rtc`.
- **Fallback.** Three sessions with the same split by path, for `command` as well as `live`: the earlier ones with fallback had the 120 s age and
  no record of the paths.

**How a repair of the lane is chosen, 2026-12-26, after the lane test without browsers and before any browser run of a repair.**

- **P is out.** In the lane test with one slow channel and receipts on, 72 to 79 % of the weak player's `command`s came in time, 95 % under A.
- **P+** is P in which `live` steps back while a reliable copy waits for its turn. **W** here is the form woken by `bufferedamountlow`, not the
  byte window of the same letter above. Each may get one adjustment in the lane test before the browser runs, and none after them.
- **The lane test must hold at 8 and at 30 players**, one channel stuck or slow, three runs each: in every run at least 90 % of the `live` for the
  other channels in time, and the weak player's `command`s and `notification`s on average not more than 5 points below A. A form that fails is
  not run in the browser.
- **The browser runs:** room of 8 over `rtc`, 15 s, A and each form that is left, five blocks, one at a time, the order turned from block to block. The weak
  player joins last: it is then more often a leaf, and there is more to see "beside weak". A session in which less than 10 % of the healthy
  pairs are "beside weak" says nothing on the lane; it is kept, shown and followed by one more, three more in all at most for each way.
- **A form passes** when its "beside weak" share in time is clearly above A's and by at least 10 points, and the weak player's `command`s and
  `notification`s are not more than 5 points below A's on average. The layouts differ from session to session, so the sessions are not paired: clear
  means that the difference of the means is more than 2.31 times the root of the sum of the two squared standard errors.
- **Between two that pass**, P+ is taken, as it has the smaller change, unless W is clearly better by at least 5 points in "beside weak" or in the
  weak player's `command`s, in the browser or in the lane test at 30. If none passes, no repair is proposed.
- The chosen form gets one session without a weak player and one with receipts on. "Through weak" is shown beside every result.
- Rooms above 30 with receipts are not covered: the lane test itself is overloaded there. That limit goes into the report.

**A mesh from 5 players, 2026-12-26, written before any browser run of it.** Asked by the coordinating session after the planner table: no new rule and no new field, only
the threshold `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE`, 5 and not 16.

- **Four ways:** today; the lane repair; the mesh; both. The lane form is the one that the rule above picks. If it picks none, the coordinating session is asked first.
- **Runs:** room of 8 over `rtc`, 15 s, "mostly `live`", senders are players 1, 2 and 3, and player 3 is the weak one. Five blocks, one run at a time, the order turned.
  The price is read in a wholly healthy room: three runs each for today and the mesh, one each for the two others.
- **Better:** healthy `live` in time, all healthy pairs of a run together, is on average at least 10 points above today's, and the difference is clear: more than 2.31 times
  the root of the sum of the two squared standard errors. "Both" is better than the mesh alone, or than the repair alone, by the same measure.
- **No harm to the weak player:** its `command`s and `notification`s are not more than 5 points below today's on average. More than 5 points and clear means it fails;
  more than 5 points and not clear is reported as undecided, not as a pass. Its own `live` and whether it stayed connected are shown.
- **No harm to a healthy room:** `live`, `command` and `notification` in time at least 99 % in every run with the mesh.
- **The price, shown and not judged:** bytes sent and received by each page, the most and the mean, receipts, and processor. Calculated beforehand: 1.55 times the copies.
- A run above 90 % processor is void and repeated once. The lowest run of each way is shown beside the mean.
- Not covered: 5, 12 and 15 players in browsers, joining and leaving, dead connections in a small mesh, a room with a leader, and more than one weak player.

## Results so far

State of 2026-12-27, before the independent recomputation. Shares are of the messages due in the 120 s of bad time: `command` and
`notification` in time within 30 s, `live` within 1 s. Ranges are the lowest and the highest run. "Weak" is to and from the weak player,
"healthy" between two others.

### A room of 3, judged

"Mostly `live`", one player with 160 kbit/s each way, five blocks, 55 valid runs, processor at most 62 %.

| Carrier  | Way       | Weak `command` | Weak player connected | Weak `notification` | Healthy `live` | Wrongly failed of 360 |
| -------- | --------- | -------------- | --------------------- | ------------------- | -------------- | --------------------- |
| `ws`     | A         | 43 to 50 %     | 58 to 77 %            | 42 to 50 %          | 100 %          | 60 to 68              |
| `ws`     | R         | 50 to 58 %     | 66 to 74 %            | 50 to 59 %          | 100 %          | 3 to 6                |
| `ws`     | R + O     | 60 to 67 %     | 67 to 79 %            | **27 to 29 %**      | 100 %          | 0                     |
| `ws`     | R + O + S | 89 to 92 %     | 86 to 89 %            | 47 to 49 %          | 100 %          | 0                     |
| `rtc`    | A         | 75 to 78 %     | 100 %                 | 75 to 78 %          | 100 %          | 217 to 233            |
| `rtc`    | R         | 81 to 86 %     | 100 %                 | 83 to 87 %          | 98 to 99 %     | 123 to 150            |
| `rtc`    | R + L     | 90 to 95 %     | 100 %                 | 89 to 95 %          | 97 to 100 %    | 41 to 99              |
| Fallback | A         | 36 to 50 %     | 58 to 73 %            | 36 to 51 %          | 100 %          | 51 to 88              |
| Fallback | R         | 46 to 58 %     | 58 %                  | 47 to 57 %          | 100 %          | 43 to 48              |
| Fallback | R + O     | 89 to 93 %     | 80 to 91 %            | 78 to 79 %          | 100 %          | 0 to 9                |
| Fallback | R + O + S | 92 to 100 %    | 91 to 100 %           | 77 to 86 %          | 100 %          | 0 to 2                |

- R with O and S against A, in points: `command` +44.0 ± 4.6 over `ws` and +52.9 ± 5.8 with fallback, connected +22.2 ± 10.3 and +35.7 ± 7.6.
  All clear by the rules above. S works at the server; without it the gain in `command` over `ws` is +17.0 ± 1.6, and connected stays below the 10 points asked for.
- The weak player's own `live` stays at 0 to 7 % whatever is done, except 11 to 16 % under R over `ws`.

### The other conditions, three runs each

A against the last way of its carrier (R + O + S; over `rtc` R + L).

| Condition        | Carrier  | Weak `command`         | Weak `notification` | Healthy `live`              |
| ---------------- | -------- | ---------------------- | ------------------- | --------------------------- |
| Good network     | all      | 100 %, 100 %           | 100 %, 100 %        | 100 %, 100 %                |
| One slowed page  | all      | 100 %, 100 %           | 100 %, 100 %        | 91 to 100 %, 96 to 100 %    |
| Too much         | `ws`     | 41 to 42 %, 80 to 87 % | 41 to 43, 42 to 48  | 100 %, 100 %                |
| Too much         | `rtc`    | 51 to 52 %, 55 to 59 % | 50 to 51, 56 to 59  | **94 to 99 %, 31 to 39 %**  |
| Too much         | Fallback | 24 to 27 %, 57 to 71 % | 24 to 26, 37 to 46  | 100 %, 100 %                |
| Short queue      | `ws`     | 57 to 61 %, 92 to 93 % | 57 to 61, 50 to 51  | 100 %, 100 %                |
| Short queue      | `rtc`    | 74 to 82 %, 94 to 99 % | 78 to 80, 96 to 99  | 99 to 100 %, 100 %          |
| Short queue      | Fallback | 44 to 53 %, 100 %      | 44 to 53, 87 to 89  | 100 %, 100 %                |
| Room of 8        | `ws`     | 50 to 61 %, 86 to 88 % | 50 to 62, 23 to 24  | 99 to 100 %, 100 %          |
| Room of 8, 120 s | `rtc`    | 58 to 86 %, 58 to 91 % | 58 to 87, 57 to 90  | **22 to 68 %, 14 to 49 %**  |
| Room of 8, 120 s | Fallback | 49 to 51 %, 96 to 98 % | 50 to 52, 60 to 81  | **70 to 100 %, 39 to 83 %** |

"120 s" are the runs with the wrong re-plan age. A over `rtc` in the room of 8 has five runs.

### A weak player harms the healthy ones in a room of 8, on unchanged code

`rtc`, A, 15 s re-plan age. Without a weak player, 99 to 100 % of the healthy `live` came in time in all five sessions.
With one, each session, and where the loss lies in points of all healthy `live`:

| Weak player joins | Its neighbours      | Healthy `live` in time | Lost through it | Lost beside it | Path not seen |
| ----------------- | ------------------- | ---------------------- | --------------- | -------------- | ------------- |
| third             | 1                   | 19 %                   | 0               | 81             | 0             |
| third             | 4                   | 8 %                    | 80              | 6              | 6             |
| third             | 1                   | 70 %                   | 0               | 29             | 0             |
| third             | 1, moved once       | 87 %                   | 0               | 12             | 0             |
| third             | 4                   | 16 %                   | 81              | 0              | 2             |
| last              | 1                   | 61 %                   | 0               | 36             | 0             |
| last              | 2, later 1          | 42 %                   | 10              | 46             | 0             |
| second            | 1                   | 84 %                   | 0               | 15             | 0             |
| second            | 3 for 115 s, then 1 | 24 %                   | 64              | 8              | 4             |

- **Beside** costs healthy players mostly `live`: 98 to 100 % of their `command`s came in time there in eight sessions, 90 % in the ninth.
- **Through** costs them `command`s too: 15, 15, 19 and 28 % in time in the four sessions with such a path.
- **A relay's place hurts the weak player itself.** Of the `command`s to and from it 82 to 87 % came in time in the five sessions in which it had one neighbour,
  33 to 68 % in the four in which it was a relay for some or all of the time.
- **With fallback the server carries what a weak relay loses.** Three sessions; in one the weak player was on a healthy path: all 177 `command`s and 178 `notification`s
  whose path went through it came in time, all over `ws`, and 50 % of the `live`. All healthy `live` in the three: 96, 62 and 90 %.
- `live` is timed from when it was due. In one session with fallback a healthy page beside the weak player was so busy that it offered its messages up to
  38 s late. The machine was 88 % busy, so that is not yet put down to the product.

### Why a weak relay stays

- The round-trip probe travels in the channel that is full. Where the weak player's link was measured at all, the probes stopped within seconds of the bad time, and the
  server kept the last 1 to 2 ms for up to 60 s, without weighing its age. After that it had no value, which starts nothing.
- After five probes without an answer a page never probes that link again, also when the network is good. Shown by a test on the real class
  for ten good minutes; a repair of three lines waits for the maintainer, as it changes one line of an existing test.
- A true reading would not be enough. On the real planner, 40 seeded rooms of 8 without a leader for each case, the weak relay became a leaf in 0 % when every link of the
  layout had a reading, and in 23 to 63 % when about 60 % of the healthy links had one. A link nobody measured weighs as much as the slowest measured one, so the
  way around the weak player looks as slow as the way through it, and the rule of 25 % refuses. If the weak player is the leader: 0 %.
- In a room of 30, a mesh by default, no healthy player depended on the weak one alone.

### Most links of a larger room are never measured

Found while asking why the planner's records lacked readings. It needs no weak player.

- In eight sessions of the room of 8, before the bad time, 25 of 57 links of the layout carried no probe. The server's own reports agree in the three sessions compared.
- A page picks the peers it measures from the planned layout. When the layout becomes the accepted one, that record is emptied, and the page picks up to five
  peers of the whole room by a hash, the fallback meant for "no layout yet". `docs/rallar-rtc-rtt-reporting.md` says otherwise.
- **Since when:** #381 of 2026-08-31 split one record into a planned and an accepted one, emptied the planned one on acceptance, and let the pick read the planned one. Before it
  there was one record.
- **Size, calculated:** a link is measured with a chance of about 5 / (N - 1): all links up to 6 players, 71 % at 8 (56 % seen), 17 % at 30, 2.5 % at 200.
- **Repair:** one reading of "the layout to measure" for the three places. The test with 30 players fails on `main` and passes with it.
- **It must not go in alone.** With readings on every link the planner moved no weak relay to a leaf in the seeded rooms above, with readings on some it moved 23 to 63 %. The
  fault behind that is the planner's rule for a link nobody measured, not the better reading.
- **Other readers of the planned record** (read, not run): dialling reads both records; the sending side and the room formation handle want the plan that is ahead, and nothing is what they
  expect after acceptance. None was found that goes wrong the same way.

- **A limit left as it is:** the page cuts its pick to the limit before it leaves out the links the other side measures. A limit below its number of neighbours can so leave a link
  unmeasured. With the defaults, 5 and 5, it does not happen.

**Where the repairs are.** As two commits on the branch of #1415, with their tests. They are kept there only so that they are not lost: #1415 stays a draft and is not merged as it is. A pull request of
their own is cut from them if the maintainer allows it.

**Both repairs in the browser.** Room of 8 over `rtc`, the weak player joins last, 150 s of good network after the bad time. The pick is repaired in all four sessions, the
probe that goes on in two:

| Session        | Processor  | Layout links measured before the bad time | Probes on the weak link                 | First reading after the bad time |
| -------------- | ---------- | ----------------------------------------- | --------------------------------------- | -------------------------------- |
| Pick alone     | 93 %, void | 8 of 8                                    | until 1 s, then none to the end (274 s) | none                             |
| Pick alone     | 69 %       | 7 of 7                                    | until 1 s, then none to the end (274 s) | none                             |
| Pick and probe | 83 %       | 8 of 8                                    | again from 126 s, every 5 s             | 171 s                            |
| Pick and probe | 71 %       | 7 of 7                                    | again from 126 s, every 5 s             | 131 s                            |

- At 171 s the answers came late because the other side's channel stayed nearly full until then: its backlog outlived the bad time by 50 s, and a full channel drops the answer.
- During the bad time neither repair gives a true reading, and the healthy players' `live` is no better: 48 % (pick alone), 37 and 56 % (both). The weak player was no relay in these sessions.
- Each repair changes one existing test, which is the maintainer's to rule on. The probe: the last line of "reports a missing peer after exactly the configured unanswered ping
  threshold", that no further ping leaves. The pick: "notifies with final desired and canonical degree-limited RTT peers" gave the page an accepted layout and expected the hashed peer; its limit
  goes from 1 to 2 and it expects the layout's neighbour. The other 1,509 tests of the 79 files around the pick pass, and 1,386 in 91 files around the probe.

**Which earlier numbers rest on such readings.**

- Not slice 1's link estimates: they come from receipts and refusals of ALM's own messages, not from these probes.
- Not runs with up to 6 players: every link is measured there. The severe baseline (3 players) and the judged room of 3 stand.
- In part, rooms of more than 6 over `rtc` or with fallback: every room of 8 here, the 7-player rows of the switch comparison (#1413) and the rooms of 8 of the lifetime
  trial (#1414). What was counted there is real, but the layout under it was planned with readings of only part of the links.
- Not followed up: the game code that elects a director takes a round-trip time as input (`packages/shared-web/game/director/election.ts`), 150 ms if none is given.

### The lane test without browsers

One page with real queues and one full channel, receipts on, three runs each, 2026-12-26. "Stuck" takes nothing, "slow" 20 kB/s. Each number is one run.

| Form                                      | `live` to other channels, stuck, 8 | the same, 30       | Weak `command`s in time, slow, 30 | Typical wait of these |
| ----------------------------------------- | ---------------------------------- | ------------------ | --------------------------------- | --------------------- |
| A                                         | 11 to 54 %                         | 4 to 7 %           | 98.9, 97.3, 98.9 %                | 6.7 s                 |
| P+                                        | 99.7, 98.3, **50.5 %**             | **79, 34, 64 %**   | 99.4, 98.3, 97.8 %                | 3.9 to 4.9 s          |
| W                                         | 99.4 to 100 %                      | 96 to 99 %         | **87.6, 91.2, 92.3 %**            | 13.6 to 13.8 s        |
| **P+R**: P+ with one try per 20 ms        | 100, 100, 100 %                    | 99.2, 100, 98.5 %  | 97.0, 97.8, 97.8 %                | 5.3 to 5.4 s          |
| **W+E**: W without copies of what is over | 100, 100, 100 %                    | 99.7, 99.7, 98.6 % | 99.7 % in all three               | 9.6 s                 |

- **By the rule above P+ and W fail; their adjusted forms P+R and W+E pass** and go to the browser.
- P+ fails because its tries grow with the copies held: about 320 a second at 170 copies. P+R makes 50 a second however many there are.
- W waits long because it still sends copies whose message is over. W+E takes these out. Its sender is still told "receipt ran out" for 595 to 599
  of about 720 reliable messages, P+R's for 138 to 181.
- Size: P+R 41 lines added, 7 removed, one file, one constant. W+E 69 and 12, four files, and one state more.
- **Limit:** at 30 players A was so loaded that it sent fewer messages, and it ran for a shorter time. Its row there is not a clean comparison for the weak player.
- Inferred, not measured: with 170 copies held, one copy under P+R waits about 3.4 s between two tries, and its hand-over to `ws` can take several seconds.

### The lane repair in the browser

Room of 8 over `rtc`, 15 s, the weak player joins last, 19 sessions on 2026-12-26, one at a time, processor at most 86 %. "Beside weak" is healthy `live` whose sender or
relay also serves the weak player. In brackets: that share of all healthy pairs.

| Session | A: beside weak | A: weak `command`s | P+R: beside weak | P+R: weak `command`s | W+E: beside weak | W+E: weak `command`s |
| ------- | -------------- | ------------------ | ---------------- | -------------------- | ---------------- | -------------------- |
| 1       | (8 %)          | 87 %               | 100 % (33 %)     | 86 %                 | 77 % (50 %)      | 85 %                 |
| 2       | (none)         | 82 %               | 99 % (92 %)      | 88 %                 | (none)           | 82 %                 |
| 3       | 64 % (20 %)    | 85 %               | 100 % (33 %)     | **55 %**             | 72 % (39 %)      | 81 %                 |
| 4       | (none)         | 85 %               | 100 % (17 %)     | 82 %                 | 79 % (45 %)      | 83 %                 |
| 5       | 15 % (68 %)    | **75 %**           | 98 % (67 %)      | 86 %                 | 75 % (17 %)      | 81 %                 |
| 6       | 17 % (76 %)    | 84 %               |                  |                      | 92 % (78 %)      | **78 %**             |
| 7       | 31 % (31 %)    | **81 %**           |                  |                      |                  |                      |
| 8       | 10 % (57 %)    | 83 %               |                  |                      |                  |                      |
| Mean    | 27 %           | 83 %               | **99 %**         | 79 %                 | **79 %**         | 82 %                 |

- **Both forms pass; P+R is taken.** Beside weak: P+R +72 points (clear beyond 23), W+E +52 (clear beyond 24). Weak `command`s: -3.3 and -1.1 points, `notification`s -3.8 and
  -1.8; the rule allows 5. W+E is not better by 5 points anywhere, so the smaller change is taken.
- **Bold `command`s:** sessions in which the weak player passed messages on for others. P+R's session 3 is one: 55 % of the weak player's `command`s, and of the healthy pairs that go
  **through** it 0 % of the `live` and 23 % of the `command`s came in time. A's sessions 5 and 7: 0 and 1 % of that `live`, 19 and 46 % of those `command`s. No lane repair changes that case.
- Without session 3 P+R's weak `command`s are at 85.5 %. The limit of this comparison: how often the weak player becomes a relay is chance here, and the few sessions do not even it out.
- Sessions with less than 10 % beside weak are shown and left out of that mean, as the rule says; three more were run for A and one for W+E.

### Do more true readings help the planner?

The real planner code with invented rooms, no browser and no messages, 2026-12-26. One relay's lane is full for 60 s and gives no reading. After that it
has room now and then, and a reading, if there is one, says 2,000 ms. **Each cell:** share of rooms in which the weak relay is a leaf 180 s after
the lane filled · median seconds until then · new layouts an hour in a healthy room. Two values are calm links / links with the values of our own
browser recordings, which jump up to 1.9 s. **(i)** weighs a link nobody measured by the median of the measured ones, not by the slowest.

| A tree of         | 8 (40 rooms)                   | 30 (40 rooms)                  | 200 (10 rooms, recorded values) |
| ----------------- | ------------------------------ | ------------------------------ | ------------------------------- |
| Neither repair    | 33/60 % · 79/85 s · 0/4.1      | 13/13 % · 70/79 s · 0.1/0.6    | 0 % · none · 0/0                |
| Probe goes on     | 38/48 % · 77/86 s · 0/4.1      | 13/8 % · 70/79 s · 0.1/0.6     | 0 % · none · 0/0                |
| Pick repaired     | 30/65 % · 74/84 s · 0/0.4      | 55/68 % · 77/80 s · 0.2/6.7    | 80 % · 85 s · 3/36              |
| Both              | **0/10 %** · none/97 s · 0/0.4 | **5**/90 % · 62/89 s · 0.2/6.7 | 100 % · 84 s · 3/36             |
| Neither, with (i) | 5/25 % · 77/74 s · 0.1/9.5     | 8/30 % · 25/36 s · 0.5/7.8     | 10 % · 34 s · 0/9               |
| Probe, with (i)   | 50/53 % · 79/82 s · 0.1/9.5    | 23/33 % · 82/57 s · 0.5/7.8    | 10 % · 34 s · 0/9               |
| Pick, with (i)    | 13/35 % · 81/87 s · 0.1/14.3   | 23/93 % · 72/83 s · 0.7/52     | 100 % · 84 s · 3/71             |
| Both, with (i)    | 53/60 % · 81/81 s · 0.1/14.3   | 93/100 % · 80/75 s · 0.7/52    | 100 % · 84 s · 3/71             |

- **A tree is the default only from 5 to 15 players.** From 16 on the default is a mesh. There nobody became a leaf, and nobody depended on the weak player.
  The columns for 30 and 200 hold only for a room that asks for a tree.
- **At 8 no combination is clearly better than today.** Both repairs with (i) reach 21 and 24 of 40 rooms, today 13 and 24 (Fisher p = 0.11 and 1.0).
- **Both repairs without (i) are clearly worse than today at 8**: 0 and 4 of 40 rooms (p < 0.001 each). The fault is in the planner's rule: one slow
  true reading makes every untried link weigh as much, so no other layout looks better. So the two repairs must not go in without a change of that rule.
- (i) alone is clearly worse at 8 too: 2 and 10 of 40 (p = 0.003 each).
- **No combination acts while the lane is full.** At 8 at most 1 room in 40 changed in the first 60 s. The server keeps an old reading for 60 s, and a full lane gives no new one.
- A healthy page that is quiet for 5 minutes loses its place as a relay in 73 % of rooms of 8 today (recorded values), with (i) in 28 to 40 %.
- Hour figures at 200 come from 2 or 3 rooms of 20 minutes. Recorded values come from rooms with a weak player on one busy machine, so the second
  numbers for new layouts are likely too high for a real healthy room (inferred).

Two more ways were tried on the same bench, at 8, recorded values, the pick of today / every link read:

| Way                                                               | Silent relay a leaf in 120 s | Median seconds   | A healthy quiet page loses its place | Lines |
| ----------------------------------------------------------------- | ---------------------------- | ---------------- | ------------------------------------ | ----- |
| Today                                                             | 53/50 %                      | 81/81            | 73/73 %                              |       |
| (ii) a link of the layout silent for 15 s counts as 1,000 ms      | 65/58 %                      | 49/74            | 78/75 %                              | 33    |
| (i) and (ii)                                                      | 53/65 %                      | 46/37            | 60/70 %                              | 40    |
| (iii) the page says that a lane is full, the planner makes a leaf | 100 %                        | 5, by assumption | as today                             | 22    |

- (iii) alone finds the weak relay every time. **Its danger:** where the healthy neighbours are the ones to report the full lane, they became the leaves
  and the weak player stayed needed in every room of 8. A page that says "full" and "free" every 20 s caused 26 new layouts in 10 minutes in a mesh of 30.
  It needs a new field in a message, and limits that nobody has measured.
- **A weak leader stays a relay** under (i) and (ii) (0 to 3 %). (iii) leaves it one link; the longest way then grows from 2 to 4.5 hops at 8. A room has a
  leader while an appointed director is present; AR Eye, Grumpy Town and Dropworks appoint one, none was found in Relic.
- What today's rule rests on: D230 for the 25 % and 10 ms, D205 and D659 for the weight of a link nobody measured. No decision was found for the 60 s and the 30 s.
- During the work another test reset this code by mistake, twice. The runs above start after that, and the main ones at 8 were repeated with a checksum of the code.

### What a mesh from 5 players would change, calculated

**Where the tree comes from:** a plan of 2026-06-03 (`plans/rallar-rtc-topology-tree-mesh-plan.md` at `36c0795d8`) states star to 4, tree from 5 to 15 and mesh from 16. It gives a
reason for the star's end (at most 3 links) and for the limit of 5 links, which holds for tree and mesh. It gives none for a tree and not a mesh from 5 to 15, and no measurement.
No entry in the decision record sets it. It is a setting of the server and of a room, so a change of the default is small.

The real planner and the real choice of next hops, 40 rooms each, no browser. Today's tree → mesh. Each player is taken as the weak one in turn. Calm links; "a/b" is calm / recorded values.

| Players                                               | 5         | 8         | 12           | 15           |
| ----------------------------------------------------- | --------- | --------- | ------------ | ------------ |
| Healthy pairs with no way around the weak player      | 28 → 0 %  | 20 → 0 %  | 16 → 0 %     | 15 → 0 %     |
| The same, worst-placed weak player                    | 80 → 0 %  | 81 → 0 %  | 77 → 0 %     | 75 → 0 %     |
| Links of a page, mean                                 | 1.6 → 2.8 | 1.8 → 3.3 | 1.8 → 3.5    | 1.9 → 3.6    |
| Copies of one value, whole room                       | 4 → 5.2   | 7 → 10.9  | 11 → 19.4    | 14 → 26.3    |
| Copies the weak player passes on, one value from each | 2.4 → 2.4 | 5.3 → 7.6 | 9.2 → 15.9   | 12.1 → 22.7  |
| Copies the busiest page sends, one value from each    | 10 → 9    | 27 → 21   | 47 → 36      | 60 → 48      |
| Receipts for one `command` (3 to 5 rooms)             | 11 → 12   | 18 → 26   | 35 → 72      | 44 → 149     |
| Longest way in hops                                   | 3.2 → 2.0 | 3.9 → 3.0 | 4.7 → 3.5    | 5.3 → 4.1    |
| New layouts an hour, healthy room                     | 0/0.4 → 0 | 0/4 → 0   | 0.1/12.6 → 0 | 0.1/11.9 → 0 |

- **The mesh takes away the dependence completely; the price is 1.3 to 1.9 times the copies**, for the weak player too. What that does to a weak player's full lane is not calculated: only a run can tell.
- **No page chooses a way.** It sends to every neighbour that the copy does not already name as visited. The first copy to arrive counts and is passed on, later ones are dropped. So
  nothing has to notice that the weak player is slow. `live` and a room's `command`s go the same ways.
- When the weak player passed nothing on, exactly the pairs without a way around it were missed, in all 800 cases tried.
- What a mesh gives up: a reported dead connection changes its layout only when the room would fall apart ([limits](../../docs/rallar-alm-limits.md)); in a tree every report does.

### A mesh from 5 players in the browser, and the one table

Room of 8 over `rtc`, 15 s, player 3 weak, 34 sessions on 2026-12-26 and 27, one at a time. Mean, and in brackets the lowest run. "Repair" is P+R, "both" is P+R with the mesh.

| With one weak player              | Today       | Repair      | Mesh alone        | Both          |
| --------------------------------- | ----------- | ----------- | ----------------- | ------------- |
| Valid runs of those made          | 5 of 5      | 5 of 5      | **0 of 10**       | 4 of 6        |
| Healthy `live` in time            | 35 % (9 %)  | 80 % (64 %) | void: 66 % (32 %) | 98.5 % (98 %) |
| Healthy `command`s in time        | 70 % (53 %) | 89 % (77 %) | void: 100 % (100) | 100 % (100 %) |
| Weak player's `command`s          | 57 % (35 %) | 80 % (71 %) | void: 64 % (31 %) | 66 % (44 %)   |
| Weak player's `notification`s     | 58 % (36 %) | 82 % (78 %) | void: 65 % (36 %) | 65 % (42 %)   |
| Weak player's own `live`          | under 1 %   | under 1 %   | under 1 %         | under 1 %     |
| Weak player connected, lowest run | 91 %        | 100 %       | void: 91 %        | 92 %          |
| Sent by a page, mean and most     | 5.9, 19 MB  | 10.9, 40 MB | void              | 14.7, 39 MB   |
| Receipts sent by a page in 120 s  | 1,246       | 1,981       | void              | 1,826         |
| Processor                         | 75 %        | 79 %        | 91 to 97 %        | 87 %          |

| In a wholly healthy room         | Today            | Repair  | Mesh alone             | Both    |
| -------------------------------- | ---------------- | ------- | ---------------------- | ------- |
| Runs                             | 3                | 1       | 3                      | 1       |
| `live` in time, each run         | 100, 100, 99.8 % | 99.9 %  | 99.6, **97.8, 97.7 %** | 99.2 %  |
| `command`s and `notification`s   | 100 %            | 100 %   | 100 %                  | 100 %   |
| Sent by a page, mean             | 17.2 MB          | 17.1 MB | 27.5 MB                | 27.0 MB |
| Receipts sent by a page in 120 s | 1,647            | 1,669   | 2,465                  | 2,513   |
| Processor                        | 67 %             | 66 %    | 80 %                   | 87 %    |

By the rule written before:

- **The repair passes.** Healthy `live` +45 points, clear beyond 29. The weak player's `command`s are 22 points higher, not clear (23).
- **The mesh fails in a healthy room:** two of three runs are below the 99 % asked for in every run. So no pair of runs at 15 players was made.
- **The mesh alone with a weak player cannot be judged here.** All five runs and their five repeats were over 90 % processor. Its figures above are shown and not used.
- **Both against today:** healthy `live` +63.5 points, clear beyond 22. The weak player's `command`s +9, not clear.
- **Both against the repair alone:** healthy `live` +18.1 points and **not clear** (18.7). The weak player's `command`s -13 and its `notification`s -17, neither clear: undecided, and not a pass.
  One run of "both" and its repeat are void, so it stands on four runs.

What the runs show beside the rule:

- **The mesh does take away the dependence.** In every valid run of "both" all healthy `command`s arrived, also where the first copy came through the weak player; there 98 to 99 % of the `live` was in time.
  With the repair alone the weak player was a relay in three of five runs. Of the healthy pairs through it 20, 11 and 4 % of the `live` and 68, 48 and 26 % of the `command`s were in time.
- **Why `live` misses in a healthy room:** of 987 missed copies in the three mesh runs, 986 belong to a value that its own page replaced by a newer one before it was sent. None of these values reached anyone, and the next
  was offered at most 350 ms later. They were not lost on the way. Eight pages share four processor cores here, and the mesh keeps them busier. Whether one page on a device of its own replaces as many is not known.
- The price in a healthy room is 1.6 times the bytes, as calculated (1.55), and 1.5 times the receipts.
- That the weak player gets less because the mesh sends more copies into its full lane is inferred, not measured.
- (iii), the page that says that its lane is full, was not run in a browser. It stays on paper with its dangers, above.

### Not shown

- Loss and delay of the network are not covered: the paths are only narrow. What R costs where a copy is really lost is therefore open.
- One machine, 3 and 8 players, one weak player, text that hardly compresses. Real game messages compress far better over `ws`.
- That the full lane causes the loss "beside" is shown in a test without browsers. The lane repair ran in browsers only in rooms of 8 over `rtc`.
