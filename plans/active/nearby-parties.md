# Nearby discovery and party invitations

## What a successful evening looks like

Three guests gather at each of two houses. Each host creates a private party. On their phones,
guests choose **Find nearby**, select a party label and request entry. The host approves each
request. A host can instead share a private link when discovery is unavailable.

House A starts one Game Night and invites House B once. B's host accepts for the party. Everyone
else can choose **Join Game Night** or stay home in their party. Nobody has to forward an event
secret. A player from each house can play Checkers, return to the lobby and play someone else.
Both parties survive the match. No one gains control of the other house, the event or a board by
accepting an invitation.

## How to implement this plan

Implement the whole vision above. Local admission is an intermediate milestone. Finish by
demonstrating both households discovering their own gatherings, connecting through one remote
invitation and playing across houses in Rallar Table. Prove that both groups can play again.

Plan one independently testable slice at a time. Keep at most the next two slices concrete.
Adjust the sequence and design whenever evidence supports a better route to the original goal.
After every slice, reread the original problem and the scenario above. Compare what a user can
now do with what remains, question earlier assumptions and choose the next slice from that evidence.

### Development and evidence

- Use sub-agent-driven development for every slice, task and feature. Give each implementer
  the original goal, a bounded responsibility, observable acceptance criteria and the relevant
  repository guidance. The lead agent integrates the work and verifies the combined result.
- For new features, trace the current behavior through production owners, consumers and tests.
  Demonstrate the gap before choosing a design. Prove the change at the owning boundary and
  through an affected consumer. Report what was observed separately from what was inferred.
- For a suspected bug, including a static-analysis finding, reproduce it before changing Rallar.
  Use strict TDD. Run a regression test that fails for the predicted reason at the lowest
  boundary that owns the behavior, make the smallest correct fix, rerun it and refactor while
  green. Verify the original symptom is gone and explain why the fix belongs at that level.
- Reuse shared libraries and existing policy owners. Remove unused code and superseded paths.
  Do not duplicate checks, tests or implementations. No legacy fallback or migration is planned.
  If a verified consumer or persisted contract contradicts that assumption, document the evidence
  and resolve the compatibility decision under the repository rules before proceeding.

### Independent testing and review after every slice

1. Assign a testing sub-agent to exercise the acceptance criteria and relevant failure cases
   against the integrated change. Reuse existing coverage and report reproducible results.
2. Assign a separate sub-agent to review the slice against the original problem, tasks, plan
   and full two-household vision. Ask it to identify gaps, drift and unnecessary duplication.
3. Have another sub-agent review the current PR as a whole, including interactions with earlier
   slices, repository rules and test evidence. Both reviewers report findings with evidence.
4. Give confirmed defects to a different fixing sub-agent using the strict TDD loop above.
   Resolve design or documentation findings against the source and record the rationale.
   Investigate disputed findings and document any dismissal with evidence.
5. Repeat independent testing and both reviews on the revised candidate until a complete pass
   produces no new findings and none remain unresolved. Then reassess the next slice.

### Keep the PR current

Document the working plan and acceptance criteria in the relevant draft PR at the start.
Update it regularly during long slices, whenever a decision or ruling changes the approach,
after each implementation and review cycle, and at handoff. Include evidence, alternatives
considered, decisions and rulings, delivered behavior, validation results, findings and their
resolution, remaining risks and the next outcome. Link durable decision records from the PR.
Keep this file focused on the plan and use the PR for progress history.

## What exists and what is missing

Build the platform on [#1430](https://github.com/intact-software-systems/ar-eye-hunter/pull/1430).
[Table #1238](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238) already builds
on that branch. Keep platform changes independently testable there, then integrate the resulting
platform in the Table branch. Keep Table imports, UI and referee rules out of the platform.
Recheck both heads when implementation starts.

## Which decisions actually differ?

Treat the following words as UI vocabulary until a different invariant requires different code.
A useful review question is whether replacing the label changes who may act, what must commit
together, or how long the state lives. If none changes, use the same operation and tests.

| What the user says                      | Existing authority                                                                                                                                                                                  | What changes                                                                                                                            |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| My household, local party, friends here | An existing private room's membership and management, or the existing signed-in party when selected                                                                                                 | A label and an optional advertisement. No household identity, roster or host election.                                                  |
| Keep my party together                  | [PartyService](../../packages/shared-server/rallar-system/parties/party-service.ts) and [roster rules](../../packages/shared-server/rallar-system/parties/compute-party-roster.ts)                  | Nothing. Account membership, mutual friends, scoped exclusivity, transfer and roster revision stay here.                                |
| Find opponents                          | [Matchmaking](../../packages/shared-server/rallar-system/matchmaking/matchmaking-party-authority.ts)                                                                                                | Reads the party and checks revision, leadership and presence. It owns search and allocation only. Skip search for a chosen destination. |
| Move everyone                           | [Group move](../../packages/shared/api/mutation/group-move.ts) and [cohort admission](../../packages/shared-server/rallar-system/group-state/mutation/membership/compute-group-cohort-admission.ts) | Use the existing all-confirm, all-or-none path for supported room moves. A voluntary invitation gives each member a choice.             |
| Game Night                              | [Room event](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts) and its lobby                                                                                                     | One destination, with existing organizer, handover, court and deadline rules.                                                           |
| Play this round together                | [Event queue](../../packages/shared/api/room-events/room-event-parties.ts)                                                                                                                          | A consenting set of players must fit one court. It can be smaller than either household or span both.                                   |
| Find nearby                             | [Directory behavior](../../examples/browser-startup-room/README.md) plus scoped, opt-in advertisement lookup                                                                                        | New visibility criterion only. Keep private rooms out of public listings and Quick Join.                                                |
| Invite that party                       | Destination invitation with a collective audience                                                                                                                                                   | New consent between authorized representatives and eligibility for individual entry. No merged group or copied memberships.             |

**Use the fewest rooms the experience requires.** If everyone is joining one Game Night,
advertise its existing lobby. Two houses can share one event by link today. If each house wants
a roster before the game and after it ends, each needs an independently lived source. Use
[ordinary temporary rooms](../../packages/shared-web/browser/rooms/entry/temporary-room-creation.ts)
for guests and [RallarParty](../../packages/shared-web/browser/parties/rallar-party.ts) for account
parties. A room does not become an account party. A guest changing rooms needs a destination
credential. A player changing networks retains their existing access under normal expiry rules.

Do not add a guest-party creation route, group purpose, policy table, browser CRUD facade,
shadow roster or common supertype for these owners. Use GroupRef for rooms and PartyRef for
account parties at the point that needs either. Introduce a shared operation only for identical
behavior. Keep current access checks with each owner. Preserve the separate lifetimes of room
management, party leadership, event organization and game authority.

## First increment — find an existing room without changing admission

Start with the [pickup event](../../examples/pickup-event/README.md) and #1238's existing
Game Night lobby. In the same example, demonstrate the ordinary temporary-room path by private
link when an independent gathering is wanted. Prove reload, transfer, return after event entry
and expiration with the existing SDK. If a visit overwrites another credential, repair that
specific ownership issue in room entry. Never add a second guest store.

1. Inspect [policy selection](../../apps/api-v1/src/group-state/guests/register-temporary-room-routes.ts).
   #1430 scopes guest-event creation by application and optionally workspace. Temporary room
   creation has separate application-only policy. Do not enable it implicitly or broaden it to
   make the demo work. Verify the Table deployment explicitly permits any independent room
   creation it offers. Restrict discovery independently by exact application and workspace.
2. Give a currently authorized room manager or event organizer an explicit way to advertise
   a chosen label for a short renewable lease. Use the relevant owner for each target.
   Resolve current authority, active access, expiry and availability on lookup. Keep only the
   lookup key, reference, issuer binding, generation, label and expiry required for discovery.
   Reuse scoped storage and expiry primitives. No copied room state or new presence protocol.
3. At API ingress derive a rotating, keyed, scope-specific lookup value from the trusted peer
   address. Accept forwarded addresses only from configured ingress that replaces client input.
   Disable lookup on uncertain provenance. Exact normalized matches can miss IPv6 peers and
   group strangers behind a shared exit. Never expose network keys, raw addresses, account
   names, rosters or join secrets. Bound retention including queue records, search rate, active
   leases and results. Use shared lookup across replicas.
4. On **Find nearby**, allow a bounded search before guest login. Return an opaque expiring
   handle, label and availability. Keep private results separate from public directory caches.
   Reuse visible-page refresh, cancellation and session fencing where equivalent. Clear stale
   results on expiry or scope change. Offer QR/link throughout. WebRTC is unnecessary for entry.

Prove host on replica A, visitor on B and withdrawal on C. Cover spoofed headers, ambiguous
ingress, duplicate labels, wrong scope, transfer, crash expiry, late renewal and network change.
A search alone creates no membership or credential. Measure time to a usable result against
manual entry without recording identities. Exit when both room examples use one lookup and
private admission is unchanged. Delete any duplicate discovery loop found during integration.

## Second increment — request access through group admission

The current [guest command](../../packages/shared-server/rallar-system/group-state/mutation/membership/group-guest-admission.ts)
requires verified redemption. [Join](../../packages/shared-server/rallar-system/group-state/mutation/membership/compute-group-membership-mutation.ts)
treats an existing guest as an active return or rejects it.
[Admission](../../packages/shared-server/rallar-system/group-state/mutation/membership/compute-group-admission-mutation.ts)
counts a verified guest invitation as prior consent. [Guest permissions](../../packages/shared-server/rallar-system/group-state/mutation/membership/assert-group-guest-permission.ts)
do not generally grant guest hosts the ability to approve admissions. Simply turning on
manager approval would therefore miss the actual problem.

1. Start with the existing group admission, guest redemption and moderation tests. Show an
   uninvited nearby visitor can request entry without a reusable link and cannot get active
   access, a seat or a transport credential before approval. Keep link and booking redemption
   unchanged. Bind the request to visitor proof, destination and advertisement generation.
2. Extend the canonical pending, grant and decline operations to cover that request. Keep the
   existing pending member as the sole decision state. First prove pending guest handling can
   withhold the lease and transport until approval, survive retry and clean up safely. Do not
   route an unapproved request through verified guest redemption. Check exact host role for
   this destination without granting general guest administration. If the existing pending
   model cannot express this, isolate the missing invariant for review before adding storage.
3. On approval use the existing capacity, lifecycle, moderation, membership and transport
   owners. Recheck the live request, destination authority and advertisement generation in the
   guarded transition. Let only the originating browser recover its own access by proof and
   request identity. A pending request can expire or be withdrawn. Never mint a parallel ticket
   or require the app to replay a join after a successful grant.
4. Show a short matching identifier for namesakes. Exercise decline, forged proof, replay,
   host transfer, stop versus approval, concurrent last-seat requests and lost replies. A
   stopped advertisement invalidates pending requests, never existing admissions. Verify
   unchanged manual, account, booking and event entry. Remove any app-local duplication of
   these decisions.

Exit when a guest joins through visible controls on both example surfaces with one server
admission path. Reassess the invitation work against the result.

## Subsequent outcomes — connect parties and play

### One invitation between two independent parties

First check the existing [friend invitation](../../packages/shared-server/rallar-system/friends/compute-friends-mutation.ts)
and group invitation paths. Reuse delivery to a known contact, expiry, blocking, authorized
preview and ordinary admission wherever they apply. A friend invitation shares a destination.
An account party invitation changes membership and excludes someone already in a party.
Neither authorizes a leader to represent a second roster. Add only that audience and consent
to destination sharing. Keep a single invitation decision across contact methods, with no
second inbox, parallel acceptance engine or per-member invitation fan-out.

The sending leader chooses a destination they are authorized to share. For Table, A's host
creates the shared event and already occupies one place. A's other members also opt in.
For guests, A shares one short-lived pairing link privately with B. B opens it as leader and
offers their party as the target. A verifies the party label and matching identifier and confirms
the invitation in the app. Bind the target exactly once. A leaked link alone cannot join, list
members or approve a party. For accounts, use a permitted friend contact
with mutual consent and block checks. Neither path needs public lookup by party ID, a common IP
or a searchable roster. Start with same-application, same-workspace links. Demonstrate guest
to guest and account to account independently before offering mixed identities.

One durable invitation binds both existing source references, leadership and roster evidence,
destination, sender rights, deadline and request identity. Only the current recipient leader
can accept or decline. The sender can revoke. Pending invitations expire or become stale on
authority or roster change. Use the account party revision or the authoritative room
membership and management facts. Never treat heartbeat churn as a roster change. Reject self-invites and scope mismatches. Concurrent terminal
decisions produce one durable outcome. Recover pending invitations and responses from authorized
private reads after reconnect. Notifications only trigger refresh.

Acceptance makes the destination available to the consenting roster. It neither merges rosters
nor admits a whole party. Limit eligibility to members present in the accepted roster who still
belong when redeeming. Later arrivals need fresh consent. Bind each claim to source membership
and a distinct destination credential. Never copy a guest token between rooms. Recheck both
parties, sharing rights, removals, bans, invitation validity and destination limits on redemption.
A host change or revocation invalidates unused permissions. Already admitted players remain
subject to the event's own moderation. Show available places before acceptance and warn if the
whole group cannot fit. No reservation in the first version. A full result leaves the visitor
in their party, free to retry while eligible. Never silently split a matchmaking cohort.

Prove that leadership transfer during pairing, a forwarded link, a member leaving and rejoining,
and concurrent accept, revoke and expiry cannot authorize a stale claim. A lost acceptance
response followed by a retry on another replica must recover the same invitation and at most
one event place per participating member. Confirm that a player can leave the event without
leaving their party and that switching games requires a fresh destination choice.

### Rallar Table as the first game

Use the existing Game Night flow on #1238 in scope `rallar-table` / `default`. Offer **Find nearby**
alongside existing entry actions. For a group that wants to gather before game choice, label
ordinary room creation **Host party**. Keep **Host Game Night**, QR, link and
**Resume Game Night** available independently. Integrate through `src/game-night/event.ts`
and `game-night-admission.ts`. The existing visit expects an invitation secret. Keep proof-based recovery
in shared-web room entry. Table stores a visit reference and view preferences for that path.
Use the same recovery for nearby and collective entry.
Do not fabricate a link secret. Check guest credential switching and return to the party after
the court closes. Table's `src/party` game rules and referee stay game-specific.

Extend `browser/game-night/evening.spec.ts` with two simulated network exits and six independent
guest profiles including both hosts. Prove local discovery is isolated, one remote invitation
works, a declining player stays home, and a later explicit join fills the sixth place.
Play a cross-household game, reconnect a phone, finish the match and start another with the
original parties intact. Check a seventh guest is refused. Table currently configures six lobby
places and up to two two-player tables. Test lobby size separately from seats, manual tournament
entrants and paired read-only screens. Repeat with discovery disabled and on two real networks
before rollout. Two already-running events remain separate. Combining live boards, clocks or
tournament histories is outside this proposal.

## Implementation and verification constraints

- Keep wire contracts in `packages/shared/api`, browser lifecycle in `packages/shared-web/browser`,
  authority in `packages/shared-server/rallar-system`, configuration and routes in `apps/api-v1`
  and reusable HTTP scenarios in `packages/shared-test/black-box-runner`. Document new REST
  behavior in OpenAPI. Use private view invalidations and scoped rereads. Keep the public
  browser surface additive and UI-independent.
- All incoming database mutations use AppInbox. Read fresh authority, compute and validate the
  complete result, then conditionally write. Guard creation by absence, changes by exact
  revision, and admission by capacity and all dependent authority revisions. Commit state,
  receipt, event, durable result and final outbox together. Notify after commit. Conflicts
  return to QueueBox for a fresh attempt. Test idempotent replay, conflicting keys, expiry
  races, corrupt scope, retry exhaustion and outbox collision rollback on memory and PostgreSQL.
- Begin with focused Vitest suites for parties, group-state, room events and shared-web plus
  API route tests. Extend the #1430 guest workspace cluster proof. Run affected package and
  API typechecks, browser entrypoint, snapshot and bundle checks, PostgreSQL integration,
  medium-scale black-box and comparative state-write gates for mutation changes. Trace each
  registration and invocation through the guard, durable result and post-commit effect.
  Run navigation and direct-write checks. For Table run workspace test, build and test:browser
  using visible controls. Keep sensitive invitation flows out of recorded traces.
- Review every changed file and affected predecessor path per increment. Preserve independently
  used friend, QR, guest, queue and court paths. Remove duplicate policy or recovery logic
  introduced during integration. Record accepted architectural decisions in the decision record
  as implementation settles them.
- Roll out per application and workspace. Disable advertising and new permissions first on
  trouble, invalidate unused permissions and let valid visits continue under existing policy.
  Keep manual entry independent. Delete the plan in the completing PR.
