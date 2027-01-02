# Rallar Architecture

This document records architectural choices that the current code and the
living design notes already make. Each section names the choice and the
alternative that was refused. Longer designs stay in the documents linked
below. Historical implementation plans are not a source for these choices.

## AppInbox owns every incoming database mutation

**AppInbox is mandatory for incoming database mutations**, including all HTTP
and WebSocket client/group/topology, authentication/session/ticket, CRDT
append/admin, and mutating admin paths. The only other path is the transport
admission path: an ALM transport store that
`docs/app-inbox-direct-write-registry.md` holds as `approved`, under the
requirements of "The transport admission path" in
`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`.
AppInbox owns the transaction and retry boundary. The `read` stage loads the
repository decision surface outside the write transaction. Only `compute` and
`validate` are pure, and they produce computed persistence data, not a plan.
Service `write(transaction, computed)` applies it: service write receives the
transaction and never opens or retries one.

One transaction carries one command, except for joins (D1528): players who join
one room together are let in up to 16 at a time, each with its own event, receipt,
notices and answer. A room's presence connects wait at most 15 seconds behind its
waiting joins. Other rooms and other commands do not wait for them.

State/event/receipt/result and final `APP_OUTBOX`/`WS_OUTBOX` rows commit in the
same transaction; write final queue rows directly through
`PSqlResourceInboxRepository`. There is no intermediate mutation outbox. Resource
inbox uses 20 total processing attempts, staged from 1, 2, 4, 8, and 16 ms to
seconds capped at 30 seconds with jitter, plus a separate best-effort fairness
lane for retries more than 30 seconds overdue. Queue locks are coordination-only
and authoritative persisted and shared contracts use mandatory fields by default.

The refused alternative is a handler that opens its own transaction and writes
the database directly. That path cannot retry with a fresh authorization check,
and it splits the durable result from the outbox rows that other servers must
observe.

The canonical contract is
`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`.
`packages/shared-server/README.md` shows where the server assembles it.
`docs/rallar-convergent-state-and-rtc-topology.md` describes how several API
processes converge group state, client state, and RTC topology on one database.

Server-side applications use the public `RallarServerApplication.appInbox`
capability. A trusted registration owns its canonical envelope, logical command
projection, winner-only immutable capture, result binding and domain attempt.
Every claimant registers before workers start, using the same capability
instance exposed by the server facade. All producer processes call
`rallar.start({ queueWorkers })` after registration: startup seals registration
and opens admission even when local workers are disabled. `rallar.start()`
retains its default worker startup. API background-task shutdown closes the same
owner in either mode. Application code does not construct internal clients,
handlers or reservations.

`enqueue` returns a bound durable admission; its `wait()` returns the exact
stored result. `readAdmission` validates and returns pending or completed
admission without waiting. Only a validated miss permits an external proposal;
concurrent misses may generate proposals but only the reservation winner's
immutable facts are retained. `submit` and `readReplay` wait through the same
admission/result path. This preserves WS delivery-track release after admission
while REST can wait for completion. Application effects run after commit.
[The counter example](../examples/server-app-inbox/README.md) demonstrates this
without game policy.

## Convergence uses causal revisions, not a single writer

Once a record is well formed, convergence is optimistic: read without locking,
calculate outside the transaction, accept newer causal state, ignore older
state, and commit with a short compare-and-set. Duplicate delivery is safe when
the receiver can identify it.

The refused alternatives are a process lock, an aggregate-wide transaction
lock, or one designated writer for topology. Any API server can process the
work and deliver the result to browsers connected to other API servers.
`APP_OUTBOX` stays terminal: topology work does not enqueue another mutation.

## Room in the browser, group-state on the server

`room` is the product and browser term. `group-state` is the authoritative API
and server term. The same `groupId` can exist in different application scopes,
so a bare id is not globally unique. Use `GroupRef` or `roomRef` when scope
matters.

Translation happens only in
`packages/shared-web/browser/rooms/room-group-state-translation.ts`. The
refused alternative is using one word for both sides, or translating inside
each call site. One boundary keeps the protocol identity stable and the browser
API readable.

`RallarRoomEntry`, imported directly from `browser/rooms/entry/rallar-room-entry.ts`,
owns the pending destination through authentication and tab reload.
It captures incoming links before startup, gives a newer invitation priority,
removes the code after admission, and fences obsolete account, destination,
and cancellation results. Tab storage records intent; existing server admission
commands decide membership through AppInbox.

Separate per-app restoration and bare-ID saved rooms were refused because they
can replace an invitation with stale or incorrectly scoped state. Both games
consume the shared entry owner and retain their own participation rules.
`examples/browser-startup-room/README.md` shows the browser sequence.

`RallarRecentRooms`, imported from `browser/rooms/recent-rooms/rallar-recent-rooms.ts`, owns
device-local history through Rallar Data. Its store is scoped to the captured principal, application, and workspace. It records only
the ten latest distinct scoped references and visit timestamps after successful entry, with no
credentials or cached claims about access. The owner serializes store lifecycle and local edits;
its pure codec validates persisted history and computes visit/forget changes. Cross-tab history
is latest-value state, so simultaneous edits may replace each other.

History hydration never selects a room. An explicit Return passes the displayed principal to
`RallarRoomEntry.returnTo`; the entry owner rejects stale account/scope selections and runs existing
server admission without a saved code. Forget changes only local history. Storage retry cannot
repeat admission, and neither action enrolls a Relic player or resets an activity. Room expiry,
membership revocation, and retention remain server policy.

## Discovery listing is group policy

Create and update accept sparse `directoryListing` intent and store it in canonical
`Group.metadata.rallarDirectoryListing`. Absence means `listed`; a malformed present value is hidden.
This uses the existing metadata extension map without changing persisted schemas or adding a migration.
Generic metadata replacement preserves the stored listing key; explicit listing intent owns changes.
The server computes from the fresh group read and commits through the existing AppInbox CAS boundary,
so conflict redelivery retains concurrent metadata changes and exact replay retains its original result.

Directory and Quick Join share one listing reader. Hiding invalidates the next conditional directory
read and prevents a stale Quick Join candidate from committing. It does not revoke membership or
presence. A scoped link still enters through ordinary admission. Both games discover public rooms
through scoped safe directory summaries and keep those summaries separate from member snapshots.
Both games import `RallarRoomDirectory` directly from
`browser/rooms/directory/rallar-room-directory.ts`. This owner provides complete paginated reads
and scoped deduplication, composing shared `SingleFlight`, `startRepeating`, and injected timers.
Authenticated foreground/online observers read immediately,
then wait 30 seconds after completion; manual refresh resets that interval. Hidden/offline transitions
abort automatic work, and returning refreshes immediately. Session/query changes and disposal abort
and fence obsolete reads. A failure retains the complete previous list with visible error state.

Automatic directory reads call only `rooms.directory`. Explicit full room refresh remains an app
action and owns its separate current-room guard. Existing HTTP private revalidation is reused without
an app-owned ETag cache; 304 does not promise less database work. Listing is not access control.

## React package boundary

Common React components and hooks belong in `packages/shared-react`, which may consume
`packages/shared` and `packages/shared-web`. The `shared`, `shared-web`, `shared-test`,
`shared-server` and `shared-graph` packages have no React dependency or React-owned code.
Apps import React components directly from their owning files; there are no forwarding exports
in the framework-independent packages.

## Consensual room moves

`RallarRoomMove` is imported directly from `browser/rooms/move/rallar-room-move.ts`; its optional
React view is `packages/shared-react/room-move-panel.tsx`. One owner handles consent, authenticated recovery,
notification coalescing and arrival in both games. Game participation checks stay in the app.

The [Move together navigation map](../packages/shared-server/rallar-system/group-state/move/README.md)
traces HTTP, AppInbox, optimistic admission, deadline delivery and browser activation. All destination
memberships and the committed move share one transaction. Presence activation remains a separate,
retryable session operation. Source memberships remain; present and away are projections of live
sessions, not different access rights. Fresh entry generations prevent a disconnected presence
tombstone from accepting an old connect, and arrival waits for the authoritative presence summary.

## Automatic room timeline transitions

Director commands enter through the [browser time operations](../packages/shared-web/browser/rooms/time/room-time-operations.ts).
The [group clock policy](../packages/shared-server/rallar-system/group-state/mutation/aggregate/compute-group-clock-change.ts)
applies the command against the observed revision. When a running occurrence has a successor, the
[group mutation result](../packages/shared-server/rallar-system/group-state/mutation/group-mutation-result.ts)
includes a [durable deadline](../packages/shared-server/rallar-system/group-state/schedule/group-timeline-deadline.ts)
in the same transaction as the updated room. An extension or resume produces a new deadline.

The [API runtime](../apps/api-v1/src/composition/create-api-v1-runtime.ts) connects deadline delivery to the
internal group AppInbox. The [settlement policy](../packages/shared-server/rallar-system/group-state/schedule/compute-group-timeline-settlement.ts)
checks the room, occurrence revision and boundary again. The [group writer](../packages/shared-server/rallar-system/group-state/mutation/write/write-group-mutation.ts)
conditionally persists the successor, receipt and publication together. Authorized observers receive a named
room-program WebSocket notice and read the current occurrence. [Retention](../packages/shared-server/rallar-system/group-state/retention/compute-group-retention.ts)
uses the same persisted timeline and room presence to decide when an empty temporary room can be archived.

## Scheduled room sessions

`GroupSessionDirectory` projects caller-specific previews from one current room snapshot, private
reservations and private account interest. Schedule revision and start/cancellation times live in
reserved room metadata; private interest survives rescheduling so accounts can discover the change.
`GROUP_SESSION_CHANGE` enters the existing group-state AppInbox path. Each delivery reads fresh
state, computes the complete write, validates it, then commits the group CAS, reservation/interest
changes, receipt, event and outbox atomically. Conflicts return to QueueBox for a fresh attempt.
The same admission policy protects normal joins, membership changes and all-or-none room moves.
The private reservation row also holds the ordered waitlist, outstanding offers and reconfirmation
deadlines. Admission uses the authoritative attempt time. A durable outbox wake re-enters AppInbox
to settle a deadline when everyone is away. An offered seat consumes capacity until accepted or
released. The device transfer changes the principal on the existing place and invalidates the
source browser's claim. WebSocket observers recover from the private session preview. Push
delivery rechecks the offer revision, device consent and deadline before contacting the provider.

A weekly series owns its calendar, edit exceptions and date-host offers. Each occurrence has a
stable room identity and uses the scheduled-session reservation and admission rules. Series edits
preview the booking revisions and confirm through AppInbox. A single transaction commits the
series revision and affected room mutations. A date-host appointment grants authority over the
occurrence; the signed-in organizer owns the series.
Private RSVP events redact actor and request identity; durable receipt replay checks that exact
anonymous event contract without weakening identity checks for other mutations.

`RallarScheduledSessions` owns account-fenced reads, stable mutation identities, recovery and refresh.
It reuses `RallarRoomEntry` for saved preview intent and explicit lobby entry. The common view lives
in `packages/shared-react/scheduled-sessions-panel.tsx`; both games import it directly. Relic checks
start time in its authoritative AppInbox attempt. AR Eye checks fresh server permission and rechecks
current director authority before accepting the start into the latest simulation snapshot.

For an opted-in schedule, `GuestSessionBooking` retains a room-scoped browser proof in encrypted
credential storage. Guest preview and reservation routes derive the principal from that proof.
Guest and account reservations share the room CAS, cutoff and reschedule revision. A successful
explicit claim creates the normal room-scoped guest transport in the membership transaction. A
pre-admission WebSocket accepts the room-scoped browser proof and sends a private change notice.
On connection or notice the SDK reads its authoritative preview. Transfer redemption replaces
the principal on the existing seat and writes both guests' intents with the receipt in the same
AppInbox transaction. A lost response can be replayed with the receiving browser's request ID.

## Scoped matchmaking

`MatchmakingService` registers public intent and private expiry operations with the server AppInbox
before workers start. Authenticated routes bind account and session; winning ingress captures time,
policy and service identity once. Each delivery reads the scoped pool, account records and current
session authority, computes persistence-ready data, validates it, then commits behind RuntimeState
compare-and-set guards. Conflicts return to QueueBox for a complete fresh attempt. Final confirmation
reuses ordinary group creation and cohort admission; room, memberships, private results, deadline
outbox records and AppInbox completion commit atomically. Read validation and new-room staging have
separate owners beside the one shared cohort admission algorithm also used by Move together.

`MatchmakingReader` returns only the requesting account's state and confirmed cohort, without session
authority or unrelated searchers. The destination appears only after admission commits. Durable
outbox deadlines submit private expiry operations; overdue reads also project the terminal outcome
without writing. Old timers cannot cancel a newer search. API configuration supplies
`matchmaking.defaultPolicy`, complete `matchmaking.policiesByApplication` overrides and a mutation
rate limit. The authenticated scoped GET and request-keyed POST are described in OpenAPI.

An application override can list `opposingPartySizes` such as `[2, 3]` when party capacity is
at least three. Each size is between two and eight. A leader calls
`find({ ref, rosterRevision, opponents: true })` for the whole party. The server uses the
authorized roster to select the format. A size of three yields six participants, regardless of
the ordinary seat target. The [same pool](decisions/rooms.md#rm5) owns one search per account
across both choices, including deadlines, invalidation and retries. Omitting the list disables
new opposing searches. The shared React panel exposes this choice with `offerOpponents`.

For an opposing proposal the server resolves each search against the two complete party
bindings. `MatchmakingPlayer.matchSide` identifies the proposed side (`a` or `b`). On the last
confirmation the same resolution supplies internal admission facts, including those for the
creator. Group state commits the assignment as `GroupMember.matchSide` in the same transaction
as the match result. Games read it from the authorized room roster, including on reconnect.
The assignment belongs to that room, survives a later search and grants no role or permission.
[Fixed rosters](decisions/rooms.md#rm11) use that assignment for re-entry. An unassigned account
cannot take an empty place or obtain the roster through a membership change.
Ordinary matches omit the field. Set `stateApi.strictReadAuthorization` to true on **every**
replica serving the rooms before enabling the format. Keep it enabled while those rooms remain
accessible, including after disabling new searches. See [RM6](decisions/rooms.md#rm6).

`RallarMatchmaking` owns account-fenced recovery and exact ambiguous-write retry. It reads on scoped
`view.invalidated` notices, socket recovery and foreground return, never on an idle timer, through the
shared authenticated-resource owner with its coalesced reads, timers and subscription cleanup. The shared HTTP
mutation retry classifier distinguishes definitive outcomes from transport ambiguity. `MatchmakingPanel`
in `packages/shared-react` supplies both games' visible consent controls. Explicit matched-room entry
uses `RallarRoomEntry`; game participation and director/Keeper authority stay with their existing owners.

### Guest gatherings in the same pool

Each configured `eventFormats` entry names one activity, its lobby capacity and its ordered
court capacities. Enable the matching invitation scope, guest events and temporary rooms as
described in the [API configuration](../apps/api-v1/src/configuration/README.md). At least one
two-seat court is required. A one-seat court can host a computer opponent.

A guest manager uses `new EventMatchmaking(rallar, source)` and the shared
`EventMatchmakingPanel`. The scoped gathering route authenticates that room's grant. The
[invitation authority](decisions/rooms.md#rm7) verifies the manager, session, roster term and
slot. One manager holds one ticket. The pool compares whole sources with the same rules and
enough places for both rosters. The organizer already counts toward the host roster. Selecting
an opponent uses the same creation-time and search-ID order as signed-in parties.

The private view tells the earlier manager to host. Each manager sees only their own reference
and roster term, the activity, group sizes, role and expiry. A roster change invalidates the
proposal. Taking a private invitation slot withdraws that source's pending search in the same
AppInbox transaction. Closing the invitation never resumes the search. Client recovery uses
room-access notices, active roster changes and server-relative deadlines.

The host passes the panel's source, search ID and deadline to
`TemporaryRoomCreation.startEvent` as `match`. The SDK authenticates with the source grant and
replays the original creation request. [RM8](decisions/rooms.md#rm8) binds the new organizer
session, the matching roster terms and both invitation slots in the same guarded commit as the
lobby, courts and settlement. `EventInvitations` handles recipient acceptance and individual
claims. Both the private invitation and event view expose the server-selected
[`matchedActivity`](decisions/rooms.md#rm10) so a game can enforce it independently of the
organizer's display title. The host has one place. Generic invitations and nearby access remain unavailable even if
the organizer changes. A transferring player uses the lobby reference and a separate transfer code.

[RM9](decisions/rooms.md#rm9) keeps the event queue in final consent order. For an opposing
event each player requests one seat. The allocator reads the side from the private claim and
prefers the oldest compatible waiting opponent, then the first empty court. A move to another
device replaces the player on the same claim. The game never needs the source room to seat a player.

The server records committed `matchmaking-outcome` timings by format. Wait is per selected
unit. Search and confirmation expiry are separate. For rotating events, `hosted` measures
proposal to lobby creation and `started` measures creation to recipient acceptance. For fixed
matches the final player confirmation starts the match. No identifiers appear in timing labels.

## Trusted individual tournaments

`TournamentService` registers authenticated intent and private reconciliation with AppInbox. Its
repository reads the scoped bracket, entrant interests, exact private attempts and immutable
results; computation and validation prepare conditional writes before the transaction. Start reuses
cohort room admission so both memberships, the private attempt, game-start outbox and durable
result commit together. Deadline and result signals trigger fresh reconciliation through AppInbox.
Cancellation and replacement of a playing attempt commit a game-owned lifecycle signal with the
private attempt revocation. Relic publishes a terminal snapshot under that exact cancelled-attempt
fence without changing its save or accepted scores. Conflicts return to QueueBox; neither the service nor its repository retries inside a delivery.

`TournamentResultRepository` binds every result to the tournament, slot, attempt, scoped room,
game instance, rules and two account identities. A game owner commits its final save, attempt CAS
and immutable result atomically. Cancellation fences an old finalizer; replay cannot overwrite a
result or advance a newer attempt. Browser commands never supply authoritative scores or winners.
The generic platform knows rule identifiers and delivery topics, not AR Eye or Relic game rules.

`packages/ar-eye-hunter` owns the one canonical arena simulation consumed by browser presentation
and the native tournament server. The server accepts bounded controls and advances movement,
targets, shots and scoring on its clock; client poses and scores are not authoritative. The new
`apps/ar-eye-hunter-server-v1` composes this owner through the public application AppInbox.
Relic uses its existing game mutation owner, with account-bound tournament hunters and durable
round deadlines. Both game owners compare observed group, session and presence authority before
writing. Room-owned saves share retention fencing; immutable result evidence is stored separately.

AppOutbox claims only explicitly registered topics. Generic API processes cannot consume native
game clocks or lifecycle signals. Each deployment must run its game owner and configure the same complete
room-owned AppData catalog on every process sharing the database; registrations happen before
workers start. Restart resumes durable work without a separate polling scheduler or migration.

`RallarTournament` composes `AuthenticatedResource` for account-fenced reads, exact retry and
notifications. `TournamentPanel` in `packages/shared-react` supplies both games' bracket controls.
Entry reuses `RallarRoomEntry` and preserves old memberships while replacing active presence.
Game adapters keep casual participation rules and consume only their server's native snapshots.

## Durable scoped parties

`PartyService` registers `app:rallar-parties:mutate` with the server AppInbox. Each attempt reads
the complete party and account pointers, authenticated session and relevant friendship/presence
facts, computes and validates serialized writes, then commits exact conditional guards and the
durable replay result together. A conflict returns to the existing outer QueueBox retry. Private
`PartyReader` views validate mirrored membership and invitation records from one snapshot; reads
never repair corruption. The scoped HTTP API exposes only the authenticated account's view.

Party capacity derives from matchmaking policy. Whole-unit allocation remains in the existing
matchmaker: earliest complete cohorts fill the configured size without splitting parties. Party
searches bind the leader and roster revision; every member supplies their own confirmation. Roster
changes fence the matchmaking pool and cancel affected pending cohorts in the same transaction.
Search and final admission require live authenticated presence for each party member. The chosen
client session, principal and login are guarded with the pool update. A concurrent disconnect
forces a fresh read, and expiry limits the commit deadline. Solo seats keep their login rule.
Party-aware Move together binds the
same roster revision and one selected source session per account to the existing all-or-none
admission write. Room-wide movement is a separate selection choice, not an alternate implementation.

`RallarParty`, `RallarFriends` and `RallarMatchmaking` share `AuthenticatedResource` for private-view
lifetime, active-browser refresh, single-flight reads, cancellation, immutable pending commands and
exact retry. Their adapters own protocol/account/scope validation and refusal messages; the base alone
says that the session has ended, also for a registered player's request refused with 401 (D1320). Account
replacement or disposal fences late responses. `PartyPanel`, `MatchmakingPanel` and `RoomMovePanel`
in `packages/shared-react` subscribe to one party owner per game UI; React never enters shared-web,
shared-server or Bun dependencies. Existing entry and game owners retain admission and gameplay
start authority.

## Private friends and invitations

`FriendsService` registers `app:rallar-friends:mutate` with `RallarServerAppInbox` during default
API composition, before workers start. Authenticated routes capture the actor and session lifetime;
clients supply only intent and request identity. Each delivery reads the paired profiles in one
RuntimeState batch, the current auth session and any destination authority snapshot. Pure computation
produces serialized profile writes, auth and destination guards, and the exact result before the
AppInbox transaction. Validation recomputes that candidate. Conditional writes fence both accounts
and authority; conflict rolls back and returns to QueueBox for a fresh complete attempt. The AppInbox
owner commits the durable replay result atomically. This capability has no outbox or after-commit
effect. The invitation creation time is captured once by the winner materializer and reused.

`FriendsRepository` owns account-scoped private records and rejects malformed or wrong-slot data.
`FriendsReader` projects consent and opt-in presence without authentication material or room location.
`GET /api/friends/apps/:applicationId/workspaces/:workspaceId` is authenticated self-only and no-store;
`POST /api/friends/requests/:requestId` is rate limited and idempotent. Configuration bounds contacts,
invitations, invitation lifetime and mutation rate. No schema migration or predecessor reader exists.

`RallarFriends` uses `AuthenticatedResource` for account-fenced refresh, cancellation and exact
request retry. It refreshes only in an active browser and delegates explicit invitation opening to
`RallarRoomEntry`. `FriendsPanel` in
`packages/shared-react` supplies both games' controls. Scheduled previews, reservations, room admission
and gameplay authority remain with their existing owners; social invitations never bypass them.

## Temporary retention is a separate group-state capability

Creation accepts `retention: { mode: 'temporary', reconnectGraceMs? }` or persistent intent. Absence
means persistent. Temporary grace defaults to 600,000 ms, bounded from 1,000 through 86,400,000 ms.
Canonical temporary state lives in reserved `Group.metadata.rallarRetention`; malformed present state
fails closed. Generic metadata updates preserve it, and temporary rooms reject absolute expiry,
purge deadlines, and externally supplied idle anchors. Existing rows need no migration.

`GroupRetentionService` reads the group, members, admissions, and presence from one authoritative
snapshot. It shares the presence-summary liveness computation, but never trusts a stale summary for
archival. `Group.emptySinceEpochMs` is the only idle clock. A fingerprint of canonical presence,
admission, and member storage revisions detects activity between scans and restarts grace from the
fresh attempt time. The first presence admission conditionally updates the observed member revision
in the same transaction as its session guard. This fences permanent deletion without contending on
the group row; heartbeats and reconnects with an existing admission keep their existing guards.

The internal `GROUP_RETENTION_RECONCILE` AppInbox registration owns each maintenance attempt. Pure
compute and validate prepare the group CAS, admission fences, exact-revision presence deletes,
event, receipt, and final summary outbox row before transaction entry. AppInbox atomically writes
them with the exact durable result. A conflicting first connect, reconnect, heartbeat, roster change,
or metadata update invalidates the stale archive; QueueBox redelivery rereads fresh authority.
Immutable scoped command identity preserves exact replay and rejects changed request-ID reuse.

Runtime maintenance visits at most 100 physical group keys per minute per API process, advances its
cursor through expired and retired rows and past a row it cannot read, submits active temporary rooms, archived ones whose
retirement is due and rooms past their purge time, and drains on shutdown. All processes name the same command for a room and scan interval, so the
inbox keeps one; scanning and queue load may delay archival. Discovery
and Quick Join hide empty temporary rooms even with `includeEmpty`, while direct entry still uses
normal admission. After 604,800,000 ms from archival, retention deletes observed room children and
room-owned AppData under the same group CAS. The exact group key retains a compact, non-expiring
retired identity so stale writers and later create requests cannot reuse it. Audit and idempotency/replay evidence retain
their existing lifetime; unrelated application data is untouched.

A persistent room may have a purge time, `Group.purgeAfterEpochMs`, which is also the expiry of its own row. From that
time no read finds the room and a create of its id is refused `group-retired`. The same retention command then retires
it, without the archival and its week: it deletes the same rows and leaves the same retired identity (D1525). The
expired row is what the scan finds and the retirement is guarded by, so neither the expiry worker nor an administrator's
prune of expired rows takes a row of `group-state:groups`. Each scan also reads up to 100 rooms past their purge time by
that expiry, which a retired identity does not have, so the number of retired names does not delay them. A create, or an
update that changes the purge time, is refused when the purge time is not in the future. A create is refused as well while
any record of the room is stored.

A list leaves out a room it cannot read: the directory, Quick Join, the room statistics and a member's own list go on
without a room whose stored rows do not decode or contradict each other. `ListedGroupReader` writes one warning per
stored key and minute, `A room list went on without a room it cannot read`. A read or a change of that room alone still
fails. An administrator can close a room whose rows contradict each other, but not one whose own row or member row does
not decode.

A retired identity is neither a room nor a room that cannot be read. Every read of many rooms passes over it without a
warning: the lists above, the scans, an operator's counts and the operator's room directory (`isStoredRetiredGroup`).

Relic's server-only mutation owner in `packages/relic-hunters/server` shares that group revision
fence. The consumer server registers `app:relic-hunters:mutate` through the public application AppInbox before worker startup. API-only workers never claim that unsupported topic. Every process sharing the database must receive the same complete `RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON` catalog; omission fails startup, and explicit `[]` asserts there are no room-owned stores. Configuration validation is local and does not establish cross-process agreement. It owns command and
proposal-independent replay identity, schema validation and game policy. Each attempt reads
the current issued session, room policy and save, computes and validates outside the transaction,
then first advances the observed group revision before the save CAS, private publication provenance,
final WS outbox and durable acknowledgement commit together. Expected rule refusals are values;
unexpected failures reach the existing QueueBox retry owner. AI setup proposals run after a validated admission miss and before reservation;
only the reservation winner captures their immutable ingress. The durable
envelope remains logical command in `data`, captured ingress in `authority` and
actor session in `senderId`, decoded and result-bound without conversion. REST commands and resets carry request IDs; replay returns the durable outcome
followed by a fresh authorized snapshot read, so a prior response cannot resurrect a reset or deletion.

Same-room rematches share pure preparation/readiness policy in `packages/shared/rallar-game/rematch.ts`.
Relic binds readiness to the completed expedition, selected settings and exact membership identity.
Its first group CAS also compares the bounded candidate presence and issued-authentication rows,
including absent/expired observations, before save/outbox completion. A conflicting reconnect or
revocation causes the existing AppInbox retry to reread and recompute. The next expedition proposal
is captured once; exact readiness/start replay cannot generate or save another game.

AR Eye retains director authority and replicated preparation. Shared browser game envelopes carry the
server-admitted sender presence generation, checked before receiver sequence admission. Counters
belong to the browser facade, so recreating a match handle cannot reuse sequence numbers; a new
admitted generation starts a separate receive window and fences delayed old-browser messages.

## Data, CRDT, Motion, and Game stay separate

These are different authorities, not different transports for the same fact.

- Rallar Data stores the latest local value. Using it as match truth was
  refused because a browser can be stale, offline, or behind another client.
- Rallar CRDT merges authored documents. Using it as competitive match
  authority was refused because merge is not a rules engine and peers must not
  decide a winner by converging.
- Rallar Motion interpolates what the user sees. Using it as the simulation
  was refused because smoothing must not move the authoritative position.
- Rallar Game accepts commands and publishes snapshots from the server. The
  refused alternative is letting each browser advance the match and hoping the
  peers agree.

RallarAI stays on the proposal side of the same line. Generated JSON is not
applied until domain code accepts it.

## Which plane carries the fact

Authority and transport are separate choices. The section above says which
owner may decide a fact. This section says which channel carries it. The
recipes are in `docs/rallar-quickstart-and-recipes.md`.

- Room membership, tickets, and durable commands use REST. Recording
  membership on a WebRTC data channel was refused. A data channel is not
  durable, and it is not authorized for every member at the moment of the
  write.
- Chat and other validated room events use a WebSocket topic, as in the "WS
  Chat" recipe. Treating an RTC send as the durable event log was refused.
- Cursors, poses, and other low-latency ephemeral updates use a WebRTC data
  channel, as in the "Realtime Player Updates" recipe. Putting that stream on
  the WebSocket was refused, because the server would fan out data it does not
  need to store.
- `rallar.data` keeps the latest local value. Server app data keeps durable
  application records. CRDT keeps authored documents that merge. Match truth
  is a server command followed by a published snapshot. Peer merge as match
  truth, and Motion smoothing as the simulation, were refused.
  `docs/rallar-motion-guide.md` and `docs/rallar-game-guide.md` say how to use
  the last two.

## Group formation defaults to optimistic and cuts over once

A group created without a `lifecyclePolicy` uses the `optimistic` preset: it is
active at creation, admission stays open, and application data flows. That is
the behavior groups had before the formation layer. Every stricter preset is an
explicit departure. The create transaction stores the `optimistic` document
when the request names no policy, so enforcement always reads a stored policy;
a missing row fails closed.

The layer shipped as a hard cutover. Durable rows written before it cannot be
decoded after it. A compatibility reader for the old row shape was refused
because a second decode path would hide which lifecycle is authoritative.
`docs/rallar-group-formation-architecture.md` is the behavior.
`docs/rallar-group-lifecycle-cutover-runbook.md` is the deploy and rollback
order.

Readiness fractions and activation status are observation. Neither is a second
source of membership truth. Readiness and remediation are computed at read
time. The activation band is stored on the group and written through AppInbox,
because a band such as `degraded` exists only after a clock has watched the
coverage hold.

## Postgres adapters stay beside the feature

`packages/shared-server/postgres/` keeps the shared SQL port, the transaction
helper, and the `timestamp without time zone` text type. Each feature owns the
PostgreSQL adapter for its row shape and its corruption boundary.

The refused alternative is a general repository bucket that gathers every SQL
file because it uses Postgres. That layout hides which feature a row belongs
to and invites one adapter to write another feature's tables.

## One full browser facade, plus narrow entries

`packages/shared-web/browser/rallar.ts` is the canonical browser object for an
app that uses several Rallar surfaces. Apps that need a smaller bundle use a
narrow entry: `rallar-core.ts`, `rallar-realtime.ts`, `rallar-messages.ts`,
`rallar-data.ts`, `rallar-crdt.ts`, `rallar-media-calls.ts`,
or the room owners directly: `rooms/entry/rallar-room-entry.ts`,
`rooms/recent-rooms/rallar-recent-rooms.ts`, and `rooms/directory/rallar-room-directory.ts`.

TypeScript packages and applications use ES2024 as their language and library baseline.
Browser code can use native `Promise.withResolvers()` (Chrome/Edge 119+, Firefox 121+,
Safari/iOS 17.4+; see the [browser compatibility data](https://web-platform-dx.github.io/web-features-explorer/features/promise-withresolvers/)).
Bundler syntax targets are configured separately and do not polyfill runtime APIs; check
individual API support when introducing another ES2024 feature.

The refused alternatives are a second aggregate facade, or making feature
controllers import the aggregate entry. Controllers depend inward. Room-scoped
traffic goes through `rallar.realtime.room<T>(...)` or
`rallar.messages.room<T>(...)` rather than hand-wired RTC readiness and sends.

## Operator room evidence and recovery

The operator console composes existing admin command owners with bounded diagnostic reads. It
adds no room mutation repository, repair writer or corruption-tolerant authoritative reader.
The directory admits an invalid row only when canonical storage identity proves authorized scope;
it reports a partial page with redacted errors. Infrastructure or ambiguous-scope failures fail the
read. Existing game/group readers retain strict validation.

The entry-to-result map is:

- `apps/api-v1/src/admin-operations/register-admin-room-routes.ts` checks current API admin authority
  before each directory or exact topology-work read and returns private, non-cacheable responses.
- `packages/shared-server/rallar-system/admin-operations/rooms/` owns bounded storage paging and
  exact retained queue-work observation. `admin-support/group-admin-support.ts` owns explanations;
  its narratives distinguish current live sessions, historical membership and unavailable facts.
  API composition supplies the existing revision-probed `readCurrentSnapshot` reader so an old
  event-fed cache entry cannot hide committed presence during diagnosis or post-action verification.
- `packages/shared-web/browser/admin-rooms/admin-room-operations.ts` composes those reads with the
  existing topology/prune HTTP commands. `AuthenticatedResource` owns session cancellation,
  single-flight reads, original command identity on uncertain retry and immediate authority fencing.
- `apps/rallar-black-box/src/recipe-console/rooms/` owns API-session integration, visible controls,
  global cleanup confirmation and outcome presentation. Control-server credentials confer no API authority.
- Topology recompute continues through `TopologyAppInboxHandler` and its optimistic mutation owner.
  The returned outbox ID identifies the exact QueueBox row; completed work does not prove client delivery.
  An absent/expired row yields unknown, and room rereads occur after the work observation.
- Maintenance continues through `AppAdminInboxService`, whose command and page workers recheck
  current authority. Preview and execution have separate request identities; execution waits for the
  aggregate result. Runtime-state, ResourceInbox and result cleanup are global categories.

Shared response decoders serve both durable server results and browser transport. No compatibility
exports, migration readers or game-owned save payloads are added to operator evidence.

## Temporary multiplayer rooms and events

API-v1 reads temporary-game limits from the application's configuration and issues a room-scoped guest credential on creation. Each API process enforces its creation budget in memory. The configured fleet limit is divided across the configured replica count, rounding each share up. A process restart resets its window. A request replay derives the same room and checks the current admission before returning access. Invitation preview is a read. Joining or transferring management goes through the group mutation service. A management transfer keeps the director appointment independent.

An event uses its lobby's scoped group identity. The room-event AppInbox handler reads the event predecessor, checks the actor, applies the shared queue and court rules, then commits the new event and affected room grants together. The durable deadline worker uses the same transition to expire unclaimed seats and close empty or expired events. Event availability reads include presence in the lobby and its courts.

An event with organizer recovery enabled checks the organizer’s sessions in its lobby and courts. A durable event deadline wakes the service when presence, grace or staff priority can change. The event records which absence a claim belongs to and how far staff eligibility has opened. The claim transaction checks the event and the observed room, admission and session revisions before transferring ownership. This prevents a delayed command for a previous absence from taking control after the organizer returns.

The browser watches a private event view over the current WebSocket session. On a notice or reconnect it reads the player's authorized snapshot. For a guest handoff, the event transaction moves the party or offer, replaces the lobby grant and clears the previous device's alert consent. The SDK retains the receiving browser's request while recovering a lost response. Entering a court grants a separate room credential to the same player. Removing a player fences both lobby and court access.

The browser keeps active guest transport credentials in memory. To recover a visit, the app saves its admission and pending request proof in an origin-scoped IndexedDB store. Web Crypto encrypts each record with a fresh AES-GCM IV and a non-extractable key. The storage record ID is authenticated with the ciphertext. Concurrent retries of the same request use the first stored proof. Clearing site data ends recovery on that device.
