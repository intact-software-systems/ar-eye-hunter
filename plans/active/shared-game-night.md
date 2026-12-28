# Shared Game Night across Rallar Table and Rallar Cards

Table and Cards should consume the same Rallar capabilities independently.
Game Night should compose them into one evening. This proposal authorizes no
code, data, protocol or storage migration. Existing Table games and invitations
keep working throughout.

## What players should be able to do

Six friends join one evening from a QR code without creating accounts. Two play
Checkers in Table while four play Hearts in Cards. A TV shows the board, the current
trick and public scores. A player reloads Cards and gets their own hand back. After
the games, the players return to the same lobby, swap activities and play again.
Nobody scans a second invitation. Closing one court leaves the other match intact.

Use this as the release exercise across three distinct HTTPS origins. Start with
Checkers and Hearts because the first already supports Game Night and the second
requires four private views. Both choices are proposed pilot scope.

## Reuse rules for every phase

1. Follow [AGENTS.md](../../AGENTS.md) and the
   [repository standard](../../.agents/skills/rallar-code-writing/references/repo-code-style.md).
   Trace each requirement from the public entry through the current owner and
   its behavior tests. Use the existing operation directly when it fits.
   Drop any planned change already covered by the platform.
2. For a demonstrated gap, name the missing behavior and its consumer in the
   implementation PR. Extend the owning feature only as far as the failing
   scenario requires. Keep policy visible at the decision point, calculation
   pure and effects explicit. No cloned modules, relocated Table code, parallel
   libraries, generic facades or aliases. Apps consume packages directly.
3. Delete unused branches, imports, private helpers and redundant tests in the
   affected path in the same change. Preserve independent behavior coverage.
   Check callers, exports and deployed consumers first. If removing a path
   requires changing a public contract, stored data or supported protocol,
   leave that boundary intact and raise the decision separately. Do not add
   a compatibility layer or dual reads or writes.
4. Review each changed file in full, including support files changed during
   cleanup. Leave unrelated code alone. Run affected behavior tests, typechecks,
   builds and repository checks. Require a visible browser test for changed UI.
   A second implementation of an existing Rallar concept fails review.

Phases 1 and 2 can ship separately in Table. Phase 3 proves mixed activities in one
scope. Phase 4 can start after the first two. Phase 5 needs both 3 and 4. Phase 6
adds a host only after the cross-app journey works. Reassess the next two
slices as evidence changes.

## Phase 1 — Join and resume through shared UI

A Table guest can join, take a seat, disconnect and resume using
shared controls with the current invitations and event service.

1. Exercise [guest entry](../../apps/rallar-table/browser/game-night/guest-lobby.spec.ts)
   and [recovery](../../apps/rallar-table/browser/game-night/recovery.spec.ts) through
   visible controls. Cover missing cases for camera denial followed by paste,
   an expired offer opened from an alert and account switching on one device.
2. Keep [Table admission](../../apps/rallar-table/src/game-night/game-night-admission.ts)
   and [local visit choices](../../apps/rallar-table/src/game-night/game-night-visits.ts)
   specific to Table. Use [guest access](../../packages/shared-web/browser/rooms/events/guest-event-access.ts)
   for the scoped credential, [GuestEventTransfer](../../packages/shared-web/browser/rooms/events/guest-event-transfer.ts)
   for device changes and [RallarRoomEvent](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts)
   for private views, claims and court entry. Keep the existing credential keys.
   Preserve initial `rallar.setup` and separate post-login `rallar.start`.
   Refresh the offer on alert open. Only explicit acceptance may claim it.
3. Compose [shared React controls](../../packages/shared-react/) with these
   browser operations. Use [matchmaking](../../packages/shared-react/matchmaking-panel.tsx)
   for supported searches and [parties](../../packages/shared-react/party-panel.tsx)
   for signed-in parties. Keep guest gatherings distinct. Compare
   [scanning](../../apps/rallar-table/src/qr-scanner.tsx) and
   [seating](../../apps/rallar-table/src/game-night/seating.tsx) with the existing
   controls. Defer new common UI until Cards confirms the same need.
   Take state and actions from the existing owner. Keep
   title parsing, layout, routing and worker click destinations in the app.
   Release camera streams, subscriptions and timers on exit.
4. Prove claim and recovery behavior with the existing
   [event tests](../../packages/tests/shared-web/rooms/events/rallar-room-event.test.ts).
   Each action has one owner. Rendering a second control cannot start a second
   subscription or claim. Keep the SDK usable without React.

### Acceptance

Verify keyboard and phone entry, focus recovery, screen-reader status,
reload, expired offers and transfer to a second device. The old device loses its
place and the receiving device chooses its own alert consent. Run affected
shared-web and shared-react tests, Table typecheck/build and the guest, visits,
alerts and transfer browser suites. No change to invitation format or storage
scope is required for this slice.

## Phase 2 — Verify participation in shared middleware

Both referees can rely on Rallar's admission decisions.
Table remains the first integration test.

1. Trace [player verification](../../apps/rallar-table/server/verify-player.ts)
   and [round verification](../../apps/rallar-table/server/verify-round.ts)
   through the authenticated state API to [private event reads](../../packages/shared-server/rallar-system/room-events/read-private-event.ts)
   and [court access checks](../../packages/shared-server/rallar-system/room-events/group-access/read-event-court-fences.ts).
   Keep authorization there. Referees consume authorized API views through
   supported boundaries. They must never import server internals or repeat
   the platform's membership, queue or release algorithms.
2. Verify the returned principal, session, full lobby and court references,
   lifetime, role and occurrence against the requested match. A player needs a
   confirmed offer, matching revision and active court session. Watchers have
   no player seat. Neither denied nor unavailable verification permits private
   output. If both consumers lack the same check, extend the existing owner
   and its [authority tests](../../packages/tests/shared-server/rallar-system/room-events/room-event-authority.test.ts).
   Keep bounded retries of the full read on throttling, manual redirects and
   direct successful responses on Workers. Never forward bearer credentials.
3. Integrate through [EventCourts](../../apps/rallar-table/server/event-courts.ts)
   and [TableRound](../../apps/rallar-table/server/table-round.ts). Recheck access
   on reconnect, commands and protected publication. Discard pending work if
   the socket, seat or occurrence changed during verification. Keep game choice,
   board projection, rules, clock consequences and socket framing in Table.
   Preserve the existing [endpoint origins and limits](../../apps/rallar-table/server/attach-tables.ts).
4. Retain the existing regression tests
   for [seat replacement](../../apps/rallar-table/tests/game-night/round.test.ts),
   [hidden fleets](../../apps/rallar-table/tests/game-night/battleship.test.ts)
   and [Worker reads](../../apps/rallar-table/tests/verify-player.test.ts).
   Run shared-server checks, Table and Worker builds and the browser rotation
   and fleet scenarios. Delete any now-unused local checks after verifying parity.

### Acceptance

Wrong workspace, revoked watcher, delayed verification and replacement
offer all fail closed. A throttled legitimate player can recover. A released
court cannot leak the previous match. The shared package has no Table imports.

## Phase 3 — Choose an activity per court

Today [Table parses ordinary lobby titles](../../apps/rallar-table/src/game-night/round.ts),
[limits layouts](../../apps/rallar-table/src/game-night/table-layout.ts) and
applies one game to every court. The [event contract](../../packages/shared/api/room-events/room-event.ts)
has an event-level matched activity and court capacities. Neither identifies a
different game for each allocation.

The host offers games from existing app catalogues and trusted
deployment settings. Reuse [event formats](../../packages/shared/api/matchmaking/event-match.ts)
and [matchmaking policy](../../packages/shared/api/matchmaking/matchmaking-policy.ts)
for opposing parties. Preserve their agreed activity. Ordinary courts still
need a selection for each occurrence. Use the existing court identity and
[offer and release logic](../../packages/shared/api/room-events/room-event-courts.ts).
Do not turn the opposing-party format into a new universal catalogue or queue.
The selected game must be fixed before offers and change only on rotation.
If this needs an incompatible event contract, stop that slice for review.

### Acceptance

Run Checkers and Hex simultaneously in Table. Rotate one court, rename
the event and reconnect both groups. Reject old offers, unsupported variants and
incompatible parties. The other match continues unchanged.

## Phase 4 — Prove independent adoption in Rallar Cards

A separately built and deployed Cards SPA offers one complete
four-player Hearts match with its own invitation, shared join and resume UI,
server referee and public spectator view. Cards owns dealing, passing, legal
plays and scoring. Use [Rallar Game](../../packages/shared/rallar-game/mod.ts),
[the browser match lifecycle](../../packages/shared-web/game/README.md)
and [server authority](../../packages/shared-server/game/install-rallar-game-authority-server.ts)
where applicable. Keep Table's existing transport. Cards must not copy its
socket handlers, create another game framework or import Table. Keep game
rules and per-recipient projections local.

### Acceptance

Four separate browsers join Cards without a Game Night host. A fifth
watches. Check delivered messages as well as the UI for hidden cards. Recover
one seat, deny its replaced session, complete the match and start another.
Run both app builds and the same shared admission scenarios against both games.
Use the differences to decide which remaining lobby, alert and match controls
belong in shared-react.

## Phase 5 — Launch across origins and return with a result

Table's host can allocate Hearts alongside Checkers. Keep the event
court in the host scope and link its occurrence to a distinct destination match
with a full room reference. Rallar owns the binding. Neither a bare room ID nor
a matching display name establishes access.

- Check the existing [invitation admission](../../packages/shared-server/rallar-system/room-events/invitations/)
  and [guest grants](../../packages/shared-web/browser/rooms/events/event-guest-grants.ts)
  first. A device transfer preserves the participant within one event scope.
  Cross-application access requires a separate authorization decision. Extend
  existing admission only if needed for a short-lived, single-use exchange
  after explicit acceptance. Keep the existing session issuer. Bind each
  exchange to the participant, role, destination, activity,
  occurrence and match. Allow only registered launch and return destinations.
  Keep reusable secrets out of URLs, logs, referrers and browser messages.
  Never copy organizer rights or depend on cross-origin storage.
- Preserve the event identity and return path. A failed launch offers retry from
  the event after revalidation or releases the seat on expiry. A repeated
  redemption cannot create another seat. A lost response must recover the
  existing assignment. Revocation and rotation invalidate destination access.
- Use [Rallar match results](../../packages/shared-server/game/match-result.ts)
  and [Rallar Match](../../packages/shared/rallar-match/mod.ts) for both pilots.
  Reuse result identity, authority, idempotency keys and standings calculation.
  The [tournament finalizer](../../packages/shared-server/rallar-system/tournaments/tournament-result.ts)
  illustrates server validation for two players. Keep its two-seat rules out of
  Hearts. A result constructor alone cannot guarantee durable acceptance.
  Accept one final result per bound attempt from the authorized referee.
  Identical retries return the same receipt. Reject conflicting or stale reports.
  Keep native scores separate from evening points. Release the court after
  acceptance or explicit abandonment.
  An interrupted match earns no points.

### Acceptance

Test separate origins with guest and signed-in players, blocked
navigation, installed-app return, grant replay, wrong destination, event closure
and a lost result acknowledgement followed by restart. Show one seat and one
score after recovery. Verify that unrelated application traffic remains isolated.

## Phase 6 — Host the evening in Game Night

A standalone Game Night SPA presents invitations, activity choices,
queue position, organizer controls, standings and return navigation. Room events
continue to own the queue and organizer authority. Both games retain standalone
entry. Use the existing [pairing flow](../../apps/rallar-table/server/screen-pairing.ts)
as the behavioral reference. Keep its game-specific views in Table. If both hosts
require a shared pairing operation, establish a single owner before enabling the
second host. Do not copy the grant store or rate limiter. TVs have read-only
access to public projections. Clear stale tiles on rotation or revocation.

Game Night applies evening scoring policy to accepted results and uses
[shared ranking](../../packages/shared/rallar-match/standings.ts) for comparable
scores. Keep human and computer categories distinct. Do not import or replicate
[Table totals](../../apps/rallar-table/server/evening-scores.ts). Preserve existing
Table tournaments and [shared tournament controls](../../packages/shared-react/browser-tournament-panel.tsx).
Tournament consolidation is outside this pilot.

### Acceptance

Run the six-person exercise above including host transfer, a paired TV,
one disconnected phone and a second round with changed seats. Repeat with one
game offline. Other courts stay usable, stale displays clear and returning guests
retain their identity. Check [display](../../apps/rallar-table/tests/game-night/display.test.ts)
and [standings](../../apps/rallar-table/tests/game-night/standings.test.ts) regressions.

## Rollout and decisions before implementation

- Pilot new capabilities per deployment and activity. Start with Table only,
  then allow Cards, then enable the independent host. Observe failed joins,
  expired grants, successful returns, duplicate results and time to regain a
  seat without collecting credentials, private game data or player names.
- Halt new launches on any private disclosure, duplicate seat or incorrect
  score. Revoke affected access, preserve valid return and result processing,
  drain unaffected matches and restore the last proven host for new evenings.
  Exercise rollback before enabling each new origin.
- Keep incoming durable mutations in AppInbox. Exercise conflicts, replay,
  restart and authenticated API behavior with existing black-box facilities.
  Record accepted decisions in the [decision record](../../docs/decisions/README.md).
  Remove this plan when the rollout is complete.
