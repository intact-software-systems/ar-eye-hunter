# AR Eye's director sends one pose frame a tick: the design

Queue item 37 of [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-v1-production-readiness.md) (P13), ruled on 2026-12-05: "One
pose frame a tick (Recommended)". This is the design, written before any product code. Each open
point below is put to the maintainer as its own question, recommended option first; the plan's
section 8 records each question, every option and the answer word for word. A temporary document,
like the others in this folder: it goes when the slice is on `main`, and the plan keeps the record.

Read on `main` `5bd9f043a`. The evidence is `alm-ar-eye-director-sends.md` beside this file.

## What changes

Today the director republishes every pose intent it accepts as one best-effort, edge-ordered
`director-player-state` event (`arena-runtime/match/acceptance/accept-arena-match-input.ts`): 15 to 20
sends a second for each player it hears, its own pose included. The RTC carrier hands on 20 of a
session's own sends a second, the rest go to WS, and the server's send bucket is 20 a second with a
burst of 40. So from three players the director's sends are over the server's rate, and with the
caps enforced (#1029) its heartbeat and snapshot are refused with its poses.

After this slice:

- The director keeps the latest accepted pose of each player it hears, as it already does in its
  snapshot, and on each accepted pose it offers one **pose frame** (every recent pose together) to
  a `live` channel. The publication stage keeps the newest frame and drains at most one a cadence,
  so the director sends one frame a tick whatever the room's size.
- The per-pose event goes. Shots, hits, pickups and the match lifecycle stay events on the
  existing channel, unchanged.
- A receiving page applies each pose of a frame to the same remote-player map and the same page
  snapshot copy the pose event writes today.

What the director's own sends become, at a 100 ms cadence: 10 frames, at most one snapshot and a
fifth of a heartbeat a second, plus its shot, hit and pickup events. About 11 a second and the
events, at any room size, against the RTC carrier's 20. Nothing reaches the WS bucket in ordinary
play, so no ALM limit changes (the ruling).

## Where the director's channel is

The brief points at `packages/shared-web/game/authority/rallar-game-authority-client.ts`. That
client is the server-authority client (WS commands, snapshots and events from a server authority;
Relic Hunters uses it). AR Eye's director does not go through it. Its path is:

- `createRallarGameMatch` (`packages/shared-web/game/match.ts`), whose `publishEvent` goes to
- `RallarGameDirectorRelayRuntime` (`packages/shared-web/game/director/`), which uses
- `rallar.director.createRelay` (`packages/shared-web/browser/director/`), whose output channel is
  declared in `BrowserDirectorOutputChannels.open`: `purpose: 'notification'`, `order: 'edge'`,
  sent best-effort on `rtc-with-ws-fallback` (`BrowserDirectorRelayTransport.sendRoomEnvelope`).

`createRallarGameMatch` has one user, AR Eye (`apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts`).
`packages/shared-web/game/mod.ts` has a public API snapshot. No measured bundle imports
`packages/shared-web/game`; `browser/rallar.ts` (343.6 KiB of a 344 KiB budget on 2026-12-03)
contains `browser/director`.

## The limits a frame meets

- **Size.** A pose event today is 1,867 bytes of payload in a 3,058-byte envelope; the pose itself
  is about 1,524 bytes of JSON, 569 of them the avatar profile. The director hears at most six
  players' worth (from five players the layout is a tree of degree at most five). A frame of six
  whole poses is about 11 KB of payload in a 12 KB envelope, estimated from those figures; the
  build pins the exact bytes in `packages/tests/ar-eye-hunter-v1/arena-live-frame-bytes.test.ts`.
  Against: Rallar Web's 64 KiB payload and 128 KiB envelope, the WS server's 128 KiB frame, an RTC
  receiver's 128 KiB drop. Sixteen players' worth, which the layout does not give, would be about
  30 KB. The publication policy's drain budget is at most 4 MiB; the stage's own limits are 1,000
  values and 4 MiB.
- **Rate.** The RTC limiter's 20 own sends a second, one token a message; a relay forward does not
  draw from it, so a frame relayed down the tree to a non-neighbour costs the director one token.
- **Bytes.** About 120 KB a second of origin envelopes at six players' worth, against about 330 KB
  a second of pose events today (6 x 18 x 3,058).

## The open points

Ruled on 2026-12-05, each as recommended; the plan's section 8 ("Put by #1078") records each
question, its options and the answer word for word. Point 3 was settled by the maintainer's
instruction of the same day and not asked.

1. **The cadence.** The ruling's example is 100 ms. Recommended: **100 ms**, 10 frames a second,
   which leaves about 9 of the RTC carrier's 20 for the snapshot, the heartbeat and the director's
   shot, hit and pickup events. Alternatives: 66 ms (15 a second; 4 left for everything else, so a
   fight's events would spill to WS), 50 ms (the lane's own rate; nothing left), 200 ms (5 a
   second; a non-neighbour's pose up to 200 ms older).
2. **The frame's shape.** Recommended: **whole `PlayerPose`s, each player's latest accepted in the
   last second**, so the receiver uses the one validation (`toValidatedPlayerPose`) and the one
   write it uses today, and a player who stopped sending (left, spectating, disconnected) drops
   out of the frame within a second instead of being repeated forever and kept alive past the
   page's 10 s prune. Alternatives: motion fields only (position, rotation, velocities, `seq`,
   `sentAtEpochMs`), about a third of the bytes, but the receiver must merge it into a held
   pose and has nothing to show for a non-neighbour it holds no pose of until the next snapshot;
   or every pose the director's snapshot holds, which repeats stale poses.
3. **What replaces the pose event.** Settled by the maintainer's instruction of 2026-12-05, "do
   not retain legacy, avoid duplicating code, prefer shared libraries, delete unused code, no
   migration needed": **`director-player-state` goes in this slice**, its producer, its receiver
   and its message kind; the frame is the only director pose path. A mixed room during a deploy: a
   new director's frame reaches no old page (an old page declares no handler for its type, so it
   drops it), and an old director's pose event reaches a new page that no longer handles it; in
   both cases a page sees a non-neighbour move only by the once-a-second snapshot until it
   reloads, and direct neighbours keep the lane.
4. **The channel.** Recommended: **a `live` channel in Rallar Game's match** (`packages/shared-web/game`):
   `createRallarGameMatch` declares it next to the director relay on the same topic, a new type
   (`<topic>.live.v1`) and a new envelope kind; the match handle gains a director-only publish and
   an `onLive` handler whose frames pass the same fresh-director, room and epoch checks as events.
   It grows `game/mod.ts`'s public surface (API snapshot) and no measured bundle. Alternatives: a
   live output on the browser director relay (`rallar.director.createRelay`), which every director
   app could use but grows `browser/rallar.ts` past its 344 KiB budget unless the budget moves; a
   channel AR Eye declares itself through `rallar.messages.room`, with its own director checks,
   which duplicates what Rallar Game already owns; or changing the existing output channel to
   `live`, which cannot carry the receipted lifecycle event and the edge-ordered shot events.
5. **A frame older than a pose the receiver holds.** Between direct neighbours the lane delivers a
   player's pose before the director's frame repeats it. Recommended: **apply each pose of the
   frame through the existing per-player `seq` guard, and skip one whose `seq` is not newer than
   the held pose's**, so a frame never moves a player back and never refreshes a pose the lane
   already delivered. Alternatives: the guard as it is today (an equal `seq` overwrites and
   refreshes `lastSeenEpochMs`); or skip, in a frame, every player the page holds a ready lane
   peer for.

## What is tested, and the acceptance

Test first, in `packages/tests/` and the AR Eye app tests: the director stages one frame for each
accepted pose and the frame holds every recent pose; a player silent for a second drops out; the
receiver applies newer poses and skips older ones; no `director-player-state` is produced or
handled; the live channel's declaration and its fresh-director check in `packages/shared-web/game`;
the frame's bytes pinned. Validation: the AR Eye app and both game builds, the shared-web public
API snapshot, browser bundle boundaries and budgets measured before and after, and the AR Eye
browser lanes.

Acceptance (item 37): the opt-in measurement of item 36 at 2, 3, 4 and 8 players, GPU-rendered,
shows the director's own sends inside the RTC limiter, nothing counted over the server's send rate
on `main`, and nothing refused on #1029 (in a detached checkout of its head with the measurement's
files copied in).
