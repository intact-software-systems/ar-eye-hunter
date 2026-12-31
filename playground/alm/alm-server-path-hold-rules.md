# A switch to the server path that holds: the rules of the comparison

The plan of the first trial (D1378), kept because [the comparison](alm-server-path-hold-comparison.md) is judged by it and the second form's trial
uses its orders and its rules for clear, close and void results. The trial is finished. Below, "this plan" is this page as it stood then.

Slice 3 of [Adaptive ALM](../../plans/active/alm-adaptiveness.md). A player whose uplink is full keeps losing `live` messages over `rtc`,
because each message goes out once for every neighbour. The pilots in
[the baseline's report](alm-severe-baseline.md) say that moving what has a fallback to the server, and
leaving it there for a while, brings most of the game back. This plan builds that and compares it fairly with today and
with simpler ways (D1378).

**Nothing here merges as a default before the maintainer has seen the comparison.** The first version of this page was
committed before any code. It was corrected once, on 2026-12-26, after an independent review and before any run of the
comparison; the commit shows what changed. A later change is dated here and says why.

## The ways compared

| Name | What a send with a fallback does                                                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | Today. A `live` send is refused by `rtc` for a full uplink only while every next hop of it holds 64 KiB unsent, and then goes to the server                     |
| H    | Hold. Once any peer link holds 64 KiB unsent, all such sends go to the server for 60 s. The first send after that looks at the links in the same way            |
| S    | Switch, as piloted. As H, but it returns only when every link holds under 8 KiB, and a return that fails within 10 s doubles the wait, up to 120 s              |
| W    | Always over the server                                                                                                                                          |
| R    | Sending less, in AR Eye Hunter alone: the director does not send its own position twice, and sends its frame of positions 5 times a second, not 10. A reference |

- Under A a send also goes to the server for other reasons: no route, an open breaker, more than 20 sends a second, tries
  that never left the page, receipts that ran out. No way changes those.
- H and S do not hand over a send while the page's WebSocket is closed, or on a topic the server does not carry. They do hand
  over one that the server then refuses, for a full socket or for its rate of 20 a second from one session, and that send is lost.
- H and S look at every link of the page, not at those one send would use. They move sends to one named player too, and they cannot
  tell a full uplink from one slow receiver.
- No way chooses a path for a send over `rtc` alone. Such sends still share the links, the breaker and the limit of 20 a second,
  so what the others do can help or harm them. That is measured.
- Each way is a build of its own from the same `main` commit, in the code quality it would ship in, without a switch between
  ways.

**Today's circuit breaker, open for longer, is out,** by a test of today's code. While it is open it refuses `rtc`-only
sends and receipts too, for its whole 10 s and also once the links are free again. Holding it for 60 s would do that for a minute.

## What is measured

**The named measure:** the share of the `live` copies sent by the player with the weak network that reach a player within
their lifetime of 1 s, over the whole bad time, its first seconds included. The first 30 s and the rest are also shown apart.
In AR Eye Hunter it is the share of the director's positions that arrive within 1 s.

**The smallest gain worth having: 10 percentage points** over A. The pilots saw 40 to 70.

**What can stop a way** (each defined under "What decides"): the named measure itself, copies the weak player forwards for
others, copies between the other players, `command` copies later than their 30 s, `rtc`-only messages, duplicates, wrong
reports, and age on a good network. **Reported only:** everything else, among it the server's processor time and bytes, the
time spent on the server path, and how well each message shrinks on a WebSocket.

## The conditions

Each player has a network of its own in the operating system. All its traffic, TCP and UDP together, passes one simulated
link with a rate, a delay, a loss share and a queue. So the peer links and the server path share one uplink and lose packets
on it together, as on a phone. The pilots could not do that.

- **Load.** Two players publish: `live` five times a second, 5 kB as AR Eye Hunter's frame of positions is; `command` once
  a second, 1 kB, with receipts; and an `rtc`-only message once a second, 300 bytes, with receipts. The payload is JSON of
  changing numbers, as a game's; how far it shrinks on the WebSocket is measured and stated.
- **Times.** 15 s settled, 90 s bad, then a tail until the last `command` has expired. C4 has 150 s of free network after the bad time.
- **Delay** 25 ms each way for each player, and 25 ms more to and from the server. The uplink's queue is 300 ms, at least 15 kB.
- **One copy** is what the `live`, `command` and `rtc`-only messages of one publisher cost one neighbour a second, in bytes on the
  link, measured once under A on the good network and then the same number for all ways.
- **The weak publisher** is chosen after the room has formed, as the player with most neighbours, and the other publisher so that
  the weak one forwards its copies, if the layout has such a player. The layout at the start and the end is recorded.

| Id | Condition                                                                                           | Players   | Ways          |
| -- | --------------------------------------------------------------------------------------------------- | --------- | ------------- |
| C1 | The weak publisher's uplink holds 1.5 copies                                                        | 3         | A, H, S, W    |
|    | The same; a control, since its one copy fits                                                        | 2         | A, H          |
|    | The same in a tree, where the weak publisher also forwards the other's messages                     | 7         | A, H, W       |
| C3 | C1 with 2 % loss each way                                                                           | 3         | A, H, W       |
|    | 5 % loss each way and no cap                                                                        | 3         | A, H, W       |
| C4 | C1, then the network is free again                                                                  | 3         | A, H, S       |
| C5 | The uplink holds 0.7 of what the stream costs over the server, so no path is enough                 | 3         | A, H          |
| C6 | A healthy publisher, and one receiver whose downlink holds half of what it is due                   | 3, 7      | A, H, W       |
| C7 | C1, and from 30 s to 60 s of the bad time the weak player's packets to and from the server are lost | 3         | A, H          |
| G1 | Good network                                                                                        | 3         | A, H, W       |
|    |                                                                                                     | 7, 15, 30 | A, W          |
| G2 | Good network, and the publisher's main thread stalls for 3 s every 20 s                             | 3         | A, H          |
| E0 | AR Eye Hunter without a cap; and the same with the stalls of G2 on the director                     | 3         | A, H          |
| E1 | AR Eye Hunter, the director's uplink at 1.0 and at 1.25 Mbit/s                                      | 3         | A, H, S, W, R |
| L1 | The ALM lane's own full scope over `rtc-with-ws-fallback`                                           | 2, 3      | H             |

C2 of the first version is now part of C1 at 7 players, because in a tree a player with several neighbours always forwards.

- A room of 2 to 4 is a star, 5 to 15 a tree, from 16 a mesh.
- **The range:** a result holds for the sizes it was run at. The gain is measured up to 7 players and the server's cost up to
  30, if the machine carries them. Nothing is claimed for 200; what the code says about larger rooms is stated as reading.
- PostgreSQL in its own process, a fresh server for each run, and one run at a time on the machine.

**Fixed before the counted runs, 2026-12-26,** from one calibration of A and one of W on the good network with 3 players:

- One copy is 32.1 kB/s on the link. Over the server the whole stream of a publisher is 12.0 kB/s of its uplink, because a
  WebSocket compresses it. So the cap is 48 kB/s in C1, C4 and C7, 8.4 kB/s in C5, and 32 kB/s down in C6.
- Rooms of 15 and 30 have no network of their own for each player, since the machine cannot carry that many browsers. They run
  without delay and measure the server's cost.
- The game rows use the pilots' instrument, not the one above: simulated relays that share the director's uplink between its peer
  links and its WebSocket, 50 ms each way, a server that keeps its data in memory, and a queue of 1 s. The cap starts at least 1 s
  before the measured minute. The stall is 3 s every 20 s. W is applied to what the director sends.
- Four trials were run to prove the instruments, C1 at 3 players and E1 at 1.0 Mbit/s, once each for A and H. They are not counted.

**Extra rows, written on 2026-12-26 while the series ran and before any of these was run.** An independent review of the code
found harm that the rows above cannot show, and the orchestrator asked for the cost by purpose. They run after the series, on the
same builds, with five seeds. X1 to X3 are judged like the other harm limits, X1 by rule 2 and the others by rule 3. X4 and X5
describe and decide nothing. X6 and X7 are described below the table.

| Id | Condition                                                                                                                                                                  | Players | Ways |
| -- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---- |
| X1 | Good network, and the publisher also sends one 60 kB `command` every 10 s: can one large message start the hold?                                                           | 3       | A, H |
| X2 | C1's kind of uplink, and the publisher sends 30 small `notification` messages a second, with the receipts of their defaults: the server takes 20 a second from one session | 3       | A, H |
| X3 | Good network, and one receiver vanishes without closing                                                                                                                    | 3       | A, H |
| X4 | Good network, with only `live`, or only `command`, over the server; the rows written are counted, also under A                                                             | 3, 7    | A, W |
| X5 | C1 with both publishers weak                                                                                                                                               | 3       | A, H |
| X6 | C4, and the weak publisher also sends one ordered `command` a second                                                                                                       | 3       | A, H |
| X7 | X6 without the free time, and from 30 s of the bad time all its peer links are silent while its server path works                                                          | 3       | A, H |

**Fixed before the counted extra rows, 2026-12-26,** from one run on the good network: the uplink of X2 is 61.5 kB/s, 1.5 times what its messages cost for
one neighbour. X4 is run as three ways, today, only `live` and only `command` over the server, and counts the rows during the 90 s. In X3 the copies to the
player that vanished are left out. One trial of each row and way was run to prove the instruments and is not counted. In X2 the 30 messages
a second pass the limit of 20 a second on the peer links as well, so today's way sends much of the load over the server too.

The machine was restarted twice during the counted extra rows, after 18 and after 29 of them. Each time the network and the database were set up again in the same way,
and one uncounted run of X1 gave figures inside the range seen before. The second restart fell inside a seed (X3, seed 5), so both ways of it were run
again and its first run under A is not counted.

**X6 and X7, written on 2026-12-26 while the series ran and before either was run.** Another session found, in a simulation of
main, that an ordered message which finds no peer route and goes to the server can leave the two paths numbering the track
separately; if the peer links then fall silent, the later ordered messages are lost. A hold hands messages over in the same way.
The series has no message with an `orderingKey`, so **until these rows are run, ordered messages across a hold are a gap**. (AR Eye
Hunter's events and snapshots use the `edge` order, which the receiver sorts, and they do cross the hold in E1.)

Later the same day that session found the loss was the simulation's own: its two paths had separate stores. In three real browser pages
all 20 later messages arrived, in 12 of 12 runs (#1422). X6 and X7 still run, because a hold moves many ordered messages and brings them back. Both
use real pages with the product's own stores.

- The ordered `command` is 1 kB, names an `orderingKey` and no `seq`, and has the receipts and deadline of the load's own `command`.
- Counted: ordered copies that never reached the application, that reached it out of order, that reached it twice, and messages
  told `expired` or `failed`. Rule 4 judges them, H against A, and every case is looked at.
- H must start a hold in both rows, and in X6 also end it and send ordered messages over the peer links again. A run in which it
  did not shows nothing about ordered messages and is reported as such.
- If A loses ordered messages too, that is stated as a fault of today's code, and H is judged by whether it loses more.

The lane (L1) scripts a full link and does not fill one, and the hold does not read the script. So L1 shows that nothing else broke,
and says nothing about the hold itself. A hold is counted by the seconds in which `live` goes over the server, not by the
`congested` counters, which cannot tell A's refusals from H's.

## The runs and their order

Five seeds for each row, room size and way (D1347). All ways of one seed run in a row. The orders, seed 1 to 5:

| Ways | Seed 1    | Seed 2    | Seed 3    | Seed 4    | Seed 5    |
| ---- | --------- | --------- | --------- | --------- | --------- |
| 2    | 1 2       | 2 1       | 1 2       | 2 1       | 1 2       |
| 3    | 1 2 3     | 3 2 1     | 2 3 1     | 1 3 2     | 3 1 2     |
| 4    | 1 2 3 4   | 4 3 2 1   | 2 4 1 3   | 3 1 4 2   | 1 4 3 2   |
| 5    | 1 2 3 4 5 | 5 4 3 2 1 | 3 1 5 2 4 | 4 2 5 1 3 | 2 5 1 4 3 |

- Two ways are compared seed by seed. A difference is **clear** when the mean of the five differences is further from zero
  than 2.78 times their standard deviation divided by the square root of 5; that is their 95 % interval.
- Where a gain is close, or a harm is not shown to be inside its limit, each seed is run once more in reversed order and its
  two differences are averaged. That judgement is final.
- **Void:** a room that did not form, or a machine more than 85 % busy. Then the seed is run again for all its ways. A page
  that crashes or a room that breaks after it has formed is a result. Voids are listed for each way. If 15 or 30 players are
  mostly void in a trial of A and W, that size is dropped and said so.

If H or S is chosen, its code is first corrected by the review's smaller points. The deciding rows, C1 at 3 players and E1, are then run
again on the corrected build, before it is proposed for merging.

## What decides

**A way is taken over A only if all of this holds.** "Inside" means the whole 95 % interval, so a noisy run does not pass. A
limit that is not shown to hold is reported as "not shown safe", and the maintainer sees it as an open risk.

1. **Gain:** the named measure is clearly better, by 10 points or more on average, in C1 at 3 players and in E1 at both rates.
2. **No harm on a good network:** in G1 and E0 `live` in time is at most 1 point lower and its median age at most 20 ms
   higher; with stalls (G2, E0) at most 2 points lower. H or S does not trip in a run without a stall.
3. **No harm elsewhere:** in every C condition the named measure is not lower than A's by more than 5 points, nor by more
   than a quarter of A's value; the same for forwarded copies, for copies between the others, and for `rtc`-only messages.
4. **Promises:** over all runs of a condition no more duplicates to the application, no more `command` copies missed, and no
   more messages told `failed` that everyone had, than under A, beyond one in a thousand. Every case is looked at.
5. **The lane** passes.

**S is taken over H** only if it is clearly better by 5 points or more in C1, C4 or E1. Otherwise the simpler H stands,
whatever the pilots favoured. If S is taken, it is first run in every row in which H was.

**W** needs no product code: an application gets it today by naming `ws`. If it passes 1 to 4, its price on the server at each room
size, against A and H, is put to the maintainer as an alternative. No limit is set for that price here, since what a server
may cost is not a technical question. If W is a serious choice, it is first run in the rows it is missing from.

**R** decides nothing for the platform. If the game alone comes within 10 points of the best way, that is said first, because then
AR Eye Hunter does not need the platform to change.

**How simple each way is** is stated beside its figures and counts when two are close: added and removed lines of product
code, what a session remembers, constants, timers, the places touched, and the rules a reader must know to say where a
message goes.

**"None" is a possible answer,** and so is "only in these conditions".

## Adjustments seen on the way

Noted with their evidence. None is built here without its own decision.

| Adjustment                                                                               | Evidence so far                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A send refused for a full link should not count against the breaker of the `rtc` carrier | A test of today's code: when only `live` is sent over full links, the 11th refusal opens it, and for 10 s receipts and `rtc`-only sends are refused too. With a `command` in between it never opened. The trial of D1383 measured it: with a fallback the exemption makes `live` worse (-22.4 ±15.0 and -13.5 ±9.7 points), because the open breaker is what sends all of it over the server for 10 s; for `rtc` alone it helps (+12.6 ±4.5). So it is no change to make by itself |

**Today's code already has an accidental 10 s switch** wherever the breaker opens. So A is not "no switch", and the report states for
each run of A the stretches in which all `live` went over the server. In E1 at 1.0 Mbit/s three of A's five runs have one, of 9.0,
9.8 and 10.8 s, and those three have the higher shares in time (31 to 41 %, against 22 and 23 %).
That they are the breaker is concluded from their length; the runs do not record its state.
C1 at 3 players has none longer than 1.2 s: there each `command` that gets through resets the breaker.

**A full link to one weak player may also cost the healthy players each other's messages.** The shed trial (#1415) saw it once, in a
room of 8 over `rtc` alone: 27 % of the healthy players' `live` to each other in time. Its cause is not proven. So the report splits every
figure of the rows at 7 players by healthy and weak receiver and gives the sends that ended `superseded`. The retries of a waiting copy are
not recorded in the series; the runner's copy for the extra rows records them.

**H fails rule 4 in C7 as it is built.** The weak player's
server path is silent from 30 s to 60 s of the bad time, and copies of its `command` that never arrived were:

| Way | Seeds 1 to 5       | Of 900 |
| --- | ------------------ | ------ |
| A   | 7, 5, 4, 5, 3      | 24     |
| H   | 14, 32, 14, 14, 32 | 106    |

- All missing copies were sent in the silent half minute, and every one was told `failed` or `expired`. So the sender knows, but the promise is kept less often.
- Under H a hold sends every attempt of a message to the server. The lost ones record 5 attempts and no change of path; under A
  they record 6 attempts over both paths. The page notices the silent socket after 12 s in three runs and after 26 s in two, and those two lost most.
- `live` in time is still higher over the whole bad time (61 to 67 %, against 22 to 35 %), but lower during the silence (about 14 %, against 20 %; 0 % in its first 10 s, and for 25 s in two runs).
- No change follows yet. Two candidates to weigh when the series is complete, neither built nor measured: hold only `live`, or let
  a held `command` whose attempt over the server got no receipt use the peer link for the next one.

In C5, where no path is enough, both ways lose most of what the weak player sends: `command` copies missed are 378 of 900 under A and 398
under H, with the difference going both ways between seeds. In the other finished rows with three players, neither way missed a `command` copy.

**H also trips on a good network, so it fails rule 2.** In AR Eye Hunter
without a cap (E0), 1 of 5 runs held; with the stalls, 2 of 5.

- In all three the hold began 1.5 to 1.9 s after the first message over the new peer links, counted back 60 s from its end. The review of the
  code had named this risk: a short burst fills a link for a moment, and one full link is enough to start a minute on the server.
- Nothing was lost: `live` stayed at 99.9 to 100 % in time. The price is a server that carries the room without need, and
  a median age that is 10 ±14 ms higher in E0 and 18 ±23 ms with the stalls. The limit is 20 ms and is asked of E0 without stalls, where it is not shown to hold.
- In the bench's own rows on a good network, with and without stalls (G1 at 3 players, G2), H never tripped.
- The rows of E1 start with about 20 s of good network before the cap. There H tripped in 2 of 10 runs and S in 3 of 10. Those runs enter
  the measured minute already held, which flatters H and S a little in its first seconds.

**With 7 players H gives the weak publisher no clear gain** (C1, five seeds, `live` within 1 s):

| Measure                              | A    | H    | H - A   | W     | W - A   |
| ------------------------------------ | ---- | ---- | ------- | ----- | ------- |
| The weak publisher's                 | 37 % | 45 % | +7 ±34  | 100 % | +63 ±17 |
| The other publisher's                | 42 % | 81 % | +40 ±12 | 100 % | +58 ±23 |
| Its copies behind the weak player    | 17 % | 77 % | +59 ±33 | 100 % | +83 ±30 |
| Told `failed` though everyone had it | 88   | 112  | +25 ±36 | 0     | -88 ±21 |

- The interval of the first row reaches below the harm limit of rule 3, so the second, reversed runs are due.
- Under H nearly all of the weak player's `live` was handed to the server, yet about half never arrived. No copy of any way arrived later than
  1.1 s, so an older one is dropped. The WebSocket carried almost the bytes it carried under W (6.2 against 6.4 kB/s), only too late.
- **Today's way is on the server path there already.** Every `live` copy of the weak publisher that arrived under A came over the server, in
  stretches of up to 78 to 88 s. Its WebSocket carried 5.4 kB/s under A. So a hold has little left to move.
- **The uplink stays full of something else.** The peer links still sent 42 kB/s under H, and 28 kB/s under W, where the other
  publisher's messages do not pass the weak player either. What fills it is not proven. Forwarded `live` does not explain it: in two runs
  that went over the server throughout, and the uplink stayed full. Repeats of `rtc`-only messages fit better (10 to 17 tries a second under
  H, 4 to 5 under W), but explain only a part.

**The server re-plans a layout with the product's own setting.** The minimum layout age for a re-plan is the default, 15 s, in every
row; the ALM lane's 120 s is not used. The server's start-up report shows 15000, no run sets the variable, and the runner has not
changed since the first counted run. So the rows at 7 players need no repeat for that reason. In C1 at 7 players the weak player had
fewer neighbours at the end than at the start in 1 of 5 runs under A (5 to 3), 3 of 5 under H (5 to 4, 4 to 1, 5 to 1), and none under W.

**Limits of the rows at 7 players.** The shed trial (#1415) found two faults in how links are measured. Rooms of up to 6 players are measured
fully, so the rows at 2 and 3 players stand. By its calculation the layouts at 7 were made with readings of about 83 % of the links,
in all ways alike. That adds spread; that it favours no way is inferred. The weak player's place matters as well. The records hold the layout
at the start and at the end of a run, not between. The number of its neighbours, start to end, by seed (1 is a leaf, more is a relay):

| Row                                          | A                       | H                       | W                       |
| -------------------------------------------- | ----------------------- | ----------------------- | ----------------------- |
| C1, the weak publisher, chosen as a relay    | 5-3, 5-5, 5-5, 4-4, 4-4 | 5-5, 4-1, 5-1, 5-4, 4-4 | 5-5, 4-4, 5-5, 4-4, 5-5 |
| C6, the weak receiver, wherever it was found | 1-1, 2-1, 1-1, 1-1, 1-1 | 1-1, 1-1, 1-1, 2-2, 1-1 | 1-1, 1-1, 3-3, 1-1, 1-1 |

So C1 at 7 shows a weak relay, which is the worst place, and says nothing about a weak leaf.

**Three more rows** (`live` within 1 s, five seeds):

- **C4**, the network becomes free: in the bad time A 33 %, H 96 %, S 96 %. In the free time all reach 100 %, and 25 % of the weak player's `live`
  still went over the server under H and 64 % under S. Nothing was lost or doubled.
- **C1 at 2 players**: all 100 %, and H never held, as expected.
- **C6 at 7 players**: to the weak receiver A 3 %, H 96, 96, 95, 54 and 29 %, W 99 to 100 %. That is the publisher that is the
  weak receiver's own neighbour. **For the other publisher, whose copies pass a relay, H does nothing: 2 % in time under H, 3 % under A, 100 % under W.** H looks
  at the sender's own links, and there the full link is the relay's.
- The two low runs of C6 are the two in which the layout changed. In the one with 54 % the hold ended when the publisher was no longer the receiver's
  neighbour, so it never held again. In the one with 29 % the receiver went from 1 peer link to 4 and got nothing from then on; that several peers' queues
  filled its downlink is likely and not proven. That run also has 64 messages told `failed` though everyone had them; the other four have 1 together.
- **S is not taken over H**: in C1, C4 and E1 it is nowhere clearly better by 5 points.

## The independent review of the series

On 2026-12-26 a reviewer who had not made them computed every figure again from the raw records with code of their own. The figures agree. All 265 runs
are there, none failed, and the orders are as written. The review corrected conclusions above, and found what follows.

- **At 30 players nothing is shown.** All ten runs kept the machine 99 to 100 % busy, so they are void and the size is dropped. The largest room
  measured is 15. The rows of the game do not record how busy the machine was, so the void rule cannot be checked there.
- **R is within 10 points of the best way, at both rates of E1.** By the rule above this is said first in the comparison. `live` in time:

  | Uplink     | A    | H    | S    | W     | R     |
  | ---------- | ---- | ---- | ---- | ----- | ----- |
  | 1.0 Mbit/s | 31 % | 96 % | 94 % | 100 % | 96 %  |
  | 1.25       | 53 % | 95 % | 95 % | 100 % | 100 % |

  Correction of 2026-12-28: R's 96 % at 1.0 Mbit/s holds for a busy machine that sends below the game's full rate. At the full rate R needs the whole upload, so "within 10 points" is not shown there
  ([the edge](alm-server-path-hold-comparison.md#the-game-rows-ran-on-a-busy-machine)).

  The share flatters R, which sends about half as many frames. At 1.0 Mbit/s the frames in time a second and receiver are A 2.4, H 7.5, W 7.7 and R 4.1, and the
  median age is 503 ms under R against 271 ms under H.
- **Rule 4 by totals:** more messages were told `failed` though everyone had them under H than under A in C1 at 7 players (436 to 559), C6 at 7
  (1 to 65) and C5 (123 to 182). The first two are almost all `rtc`-only. Only C7 is clear by its interval; the other three are breaches by the rule's
  own count, with intervals that include zero.
- **The limit of 20 ms on the median age is hard to judge.** The ages fall into two groups, near 60 to 115 ms and near 160 ms, and the median jumps between them. In G1 at 3
  players H is 0 ±36 ms from A, so it is not shown either. The mean age differs by 0 ±5 ms. The limit is not changed for that; both are reported.
- **In C5 sends were refused:** the weak page was disconnected at times under both ways, and 129 `live` sends under A and 182 under H threw "Rallar is not connected".
- **C5 cannot pass rule 3,** since A has 0.1 % there and a quarter of that is nothing.
- W was not run in C4, C5, C7, G2 and E0. Where it was run it breaks no limit; its median age in G1 at 3 players and one figure in C1 at 7 are not shown.

**The server's cost on a good network,** two publishers, processor time of the server and its database together:

| Players | A, ms/s | W, ms/s | A, kB/s out | W, kB/s out |
| ------- | ------- | ------- | ----------- | ----------- |
| 3       | 79      | 570     | 1.6         | 26.5        |
| 7       | 156     | 679     | 6.2         | 78.4        |
| 15      | 206     | 784     | 20.9        | 188.9       |

The runs at 15 have no delay and no network per player, so the step from 7 to 15 is not like for like. In C1 at 3 players H costs 300 ms/s, A 162 and W 492; there
one of two publishers holds. In C6 at 3, where both hold, H costs what W does (573 and 582).

**The second, reversed runs that are due:** C1 at 7 (A, H, W), C6 at 7 (A, H, W), C5 (A, H), G1 at 3 (A, H, W) and E0 (A, H). C7 is clear and needs none.

**The rows W was missing from, written on 2026-12-27 before their results.** The second review, of the comparison itself, found that W reads as a serious choice without the rows that threaten it
most. So W runs, each seed with A beside it, in C7, X2 (all of the page's load over the server), G2, C5, E0, E0 with stalls and C4. R runs in E0 as well, beside A and W, for its price on a good network. Five seeds, the orders and the
rules as above. X1 and X3 are left out: W does not depend on a peer link being full.

**Their results.** All 75 runs finished, none is void. The comparison is written and stands in [its report](alm-server-path-hold-comparison.md).

- **W fails rules 3 and 4 in C7.** The healthy player's `live` in time falls from 99 % to 82 %, and `command` copies missed rise from 23 to 120 of 900 for the weak player and from 8 to 136 of 1,050 for the healthy one. Only the weak player's own
  connection is silent there, and all of the loss is at that player.
- In X2 W misses 8,186 small copies against 2,590, and 18 `command` copies against none.
- In C4 W has 100 % in the bad and the free time, in G2 no harm, in C5 no gain for the weak player.
- In E0 W's median age is 21 ±28 ms higher, so not shown inside 20 ms; with stalls, where the rule sets no limit on age, 44 ±24 ms. R's is 48 ±8 ms higher, since a frame that goes out half as often is older.
