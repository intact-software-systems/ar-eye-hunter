# Shared Game Night across independent Rallar games

Table and Cards should consume the same Rallar capabilities independently.
Game Night should compose them into one evening. This proposal authorizes no
code, data, protocol or storage migration. Existing Table games and invitations
keep working throughout.

## What players should be able to do

Six friends join one evening from a QR code without creating accounts. Two play
Checkers in Table while four play Hearts in Cards. A TV shows the board, the current
trick and scores for the invited group. A player reloads Cards and gets their own hand back. After
the games, the players return to the same lobby, swap activities and play again.
Nobody scans a second invitation. Closing one court leaves the other match intact.

Use this as the release exercise across three distinct HTTPS origins. Start with
Checkers and Hearts because the first already supports Game Night and the second
requires four private views. Both choices are proposed pilot scope.

## Who can find a party, game or tournament?

This is the shared audience proposal for Game Night,
[Cards](https://github.com/intact-software-systems/ar-eye-hunter/pull/1520),
[Rallar Party](https://github.com/intact-software-systems/ar-eye-hunter/pull/1521) and
[Arena](https://github.com/intact-software-systems/ar-eye-hunter/pull/1517).
Game Night presents host and participant choices for the evening. Standalone
games present the same choices for their sessions. Rallar's existing party,
room, event and tournament features enforce their respective decisions.
Arena displays approved results of those decisions. No SPA owns a second
directory, identity store, permission system or tournament engine.

### Choose the audience

Use these labels in new hosting flows. They describe what a visitor can do.
Map them to the owning feature's controls. Do not introduce a universal visibility
field or change defaults for existing rooms and tournaments.

| Choice                                         | Discovery                                                                                      | Access                                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Private** (default for new Game Night flows) | Absent from public search, previews, counts and recommendations.                               | Only authorized people can view details. An invitation follows the existing admission checks.                                   |
| **Unlisted** (where supported)                 | Absent from discovery.                                                                         | Someone with a direct link may preview or request entry under the source's rules. Explain what the link exposes before sharing. |
| **Public** (explicit opt-in)                   | An approved listing is visible to eligible signed-in viewers in the stated game and workspace. | Visitors still need permission to join, register or watch. Public broadcasting and replay each require separate approval.       |

Before publishing, show the exact audience, listing preview and available
actions. Only an authorized leader, host or organizer may publish their own
resource. Show unsupported choices as unavailable. A failed change must
show the last confirmed state. Never report an activity as private until
the server enforces it. Do not claim that removing a listing revokes links.

### Apply choices at the existing owner

- **Parties and gatherings.** A public party advertises an opportunity to
  play using an approved label and availability. Its roster stays private.
  [Account parties](../../packages/shared/api/parties/party.ts) keep mutual
  friend and invitation rules. Guest gatherings keep their host approval
  flow. Offer a request only where supported. Existing
  [Nearby](../../packages/shared/api/nearby/nearby-room.ts) advertising and
  matchmaking remain separate opt-ins. Neither publishes to Arena. If a safe
  party listing is missing, extend the owning feature before offering Public.
- **Game Nights and game sessions.** The host chooses the evening audience.
  Each court starts private. A public evening can contain a private match.
  A private parent prevents public discovery of its children. Changing the
  game or rotating the court resets publication for the new occurrence. Use
  [room listing](../../packages/shared/api/group-directory/group-directory-listing.ts)
  and existing join rules. Missing listing metadata defaults to listed for
  eligible open rooms. Require explicit publication for Arena and never infer
  it from that default, a QR invitation or a paired screen.
- **Tournaments.** The organizer uses [tournament publication](../../packages/shared-server/rallar-system/tournaments/tournament-publication.ts).
  The [current reader](../../packages/shared-server/rallar-system/tournaments/tournament-reader.ts)
  can return an unlisted bracket by reference. Private therefore needs
  verified audience checks on direct reads, subscriptions, results and links.
  Until those exist, offer Unlisted with an accurate explanation. Keep private
  Table Tournament Night within its event. Listing a bracket does not list
  its rooms, admit spectators or identify entrants.

### Give each player control

**Show me in Discover** starts off, including for hosts and guests. A player
can opt in with a public alias for this listing and appear in activity-specific
player search. No leader may opt in another member. Keep the choice independent
of [friends' online sharing](../../packages/shared/api/friends/friends-request.ts),
Nearby, registration, watching and presence. Respect blocks. Never carry a
choice to another event, court occurrence, replay or account. Explain which
details fellow participants need to see before joining.

Without consent, use anonymous positions where safe. Omit identifiers, profile
links, private titles, presence and identifying results from discovery responses.
Suppress the listing or broadcast if a person can still be identified. A public
label cannot contain a private roster. Manual entrants stay anonymous unless
they can choose for themselves. A private player may keep playing.

On withdrawal, the source stops disclosure and invalidates affected views.
Remove the alias and associations from search, brackets, notifications and
displays. Keep authorized results intact. Recheck on reconnect and reject stale
publication attempts after a roster, host or audience change. A new host
cannot restore another person's consent. Use existing invalidation and access
mechanisms. Never send a private record and depend on the UI to conceal it.

### The Arena directory and event access

Arena lists each approved application once under **Apps**. Its **Games** view can list several activities per application.
Visitors can find the host app without discovering a single event. The signed-in
**Public** audience above applies to live resources only. Never export a
listing, invitation, player alias or display grant to static site content.

### Implementation order across the five plans

Follow the [shared foundation order](./rallar-game-foundation.md#phase-3--integrate-independent-consumers).
The foundation (#1560) lands first and owns reusable UI, middleware,
discovery contracts, API startup and deployment checks. Keep physical-device
validation deferred.

The host uses shared party membership and invitation checks. A public
listing never supplies a guest seat or a display grant.

Game Night lands second, after #1560. Phases 1 and 2 describe the
foundation's shared controls and server checks. Verify those behaviors in
Table and consume them in the host. Keep mixed activities, event creation,
the Checkers adapter and the Game Night Worker here. Cards (#1520) follows,
then Party (#1521) and Arena (#1517).

Read each row as work that can overlap. Phase numbers belong to their own
plans. Start a task when its prerequisites hold, even if unrelated work in
an earlier wave is unfinished. Reassess the next two slices after each proof.

| Wave | Game Night and Cards                                                        | Party                                  | Arena                                     |
| ---- | --------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------- |
| 1    | Verify foundation phases 1–2 in Table. Prepare Hearts rules and hand UI.    | Prepare Trivia rules and phone UI.     | Build Games and Apps together in phase 1. |
| 2    | Run Game Night 3 alongside Cards 1–3. Cards proves Game Night 4.            | Run 1–2 on the existing room APIs.     | Run 2 with Relic Hunters.                 |
| 3    | Deliver Game Night 5 and Cards 4 together using Table as host.              | Prove 3 on six phones and a TV.        | Run 3 through the owning game.            |
| 4    | Reuse the proven launch in Game Night 6. Supply Hearts listings in Cards 5. | Supply Trivia listings in 5.           | Integrate each ready source in 4.         |
| 5    | Evaluate Cards 6.                                                           | Integrate 4 with the independent host. | Prove 5 with one approved exhibition.     |
| 6    | No additional dependency.                                                   | Evaluate 6.                            | Evaluate 6 and 7 independently.           |

**Critical path.** After phases 1–2, verify mixed courts in Table in
phase 3 while Cards proves standalone Hearts for phase 4. Both proofs
must pass before the phase 5 launch. Cards owns the destination and
Game Night owns the host. Run one cross-origin exercise before adding the
independent host in phase 6. Party phase 4 also needs standalone Trivia
and an eligible six-seat court. Its publication can ship earlier.

**Shared work.** Let each application supply approved metadata once for
both Arena views. Coordinate deployment edits at the existing workflow.
Route common UI and middleware gaps to their existing package owners.
Keep one integration test per journey and distinct tests for each owner's
failure cases. Run the mixed-visibility exercise below jointly with Arena
phase 4 as each source becomes available. Check source permissions before
publication even if the other SPA is unavailable.

### Mixed-visibility exercise

Use the existing [party feature](../../packages/shared-web/browser/parties/rallar-party.ts) for account groups.
Rallar Party is the application that runs Trivia. Publishing a group offer
never publishes a game or grants access to its players.

In separate host, participant and outsider browsers, publish a party and
an existing Relic Hunters tournament while keeping the party's Hearts match
private. One party member opts in to appear in the party listing. Another
stays hidden. Verify the outsider sees only the approved party
offer, permitted bracket and opted-in alias. Inspect API responses, live
updates, search totals and TV output. Joining and watching still require
separate admission. Withdraw the alias, then hide the party during a pending
refresh. The tournament remains listed. Reload, use Back and retry a saved
link as the outsider. Verify private details stay inaccessible, an unlisted
link behaves as explained and the invited group can finish the match.
Repeat with private Trivia when available. Neither the listing choice nor
an alias opt-in follows a player into the next game.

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
5. Show audience choices, a preview and the separate player opt-in only
   where supported. Test the default private flow and cancellation with
   a guest. Signing in or transferring a device cannot broaden visibility.

### Acceptance

Verify keyboard and phone entry, focus recovery, screen-reader status,
reload, expired offers and transfer to a second device. The old device loses its
place and the receiving device chooses its own alert consent. Run affected
shared-web and shared-react tests, Table typecheck/build and the guest, visits,
alerts and transfer browser suites. No change to invitation format or storage
scope is required for this slice.

## Phase 2 — Verify participation in shared middleware

Table and Cards use Rallar's scoped membership and session checks.
Only an event launch adds a claimed offer and occurrence. A standalone
room invitation never requires a Game Night lobby.

1. Trace [player verification](../../apps/rallar-table/server/verify-player.ts)
   and [round verification](../../apps/rallar-table/server/verify-round.ts)
   through the authenticated state API to [private event reads](../../packages/shared-server/rallar-system/room-events/read-private-event.ts)
   and [court access checks](../../packages/shared-server/rallar-system/room-events/group-access/read-event-court-fences.ts).
   Keep authorization there. Referees consume authorized API views through
   supported boundaries. They must never import server internals or repeat
   the platform's membership, queue or release algorithms.
2. Verify the returned principal, session, full lobby and court references,
   lifetime, role and occurrence against the requested match. For event play, require a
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
5. Check direct reads as well as directory filtering. Verify access after
   unlisting, revocation and reconnect using the existing
   [listing tests](../../packages/tests/shared-server/rallar-system/group-state/inbox/group-directory-listing.test.ts).
   Keep personal fields out of discovery payloads even for a listed resource.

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

The host uses the same game-owned descriptions as Arena, including the
owning application, activity key and supported entry point. Resolve destinations
from trusted deployment settings. Neither SPA assigns alternative game IDs.
An app listing in Arena cannot establish activity support or authorize a
return destination. Use the game's supported entry points even when Arena
is unavailable.
Keep descriptive metadata separate from live listings and room admission.
Reuse [event formats](../../packages/shared/api/matchmaking/event-match.ts)
and [matchmaking policy](../../packages/shared/api/matchmaking/matchmaking-policy.ts)
for opposing parties. Preserve their agreed activity. Ordinary courts still
need a selection for each occurrence. Use the existing court identity and
[offer and release logic](../../packages/shared/api/room-events/room-event-courts.ts).
Do not turn the opposing-party format into a new universal catalogue or queue.
Ordinary offers currently take the first court with room for the group.
Bind the agreed activity to the existing proposal and check compatibility
in the server allocator before issuing offers. Filtering offers in the UI
would still reserve the wrong seats. Fix the game before offers and change
it only on rotation. Never requeue a group into a different game without
fresh consent.
If this needs an incompatible event contract, stop that slice for review.

### Acceptance

Run Checkers and Hex simultaneously in Table. Queue two groups in reverse
court order and verify each receives its chosen game despite equal capacities. Rotate one court, rename
the event and reconnect both groups. Reject old offers, unsupported variants and
incompatible parties. The other match continues unchanged. Confirm a public
evening does not publish a private court or its next occurrence.

## Phase 4 — Prove independent adoption in Rallar Cards

Use the standalone release exercise in [Cards phases 1–3](https://github.com/intact-software-systems/ar-eye-hunter/pull/1520).
Cards owns the Hearts implementation, private hand delivery, spectator
projection, native result and standalone rematch. This phase checks whether
the shared controls and admission behavior work for a second consumer.
Keep Table's existing transport and build both applications independently.

### Acceptance

Use the same four players and invited watcher test from Cards. Run the
common invitation, recovery and revocation scenarios in Table and Cards.
Confirm both work without Game Night or Arena. Extend shared-react only
for a demonstrated common gap. Keep one test for each distinct failure.

## Phase 5 — Launch across origins and return with a result

Table's host can allocate Hearts alongside Checkers. Keep the event
court in the host scope and link its occurrence to a distinct destination match
with a full room reference. Rallar owns the binding. Neither a bare room ID nor
a matching display name establishes access.

- Each participant uses [RallarRoomEvent](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts)
  through the host UI to accept their own current offer. Recheck party,
  court, occurrence and offer revision. Only the organizer or
  [authorized court director](../../packages/shared-server/rallar-system/room-events/group-access/read-event-court-fences.ts)
  requests release. Transfer a waiting guest only before claiming.
  Recover an active hand in Cards.
  Each event rematch needs a fresh allocation and explicit consent.
- Check the existing [invitation admission](../../packages/shared-server/rallar-system/room-events/invitations/)
  and [guest grants](../../packages/shared-web/browser/rooms/events/event-guest-grants.ts)
  first. A device transfer preserves the participant within one event scope.
  Cross-application access requires a separate authorization decision. Extend
  existing admission only if needed for a short-lived, single-use exchange
  after explicit acceptance. Keep the existing session issuer. Bind each
  exchange to the participant, role, destination, activity,
  occurrence and match. Allow only registered launch and return destinations.
  Keep reusable secrets out of URLs, logs, referrers and browser messages.
  Never copy organizer rights or depend on cross-origin storage. Delegation
  carries no permission to publish a player, roster or match.
- Preserve the event identity and return path. A failed launch offers retry from
  the event after revalidation or releases the seat on expiry. A repeated
  redemption cannot create another seat. A lost response must recover the
  existing assignment. Revocation and rotation invalidate destination access.
- Each referee commits one native [server-validated result](../../packages/shared-server/game/match-result.ts).
  Reuse its [Rallar Match identity](../../packages/shared/rallar-match/results.ts)
  and original finish time on retries. The event owner verifies the bound
  destination, occurrence, attempt and authority before applying evening
  points once through AppInbox. Preserve the accepted receipt across restart.
  Reject a conflicting result or an attempt aimed at another occurrence.
  Never reconstruct native standings, consume a client-uploaded score or
  apply the two-player tournament rules to Hearts. Release after acceptance
  or explicit abandonment. An interruption earns no points.

### Acceptance

Run Checkers and Hearts together across separate origins. Test waiting
guest transfer, rejection of the former device, signed-in players, blocked
navigation, installed-app return, grant replay, wrong destination, event closure
and a lost result acknowledgement followed by restart. Open the same app
from its public landing link while an offer is pending. That visit cannot accept the offer,
redeem a launch or redirect through a caller-supplied return URL.
Show one seat and one
score after recovery. Verify that unrelated application traffic remains isolated.

## Phase 6 — Host the evening in Game Night

A standalone Game Night SPA presents invitations, activity choices,
queue position, organizer controls, standings and return navigation. Room events
continue to own the queue and organizer authority. Both games retain standalone
entry. Use the existing [pairing flow](../../apps/rallar-table/server/create-table-screen-pairing.ts)
as the behavioral reference. Keep its game-specific views in Table. If both hosts
require a shared pairing operation, establish a single owner before enabling the
second host. Do not copy the grant store or rate limiter. TVs have read-only
access to approved event views. A paired TV remains private to the evening.
Arena TV requires an independently authorized exhibition. Clear stale tiles
on rotation or revocation.

Game Night applies evening scoring policy to accepted results and uses
[shared ranking](../../packages/shared/rallar-match/standings.ts) for comparable
scores. Respect native ranks and ties. Hearts rewards fewer penalties and
Trivia rewards more correct answers. Never sum those raw scores.
Keep human and computer categories distinct. Do not import or replicate
[Table totals](../../apps/rallar-table/server/evening-scores.ts). Preserve existing
Table tournaments and [shared tournament controls](../../packages/shared-react/browser-tournament-panel.tsx).
Tournament consolidation is outside this pilot.

### Acceptance

Verify the mixed-visibility rules at the source and share the outsider
check with Arena phase 4. Repeat the six-person evening with
host transfer, a paired TV and a disconnected phone. Swap seats for a second
round. Repeat with one
game offline. Other courts stay usable, stale displays clear and returning guests
retain their identity. Check [display](../../apps/rallar-table/tests/game-night/display.test.ts)
and [standings](../../apps/rallar-table/tests/game-night/standings.test.ts) regressions.

### Optional follow-up with Party phase 4

Release clears seats and advances the occurrence without changing capacity.
For a six-player reunion, verify the
[guest event limits](../../apps/api-v1/src/group-state/guests/register-temporary-room-routes.ts)
and configure a separate six-seat court at event creation. Reserve it for
Trivia through phase 3 selection. After both pilot results are accepted,
release the smaller courts without automatic requeue. Require all six
players to choose Trivia and claim places on the same occurrence. A paired
TV consumes no player seat. Test a declined or expired sixth offer and a
deployment with only the two smaller courts. Stay in the lobby without a
partial launch and preserve standalone play.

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
