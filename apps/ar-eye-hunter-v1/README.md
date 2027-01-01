# AR Eye Hunter browser app

`src/main.tsx` configures the browser facade, auth storage and Temporal, then
mounts `src/app.tsx`. App composes the existing arena presentation, operations,
match result and diagnostics surfaces in `src/arena-ui/`.

## Read-first runtime map

Start at `src/game/arena-runtime/use-rallar-arena.ts`. It constructs the hook
inputs from React-owned state. `src/main.tsx` creates the page's one clock
(`src/game/arena-page-clock.ts`), and the runtime, the scene and the panels read
it: the match clock, the server's time, for everything a match dates or judges;
the device's date for a start's age, notices and diagnostics; elapsed time for
frames and waits (D1207). The runtime families have these entry and exit owners:

| Flow                                         | Entry and policy                                                                                                                                                                                | Result and cleanup                                                                                                                                                             |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication and room selection            | `actions/use-arena-session-actions.ts` uses the browser auth/rooms facade                                                                                                                       | `transport/use-arena-connection-session-lifecycle.ts` starts the session, publishes connection state, and owns subscriptions/timers                                            |
| Match lifetime                               | `match/use-arena-match-runtime.ts` creates one match for the current room/generation                                                                                                            | Cleanup stops that match; asynchronous continuation checks session identity and generation                                                                                     |
| Director appointment and capability delivery | `match/use-arena-director-appointment.ts` owns attempt identity and the WS delivery subscription                                                                                                | `match/to-director-attempt-state.ts` projects lifecycle evidence; `arena-ui/diagnostics-drawer.tsx` shows it beside appointment status                                         |
| Match inputs and intents                     | `match/create-arena-match-runtime.ts` registers envelope callbacks; `match/acceptance/accept-arena-match-input.ts` and `accept-arena-match-intent.ts` validate the sender and apply game policy | Shots and judged hits leave in the match's tick (`match/arena-combat-tick.ts`); hit/pickup snapshots publish through their captured match after rechecking room and generation |
| Incoming presentation events                 | `messages/use-arena-director-message-acceptance.ts` and `use-arena-peer-message-acceptance.ts` receive typed game messages                                                                      | Canonical director output applies accepted state; peer receive validates the only raw fallback (scoped accepted shots) before shared shot projection                           |
| Outgoing snapshots and diagnostics           | `transport/use-arena-network-transport-support.ts` owns snapshot scheduling; `actions/use-arena-diagnostic-actions.ts` owns explicit diagnostic refreshes                                       | Current-generation checks guard publication; `actions/read-http-probe.ts` releases abort listeners and timeout                                                                 |
| AI proposal lifecycle                        | `ai/start-arena-ai-director-schedule.ts` owns generation timers                                                                                                                                 | `ai/generate-arena-ai-director-output.ts` validates a proposal before accepted event publication; schedule cleanup rejects late work                                           |

One tab of a session is connected at a time, and only while it is visible.
`transport/use-arena-connection-session-lifecycle.ts` answers the two ends the
platform does not repair (D1158):

- The page was hidden, frozen or offline for too long. The last frame of the arena
  stays, and shared-web's `startRejoinAfterSuspension` enters it again once the
  page is visible and online. If the arena is gone, a notice says so. If it could
  not return within 15 minutes of trying, the player is asked. A player who leaves
  the arena meanwhile is out at once; the page tells the server when it is back
  (D1205).
- Another visible tab took the connection. The page leaves its arena, closes the
  operations panels, whose own reads would connect it again, and shows
  shared-react's `disconnection/tab-disconnection-notice.tsx` until its player
  presses Reconnect.
  It never reconnects by itself, so two visible tabs do not take the connection
  from each other in turns.

A dropped socket that the platform reconnects leaves the arena running. Once it has
been closed for 7 s (shared-react's `disconnection/use-long-reconnect.ts`), the
link chip reads "Rejoining arena..." and the line over the arena "Reconnecting...",
until the socket opens again.

Capability delivery reuses the shared message handle. Appointment completion
does not end delivery observation. Replacement, network-generation end and
unmount unsubscribe from observation without cancelling the message. Transport
acceptance and acknowledgement are hop evidence; loss of observation is shown
as observation lost. The shared registry remains the lifecycle authority.

Behavior tests live in `packages/tests/ar-eye-hunter-v1/`. The authenticated
Playwright delivery test in `tests/playwright/ar-eye-hunter/` uses the real arena
controls and an explicitly enabled API-v1 memory fixture on port 8080. The app
Playwright configuration serves the SPA on port 5186. Its desktop delivery project
checks authenticated diagnostics, and its three mobile projects retain the
landscape controls and portrait rotation checks. No database migration is
required for that fixture.

The director sends the shots, judged hits and enemies' hits of its room as one message each 125 ms
(`match/arena-combat-tick.ts`, D1358, D1365), so that it stays below the 20 sends a second
its RTC connection hands on. Every other director event, and the end of the match,
sends the open tick first (`match/create-arena-match-handle.ts`). While the page
hands its room over, leaves it or goes to another, nothing waits for a tick. In a hidden page a
browser may run timers late: the next shot or hit then sends the overdue tick.
At its highest pace the director sends about 19.5 a second. Another steady message of
its own would bring late messages back, so what it sends often goes into the tick.
A tick too large for one message is divided. The arena snapshot after a hit does
not wait for the tick, but reaches only players with a direct connection.

The raw accepted-shot fallback carries its full `roomRef` on the payload. Its
combat-lane listener belongs to `match/use-arena-match-runtime.ts`, validates the
current full room and match generation, and releases on match teardown. Both raw
and director accepted shots use `messages/arena-director-peer-message.ts` for the
same state projection, including deferred ownership checks. Motion uses canonical
game presence. Hit, pickup and match-start actions use canonical game intents,
including the director's local receiver; unused raw intent sends were removed.
A guest's shots and hits live `HIT_MAX_AGE_MS`, 1.5 s (D1391): the director
refuses an older hit, so repeating one is useless. A shot has no such age limit;
one that is lost is not drawn on the other pages.
A pickup intent claims its pickup for `PICKUP_CLAIM_TTL_MS`, 4 s
(`{ resourceId: pickupId, ttlMs }`, D176): the claim outlives the director's
verdict until then, so a claimant the director refuses, or one that leaves,
blocks a 12 s pickup for 4 s, not the 30 s command default. The first
hunter's intent reaches the director, and a hunter whose intent finds the pickup
already claimed reads `held-by-other` and sees a `pickup-taken` activity
headline for its 2.8 s (`ARENA_EVENT_HEADLINE_MS`): a local event holds the
headline until it expires, so the snapshot or director event that follows, usually
the winner's own pickup, does not replace it. The director's own pickups are
routed locally and claim nothing.
Limits of the pickup claim: the loser still plays the pickup impact, sound and
haptic at send time, before its result arrives; losing to a director-hunter
shows nothing, since the director's local pickup claims nothing and the
director refuses the remote intent `pickup-unavailable` with no headline; and
pickup intents go over WS only, one server hop where they were RTC-first, with
no RTC path while WS reconnects.
A player's position goes to the director over their direct link. When that link
does not take it, `match/arena-pose-relay.ts` sends the newest position through the
other players' links, at most ten a second, and never over the WebSocket (D1325).
Limits: a player with no open direct connection at all is not visible, their hits
are refused, and in a room of three or more they see nobody move. A healthy player
whose only way to the director runs through such a player receives or sends little
or nothing (2 of 4 trial runs with 6 players).
The generic game envelope still identifies rooms by `roomId`; this app fallback
repair does not claim full scope isolation for that separate shared protocol.

Damage that the host has accepted stays, for guests as for the host: an older position message that arrives after the
damage does not take it back (D1362).

The host judges a guest's shot at the position the guest's page checked it against, at most 150 ms back and only at
positions the host held itself, or between two of them for one that did not reach it (`match/arena-held-places.ts`,
D1368). So a player can be hit just after leaving that place on the host's screen. Limit: a page draws other players about 75 ms behind the position it checks shots against, so a shot exactly at a running figure can miss (ruled to stay, D1436).

An eliminated player comes back after 1.65 s at a spawn point. The player's own page and the director's page
apply the same rule, `toRespawnedPlayer` in `packages/ar-eye-hunter/simulation.ts`, and its result depends only on the
elimination, so they agree without waiting for each other and a player also comes back while no page directs (D1332).
Limit: a page that draws fewer than 20 frames a second moves its player more slowly, while attacks, damage and the
wait for a respawn keep their pace, because one frame moves a player by at most 50 ms of time. Sprinting covers 11.4
units a second at 20 frames a second and more, 5.7 at 10 and 1.1 at 2.

## API deployment origins

Before rolling out the generic API profiles, explicitly include
both addresses of the game (`docs/production-deployment.md`, "Public addresses") in the API deployment's comma-separated
`CORS_ORIGINS` allowlist, together with every other verified browser origin
sharing that API. Local browser tests use their explicit local SPA origin.
Production API profiles no longer carry application deployment origins. An empty
allowlist grants no cross-origin access; the hardened profile refuses startup
until an explicit nonempty HTTPS allowlist is supplied. This is a deployment
configuration requirement, not an instruction to change live infrastructure.

## Optional tournaments

Tournaments are disabled by default. The browser runs casual rooms against
`apps/api-v1` without tournament classification requests or tournament controls.
To enable tournaments, set `VITE_ARENA_TOURNAMENTS=true` when starting Vite or
building the app, and use `apps/ar-eye-hunter-server-v1`, which composes API-v1
with the AR Eye tournament routes. With tournaments enabled, classification
failures remain blocking; they never silently select casual authority.
The existing full-stack Playwright fixture explicitly enables tournaments.
