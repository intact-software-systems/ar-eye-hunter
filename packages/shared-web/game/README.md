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
   from that owned state.
4. `appointIfElected()` passes that election to the completed appointment
   runtime, then refreshes status from the appointment result.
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
   `held-by-other` when another session holds it (D176); an intent the director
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

## Deadlines while the server time is lost

`match/rallar-game-deadline-countdown.ts` (`RallarGameDeadlineCountdown`) counts one keyed deadline
down by the page's live server time. When the page loses that time, as it does while its tab is
hidden, the count goes on by elapsed device time (`performance.now`) since the last reading, never by
the device's wall clock. It adds the server clock's own uncertainty and drift allowance, so a deadline
is over late, never early. At worst that is 0.69 s for a deadline 60 s after the last reading, 0.93 s
for 180 s and 1.17 s for 300 s. The page's own tick, the slowed timers of a hidden tab and any time the
device sleeps come on top. A page that never knew the server time under a key has
no reading for it. Presence does not use it: a lease needs the live server time.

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
