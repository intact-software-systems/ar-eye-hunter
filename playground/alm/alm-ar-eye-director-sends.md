# What AR Eye's director sends through the RTC limiter and the WS caps

Queue item 36 of [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/b9c2c8957c6b18ac26f48b0daba61fcdfa7e091d/plans/active/alm-v1-production-readiness.md) (P13), ruled on 2026-12-03: "Read the
director first (Recommended)". This document is the read and the runs. It decides nothing: it ends
in a question for the maintainer, ruled since. A temporary document, like the others in this folder; the plan
holds the ruling.

Read on `main` `02e623473`; the caps' enforcement read on the draft #1029 at `c6b12a2b8`. A
statement marked "inferred" was not read to its end in the code and was not run.

## The short answer

- Every player in a match sends its pose to the director 15 to 20 times a second, moving or not
  (20 is the gate's ceiling; a 60 Hz display gives 15 to 20). The director republishes each
  accepted pose, its own included, as one ALM send. So the director's page offers 15 to 20 sends a
  second for each player whose pose reaches it.
- The RTC carrier hands on 20 of a session's own sends a second. The rest go to WS at admission.
- The WS server's send bucket for one sender session is 20 a second with a burst of 40. `main`
  counts what that would refuse; #1029 refuses it.
- So at the game's own rate #1029 would refuse director sends from a room of three at either end
  of that range, and at the ceiling from a room of two once the burst is spent, about half a minute
  into a match. The director's heartbeat and its once-a-second snapshot draw from the same bucket
  and are refused with the poses.
- Measured, with hardware-rendered pages at 17 to 18 poses a second a player: `main` counts sends
  over the server's rate from three players (873 in a minute) and none at two. #1029 refuses them
  from three: 714 sends in the minute at three players, each peer receiving 77 % of the pose
  events and 9 of 12 heartbeats, the director stale on its peers once; at four players 1,450 and
  656 in two runs, 61 % and 78 % of the pose events, 8 and 6 of 12 heartbeats, stale twice in each
  minute.
- Between two players with a data channel to each other, the republished pose repeats the pose
  the lane already carries, so a lost pose event changes little on screen. In a room of five or
  more the layout is a tree, and for two players with no channel between them the director's event
  is the only pose path faster than the once-a-second snapshot. A lost heartbeat does more in any
  room: two in a row make the director stale on its peers.

## What a player and the director send

Every figure of this section is read in the code.

| Send                            | Who         | Path                                                                                            | Rate                                                          |
| ------------------------------- | ----------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `player-pose`                   | each player | Data-channel lane `motion`, to the page's direct RTC peers, latest-wins, no relay, not ALM      | 15 to 20 a second                                             |
| Pose intent                     | each player | Data-channel lane, to the director when it is a direct RTC peer; the director's own is local    | 15 to 20 a second, while the player holds the director fresh  |
| `director-player-state`         | director    | ALM `room.ar-eye-hunter.director.event.v1`, `rtc-with-ws-fallback`, best-effort, edge-ordered   | One for each accepted pose intent                             |
| Shot, hit and pickup events     | director    | The same channel and mode                                                                       | One for each accepted shot, hit or pickup                     |
| Match lifecycle event           | director    | The same channel, at-least-once, `ack: 'all-logical-recipients'`                                | Per lifecycle change                                          |
| Snapshot                        | director    | ALM `...director.snapshot.v1`, best-effort, an RTC send and then, if that is refused, a WS send | At most one a second, when the snapshot's revision rose       |
| Heartbeat                       | director    | ALM `...director.heartbeat.v1`, best-effort, WS first                                           | Every 5 s; a peer holds the director fresh for 10 s after one |
| Intents: shot, hit, pickup, ... | each player | ALM `...director.intent.v1`, `rtc-with-ws-fallback`, `ack: 'group-leader'`                      | Per action                                                    |

- **The pose is sent every frame, not on movement.** `runFrame` calls `publishLocalPose` for every
  networked player that is not spectating (`apps/ar-eye-hunter-v1/src/game/scene/arena-scene-step.ts`),
  and the only gate is 50 ms: a frame sends when it is at or past the last send plus 50 ms
  (`arena-runtime/state/use-arena-presence-actions.ts`). So 20 a second is a ceiling. At 60 frames
  a second the third frame after a send falls on the 50 ms mark, and it sends or waits for the
  fourth as the frame times fall: 15 to 20 a second. A page that renders fewer than 20 frames a
  second sends one pose a frame.
- **Both pose sends go only to direct RTC peers.** A data-channel lane does not relay: the send
  keeps the peers the room's layout gives the page (`resolveTarget`,
  `packages/shared-web/browser/realtime/browser-realtime-send-runtime.ts`). The server's default
  layout connects every pair below five members and is a tree of degree at most five from five to
  fifteen (`packages/shared-server/rallar-system/topology/config/group-topology-config.ts`). So
  from five players a page's `player-pose` reaches only its tree neighbours, and a player that is
  not the director's neighbour sends the director no pose intent at all.
- **The director republishes every accepted intent, one send each.** `acceptArenaMatchInput`
  upserts the pose into its snapshot and calls `publishEvent` with `director-player-state`, whose
  payload is the same `PlayerPose` the lane carries
  (`arena-runtime/match/acceptance/accept-arena-match-input.ts`). Nothing coalesces, throttles or
  supersedes: the channel's purpose is `notification`, not `live`, so no publication stage paces
  it, and an edge-ordered send carries no supersedence key.
- **One pose event is 1,867 bytes of payload in a 3,058-byte envelope**
  (`packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`, "The games' frame
  sizes"). On WS the runs measured about 4.7 kB a frame for one, the envelope inside the room
  broadcast's frame (235 kB a second over 50 sends a second at four players).
- **All of a room's pose events share the director's one edge-order stream**, since the order
  stamp is one stream for a sender page and channel. A best-effort send is a hole from the moment
  it takes its position, so no receiver waits for it; a copy that arrives below the stream's next
  position is counted late and dropped.

## Which limit each director send meets, in order

1. **The browser's volatile session bound**: 1,000 messages and 4 MiB of envelopes, half the
   session's own, each held to its deadline, here 5 s
   (`packages/shared/alm/volatile-budget/al-volatile-session-budget.ts`). At 20 sends a second for
   each player the own half fills near ten players (100 a second for 5 s); a send past it is
   refused `capacity` with no fallback (inferred from the arithmetic; not run).
2. **The RTC carrier's limiter**: 20 of a session's own sends a second, burst 20, one bucket a
   page, one token a message (`toRateLimiter`, `packages/shared/resilience/rate-limiter.ts`;
   `enqueueCarriedIfAbsent`, `packages/shared/multicast/web-rtc-overlay-multicast-manager.ts`).
   Controls, relay forwards and retransmissions do not draw from it. A refused send reads
   `rate-limited`, which is a fallback reason, so under `rtc-with-ws-fallback` it is admitted to WS
   at once (`packages/shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts`).
3. **The WS server, per sender session**: sends 20 a second with a burst of 40, and 256 KiB a
   second with a burst of 512 KiB; and per connection, frames 200 a second with a burst of 400.
   A room broadcast from a browser is data, so it draws from both. On `main` these are counted
   (`almCapacity.counts.wouldRefuse` on the admin realtime read). On #1029 they are enforced, with
   no switch: a refused frame is stored and delivered to no one, and its sender gets one NACK of
   reason `overloaded`, at most 10 a second a connection. No topic, purpose or kind has a bucket of
   its own.

What a refusal at the server does to each kind:

- **A pose event, a shot, hit or pickup event**: lost. It is best-effort and unordered at the hop,
  so nothing sends it again.
- **A heartbeat**: lost. It is sent WS first, and the client took the WS write as its success, so
  it tries no other carrier.
- **A snapshot**: lost when its RTC leg was refused `rate-limited` and its WS leg is refused by the
  server.
- **A lifecycle event**: the `overloaded` NACK keeps its first-hop wait, and it is written again at
  the wait's deadline, up to three times (read in #1029's README; not run).
- **A player's intent**: an ordinary player sends few, so its own bucket is never near the limit.

## The arithmetic at the game's own rate

At the ceiling: a room of N players whose poses all reach the director 20 times a second. The
director's own sends are 20 x N pose events a second, one snapshot and a fifth of a heartbeat.

| Players | Director's own sends a second | RTC takes | To WS | The server passes under #1029 | Refused at the server         |
| ------- | ----------------------------- | --------- | ----- | ----------------------------- | ----------------------------- |
| 2       | 41                            | 20        | 21    | 20, after a burst of 40       | About 1 a second after ~33 s  |
| 3       | 61                            | 20        | 41    | 20                            | About 21 a second, a third    |
| 4       | 81                            | 20        | 61    | 20                            | About 41 a second, half       |
| 6       | 121                           | 20        | 101   | 20                            | About 81 a second, two thirds |

At 15 poses a second a player the same sum gives 31 own sends a second for two players, 11 of
them to WS and none refused; 46 for three, 26 to WS and about 6 a second refused once the burst is
spent, after about 7 s; 61 for four, 41 to WS and about 21 a second refused. So the first room size
that loses director sends is three at either rate. From five players the layout is a tree, and the
director republishes only its own pose and its neighbours', at most six players' worth, the
table's last row, whatever the room's size up to fifteen.

On `main` nothing is refused at any of these sizes: both carriers carry everything, and what is
lost is only a WS copy that arrives after a later RTC copy of the same stream.

## Does the loss matter to the game

- **Between direct peers the pose event is a second copy.** It carries the same `PlayerPose`, and
  on a player's page it writes the same remote-player map the data-channel `player-pose` writes,
  under the same sequence guard (`messages/arena-director-peer-message.ts`,
  `messages/use-arena-peer-message-acceptance.ts`). It also writes the pose into the page's copy of
  the snapshot, which the director's snapshot replaces at most once a second. So in a room below
  five, where every pair has a channel, a lost pose event changes little (read; not run with
  events withheld).
- **Between players with no channel the pose event is the pose path.** From five players the lane
  reaches only tree neighbours, so a player sees a non-neighbour move through the director's event
  or, failing that, through the snapshot once a second. A refused pose event there is a visible
  stutter (inferred from the read; not run).
- **Shot, hit and pickup events** are the director's verdicts. A lost one is a missing tracer or
  effect; the state converges through the next snapshot (inferred).
- **The heartbeat is the exposure.** A peer holds the director fresh only on heartbeats it
  received, each good for 10 s, one sent every 5 s. Two refused in a row make the director stale
  on that peer, which then stops sending it pose intents and sends its shots on the peer lane
  instead (read: the gates in `use-arena-presence-actions.ts` and `use-arena-combat-actions.ts`).
  The director's load then falls and its heartbeats pass again, so it oscillates (measured at
  three, four and eight players on #1029; see the runs).

## The runs

`tests/playwright/ar-eye-hunter/director-send-rates.spec.ts`, opt-in, on no lane
(`npm run perf:ar-eye:director-send-rates`). One machine, macOS, 12 CPUs; the game's server on the
in-memory profile and the built SPA; every player in a browser process of its own, 480 by 270,
rendered on the GPU (`RALLAR_DIRECTOR_SEND_RATES_GPU=1`). Every player joins one room, the director
starts a three-minute match, and the window is 60 s of it. The players stand still, which changes
nothing: the pose is sent whether or not it changed. The server's counts are read once a
second, so "in 60 s" below is the minute to within a second. Every figure is read outside the product:
the frames at each page's sockets, and the server's admin capacity counts before and after.

`main` below is this branch with `main` `984686015` merged (`3958489ec`, and `cdc3781ac` for
three players); the first four-player run was on `5fe6eada4`. #1029 is `c6b12a2b8`, default caps, in a detached checkout with the
measurement's files copied in. The load average at a run's start was between 2 and 31, and it is
in each record; it was 31 for two players on `main` alone, whose figures match the two-player run
on #1029 at 17. The records are in the sessions' shared notes folder, `p13-director-runs/gpu-*.json` and, for
the first four-player run, `gputrial-n4.json`.

| Players | Build  | Pose intents a second, each other player | Pose events offered a second | By RTC | By WS | Server, in 60 s    | Pose events a peer received | Snapshots | Heartbeats | Longest heartbeat gap |
| ------- | ------ | ---------------------------------------- | ---------------------------- | ------ | ----- | ------------------ | --------------------------- | --------- | ---------- | --------------------- |
| 2       | `main` | 18.2                                     | 36.4                         | 19.9   | 16.5  | would refuse 0     | 100 %                       | 26 of 26  | 12 of 12   | 5.0 s                 |
| 2       | #1029  | 18.2                                     | 36.6                         | 19.8   | 16.8  | refused 0          | 100 %                       | 28 of 28  | 12 of 12   | 5.0 s                 |
| 3       | `main` | 18.0                                     | 54.4                         | 19.9   | 34.5  | would refuse 873   | 100 %                       | 28 of 28  | 12 of 12   | 5.0 s                 |
| 3       | #1029  | 16.4                                     | 50.8                         | 19.9   | 31.0  | refused 714        | 77.0 %                      | 17 of 28  | 9 of 12    | 15.0 s                |
| 4       | `main` | 17.2                                     | 69.3                         | 19.9   | 49.4  | would refuse 1,774 | 100 %                       | 27 of 27  | 12 of 12   | 5.1 s                 |
| 4       | `main` | 17.3                                     | 69.8                         | 19.9   | 49.9  | would refuse 1,827 | 100 %                       | 24 of 24  | 12 of 12   | 6.0 s                 |
| 4       | #1029  | 14.5                                     | 61.0                         | 19.8   | 41.2  | refused 1,450      | 61.4 %                      | 17 of 27  | 8 of 12    | 15.0 s                |
| 4       | #1029  | 15.2 from two players, none from one     | 48.3                         | 19.8   | 28.5  | refused 656        | 77.8 %                      | 19 of 27  | 6 of 12    | 15.0 s                |
| 8       | `main` | 13 from three players, none from three   | 54.4                         | 19.8   | 34.6  | would refuse 997   | 99.8 % on six peers         | 26 of 26  | 12 of 12   | 5.0 s on six peers    |
| 8       | #1029  | 11.6 from five players, 0.9 from two     | 74.1                         | 19.5   | 54.6  | refused 2,276      | 49.0 %                      | 17 of 24  | 6 of 12    | 15.0 s                |

What the runs show:

- **Hardware rendering reaches the game's rate; software rendering does not.** With the GPU a
  player sent the director 17 to 18 poses a second, inside the 15 to 20 the gate gives at 60
  frames a second. The earlier software-rendered runs reached 14, 7 and 3 a second a player at
  two, four and eight players, so the director never offered more than 31 a second and nothing
  was refused; those runs (`main-*`, `caps-*` in the same folder) say nothing about the caps.
- **The RTC limiter holds at 20 a second and the rest goes to WS**, in every run.
- **Two players lose nothing.** 17 sends a second reach the server, under its 20.
- **Three players are the first size that loses sends.** `main` counted 873 sends over the send
  rate in the minute and every peer received every send. #1029 refused 714: each peer received
  77 % of the pose events, 17 of 28 snapshots and 9 of 12 heartbeats, the longest heartbeat gap was
  15 s, and both peers held the director stale once, for five seconds.
- **Four players on `main` offer the server 50 sends a second.** `main` counted 1,774 and 1,827
  sends over the send rate in the minute, which is 30 a second less the burst of 40: the read's
  arithmetic. Nothing is refused on `main`, and every peer received every send. The director's WS
  bytes were 235 kB a second against the byte bucket's 256 KiB; none was counted over.
- **Four players on #1029 lose 39 % of the pose events, and the director goes stale.** The server
  refused 1,450 sends in the minute. Each peer received 61 % of the pose events, 17 of 27
  snapshots and 8 of 12 heartbeats. The longest gap between heartbeats was 15 s, against the 10 s
  a peer holds the director fresh, and 10 of each peer's 60 freshness samples read stale.
- **It oscillates.** Twice in that minute the peers held the director stale and stopped sending
  it pose intents. Its offer fell from 70 a second to 18 for five seconds, its own pose alone;
  its heartbeat then passed, the peers resumed, and the refusals returned. In those seconds a
  peer's shots go on the peer lane, not to the director.
- **The second four-player run on #1029 repeats it with a smaller load.** One of the three other
  players sent its poses to two peers and not to the director for the whole window (11 intents in
  the capture; cause not found, and nothing ties it to the caps). So the director offered 48 pose
  events a second, not 61. The server still refused 656 sends; each peer received 78 % of the pose
  events, 19 of 27 snapshots and 6 of 12 heartbeats, the longest heartbeat gap was again 15 s, and
  the director was stale on its peers twice, for five and for three seconds.
- **The sender is told of a part of its refusals.** By its bound of 10 NACKs a second a
  connection the server sent 495 `overloaded` NACKs and withheld 955 in the first four-player
  run, 499 and 157 in the second, 513 and 201 at three players, 444 and 1,832 at eight.
- **Eight players are a tree, and the director's neighbours alone load it past the caps.** On
  #1029 five of the seven other players sent the director 11.6 poses a second each. It offered 74
  pose events a second and the server refused 2,276 sends in the minute. Every peer received 49 %
  of the pose events, 17 of 24 snapshots and 6 of 12 heartbeats; the director was stale on every
  peer three times, 13 or 14 of each peer's 60 freshness samples. The layout changed during the
  window (two pages went from three ready peers to one), which is why two players sent the
  director a pose for a few seconds only.
- **The eight-player run on `main` is the weakest.** Three of the seven other players sent the
  director pose intents throughout; it offered 54 pose events a second and `main` counted 997 over
  the send rate. One of the eight pages stopped sending and receiving ten seconds into the window
  and its figures are left out of the row; the cause was not found.

What the runs do not show: a real network, since every page is on one machine's loopback; a
room of five, six or seven; a match longer than a minute; what a player sees, since nothing looked
at the rendered scene. Each row is one run of one minute; four players have two rows on each
build.

An earlier run on #1029 with the send rate lowered to 5 a second and a burst of 10, software
rendered at four players, refused 348 sends: each peer received 82 % of the pose events and 8 of
12 heartbeats, with a longest gap of 10 s and no stale sample. The default-figure run above
replaces it as evidence.

## The question for the maintainer

Ruled on 2026-12-05, after this document was written: option 1, "One pose frame a tick
(Recommended)", and, asked next, a slice that scopes the limits by stream so the heartbeat has a
bucket of its own, "Yes, queue a slice". They are queue items 37 and 38 of the plan, each design
first; #1029 stays unmerged until item 37 is on `main`. The question as it was put:

**What carries the director's pose feed once the WS caps are enforced?**

What the choice has to respect:

- AR Eye's director is the one sender in the repository's games that the caps would refuse in
  ordinary play. It is refused from three players, because 20 own sends a second leave by RTC and
  the WS server passes 20 more. Measured: counted over the rate on `main` from three players,
  refused on #1029 at three, four and eight.
- The refusal is not selective. The director's heartbeat and snapshot leave by the same page and
  the same WS session as its pose events, so they are refused in the same proportion.
- The pose feed is not waste to delete: from five players it is the pose path between players
  with no channel to each other.

The options:

1. **The director sends one pose frame a tick, as a live publication (my proposal).** The director
   keeps the latest pose of each player it hears and publishes them together on a `live` channel
   with a publication cadence, 100 ms for example, each frame superseding the last. Its own sends
   become about 11 a second at any room size (10 frames, the snapshot, the heartbeat), all inside
   the RTC limiter, so none reaches the WS bucket. One frame is about 1.9 KB a player, at most six
   players' worth. It is a change to the game and to Rallar Game's director channel, which is
   declared `notification` today (`packages/shared-web/game/authority/rallar-game-authority-client.ts`),
   and it makes the director's feed the first game user of the publication stage. Cost: a
   non-neighbour's pose is up to one cadence older; a slice of its own with its own tests; #1029
   waits for it. No ALM limit changes.
2. **Scope the limits by stream: the RTC limiter by sender and channel, the server's send bucket
   by sender session and topic.** The heartbeat and the snapshot then have buckets of their own,
   which closes the heartbeat exposure for every app, not only this game. It does not carry the
   poses: the event stream alone is 45 to 60 a second at three players against 20 by RTC and 20 by
   WS, so pose events are still refused from three players. Cost: a change to the shared ALM
   limiter and to the caps' ruled shape, and a sender multiplies its allowance by opening topics
   unless the topics a session may open are themselves bounded.
3. **Raise the figures.** Either the RTC limiter, so the director's sends stay on RTC (120 a
   second covers six players' worth), or the server's send rate and send bytes for the deployment
   that hosts AR Eye, through `RALLAR_WS_CAPACITY_LIMITS_JSON` with no code change (about 100 sends
   and 470 kB a second for six players' worth at the 4.7 kB a WS frame the runs measured, against
   the ruled 20 and 256 KiB; this option was first put with 310 KB, from the 3,058-byte envelope). Cost: the RTC
   figure is what bounds the relay load one sender puts on every peer of the tree, and nothing has
   measured what a peer bears at six times it; the server figure stops being the ruled default in
   the one deployment that has a game.
4. **Change nothing and state the room size.** #1029 merges as it is and the limits page says AR
   Eye's director loses pose events, snapshots and heartbeats from three players. Cost: with two
   heartbeats in a row refused a peer holds the director stale, stops sending it pose intents and
   sends its shots on the peer lane; the runs measured that at three, four and eight players, a
   heartbeat gap of 15 s and the director stale on every peer one to three times a minute. I do
   not think the game is playable in that state, and list the option because the ruling's own
   examples include it.

Options 1 and 2 are not exclusive: 1 removes the load, 2 protects the heartbeat of any future
director that sends too much.
