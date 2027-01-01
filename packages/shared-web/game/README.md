# Shared-web game helpers

`mod.ts` is the package entrypoint. `match.ts`, `envelopes.ts`, and
`authority-match-support.ts` are intentional public boundaries whose names
match the capabilities callers construct or validate. Private collaborators
are grouped by the owner that makes each runtime decision:

- `authority/` adapts the shared authoritative-game protocol to browser clients
  and match standings.
- `director/` elects, appoints, and tracks the peer that currently directs a
  match. Its relay runtime forwards director-owned traffic.
  `director/room-director-succession-runtime.ts` (`RoomDirectorSuccessionRuntime`)
  drives a room's epoch-fenced director succession for a browser seat: it claims
  a lost seat by the shared succession rule, watches the room's director change,
  and hands the room to another session (`appoint`), configuring succession first
  in a room without it. A command the room refuses is answered as a value
  (`Either`, with the room read back), not thrown. `PLAYER_HOSTED_ROOM_DIRECTOR_POLICY`
  beside it is the policy a player-hosted room uses. Dropworks claims seats with
  it; AR Eye hands its director over before a reload with it. It is imported by
  path, outside `mod.ts` and the `rallar.ts` aggregate.
- `match/` owns match lifecycle, public status, capability publication,
  diagnostics, and director-aware egress.
- `transport/` owns game envelopes, RTC lane policy, presence egress, and the
  canonical game send result.

## Match lifecycle

1. `createRallarGameMatch` constructs each completed owner in `match.ts`; the
   returned handle delegates directly to those owners.
2. `match/rallar-game-match-lifecycle-runtime.ts` starts the director relay and
   registers room, people, director, RTC, capability, input, and snapshot
   subscriptions.
3. `director/rallar-game-host-election-runtime.ts` records explicit capability
   reports and admitted remote reports. `election()` derives the current host
   from that owned state. Reports are dated and judged by the match's required
   `nowEpochMs`, the time its pages share, so pages with wrong device clocks
   elect the same host.
4. `appointIfElected()` passes that election to the completed appointment
   runtime, then refreshes status from the appointment result. `refused` says
   that the server judged the room's members and the presence leases that had not
   ended, and said no. Ask again once the room changed, and also slowly while it
   did not: a lease can end with no new revision of the room. `failed` may be
   tried again soon.
5. `stop` marks the status stopped, releases the subscription scope, and stops
   the relay once through the lifecycle owner.

## Message and egress routing

1. `envelopes.ts` defines and validates the public envelope contract.
   `match/rallar-game-match-routing-runtime.ts` owns sequence admission and
   routes accepted presence, input, snapshot, and relay envelopes. Events take
   no sequence check: the relay's output type is edge-ordered, so it hands the
   director's events over once each, in send order, whichever carrier each came
   over. When it gives one up, the match starts a sync request to the director
   (reason `event-order-gap`) and does not wait for it, unless the gap is one
   the sender said is over (`ended-at-sender`), most often a lost unreceipted
   event; the next snapshot repairs that one. The director answers a burst of
   sync requests with one snapshot, read and sent 250 ms after the first
   request. The match's `requestSync` on the director's own page always runs
   `onSyncRequest` while the director is fresh (a stale director's returns
   `no-director` first). When the match has a `readSnapshot` it also joins the
   same window, and its `sent` means a snapshot will be read and sent when the
   window closes; if the relay refuses, the match returns that refusal
   (`stale-director` as `no-director`). Without a `readSnapshot`, `sent` means
   only that `onSyncRequest` ran. That snapshot comes from the relay's
   `readSnapshot`, so it is sent only while the director's session holds a
   non-spectator role in the room. A `requestSync` made while the match knows
   no fresh director returns `no-director` and is held: the match sends the
   latest held request on the next director status that shows a fresh
   director, without waiting for a peer. A member that reloads more than one
   heartbeat TTL after the appointment meets this case, because its director
   looks stale until the first heartbeat reaches its relay.
2. `match/rallar-game-match-status-runtime.ts` owns lifecycle flags, director
   freshness recovery, egress state, and status observers.
3. Director-owned input is handled locally or relayed by
   `director/rallar-game-director-relay-runtime.ts`. An intent sent with a claim,
   `match.sendIntent(intent, { resourceId, ttlMs })`, is relayed exclusive on
   that resource for `ttlMs`, whatever the director then decides, and returns
   `held-by-other` when another session holds it (D176); `{ ttlMs }` alone claims
   nothing and ends the intent after that time (D1391). An intent the director
   handles locally claims nothing.
4. Match and presence egress select the required RTC lane, make any explicit
   recovery send, and return the canonical `RallarGameSendResult`. Its `ws` field carries a
   `RallarMessageHandle`; admission-dependent decisions await its lifecycle before reporting sent.
5. `match/rallar-game-diagnostics-runtime.ts` reads the completed status,
   election, appointment, readiness, and transport owners to assemble the
   public diagnostics value.

## Live channel

A match that declares `livePublication` opens a `live` room channel of type `<topicId>.live.v1` on
each start (`match/rallar-game-live-channel-runtime.ts`). It carries the director's high-rate
latest values, such as a frame of every player's pose, beside the events that must each arrive.

- Only the fresh local director publishes: `match.publishLive(value)` stamps a `live` envelope with
  the director epoch and stages it on the channel's one stream. The publication policy paces the
  stream; a newer value replaces one still staged, so `sent` means staged, not delivered, and names
  no transport. A match without `livePublication` answers `skipped`.
- A receiving page hands a value to `onLive` only when it targets the match's room, its carrier's
  sender is the envelope's, and it passes the fresh-director, epoch and sequence checks events and
  snapshots pass. The newest value wins: one no newer than a value already handed over is dropped.
  `onLive` is called as each value arrives, also while an earlier call has not ended (D1524).

## Match time

`createRallarGameMatchClock` (`match/rallar-game-match-clock.ts`) gives every page the same time to play
and draw by, the server's. It runs on without a server reading and never backwards after its first one
(D1233). Pass its reading to `createRallarGameMatch` as `nowEpochMs`. Presence, leases and deadlines are
not judged by it, but as the next section says.

This clock can stand still, for as long as a new reading puts the server behind it. So the length of a
frame, a send limit, and any other duration on one page use elapsed time (`performance.now()`).

## Spectator authorization

`match/rallar-game-participation.ts` reads the current scoped session's participation: `present` with
its role, `absent`, or `unknown`. Presence leases are server times, so it judges them by the latest
server time the page can prove (`deadlineAfter(0)`), never by the device clock; without one, which
the page has only while it is disconnected, the answer is `unknown`. Egress, receive routing, and
appointment require a present non-spectator, so they wait or answer `not-ready`; a caller that holds
state keeps it while the answer is `unknown`. Match egress and appointment exclude spectators;
receive routing rejects their gameplay messages before application callbacks. Full `GroupRef` identity travels in game envelopes and is checked on WS and RTC input,
so matching group IDs in different applications or workspaces cannot share authority.

A watcher can request a browser-director snapshot using the reserved
`rallar.game.snapshot-request.v1` type. `packages/shared/rallar-game/snapshot-request.ts` validates
the entire relay, sender, scope, and bounded diagnostic payload before the server permits that
read-only request. An application-selected message type does not grant spectator write permission.
Server-authoritative clients hydrate through their application's authorized read surface; their
command and peer-publication paths remain disabled while watching.

## Showing the room

The room's snapshot expires after 60 s without news, and `rooms.state().currentRoom` is then empty until the server
answers. Read `rooms.state().shownRoom` where the game shows the room, and where it resets what it shows because the
room is gone, so that a short outage does not clear the match from the screen. Read `currentRoom` for everything that
sends, accepts, appoints or changes (D1363,
[`docs/decisions/alm/d962-onwards.md`](../../../docs/decisions/alm/d962-onwards.md#d1363)).
