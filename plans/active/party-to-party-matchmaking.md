# Match two parties in Rallar

## Outcome

Two independently gathered groups can choose **Find another party** and meet a compatible opponent
without exchanging a link. People who already know their opponent can still **Invite another
party**. Both routes lead to the same activity. Neither route dissolves the original parties.

Prove this as a reusable capability in two settings.

- In a fixed team game, two signed-in parties of two find each other. All four confirm and enter one
  room with their original sides intact. The game can recover the sides after reconnect.
- In Rallar Table, two temporary guest parties on different networks find each other for Game Night.
  A party of three can meet a party of two. One person can stay home. Those who join play rotating
  one-on-one games across parties and return to their own gatherings.

Implement the complete outcome. Base the new platform work on
[PR #1431](https://github.com/intact-software-systems/ar-eye-hunter/pull/1431). Build the example
on [PR #1437](https://github.com/intact-software-systems/ar-eye-hunter/pull/1437), which already
includes #1431 and Table from #1238. Open a draft against #1431's branch and a companion draft
against #1437's branch that integrates the platform changes. Author shared code only on the
platform branch and cross-link the drafts. Check actual ancestry and review each effective diff before
publishing. If a dependency has landed, use its integrated successor. Keep this plan on the platform
branch until the end-to-end outcome is proven.

## Evidence and ownership

Recheck these paths at implementation time. The proposals below are design targets. Record settled
contract and authority rulings in [the decision record](../../docs/decisions/README.md).

| Current owner | Evidence and consequence |
| --- | --- |
| [Parties and matchmaking](../../docs/architecture.md#durable-scoped-parties) | The leader already supplies the party and roster revision through `RallarMatchmaking.find`. PartyService owns membership. Reuse its invalidation and the matchmaker's session and presence checks. |
| [Cohort selection](../../packages/shared-server/rallar-system/matchmaking/compute-matchmaking-search.ts) | Whole parties and solos are ordered together. Exact seat filling permits 2+2, 2+1+1, 3+1 or 4. The proposal flattens the selected units. Raising the player count alone cannot guarantee opponents. |
| [API composition](../../apps/api-v1/src/composition/create-api-v1-party-services.ts) | Party capacity is derived from configured match size. A format's eligibility rule must never silently resize an existing party or change other games. |
| [Private result](../../packages/shared/api/matchmaking/matchmaking-snapshot.ts) | A matched player gets a room and leader. Active party bindings end. Games need a durable assignment specific to this match. |
| [RM1–RM4](../../docs/decisions/rooms.md) and [guest authority](../../packages/shared-server/rallar-system/room-events/invitations/invitation-authority.ts) | Temporary rooms use a scoped GroupRef. Signed-in parties use a PartyRef. Existing room authority supplies manager, roster revision, lease deadlines and write guards. Discovery is optional. |
| [Event seating](../../packages/shared/api/room-events/room-event-courts.ts) and [Table seating](https://github.com/intact-software-systems/ar-eye-hunter/blob/codex/nearby-table-1431/apps/rallar-table/src/game-night/seating.tsx) | Play next queues one player. An event queue party is a request for seats together. It cannot identify the gathering that sent a player. Table's six-person lobby and two-seat courts have different capacities. |

Extend the existing scoped matchmaker, private views, admission and event services. Share one
selection rule for finding two compatible whole sources. Keep different authority and consent
rules explicit. Do not add a second search queue, party store, confirmation engine, scheduler,
household identity or Table-specific matching algorithm. Keep game rules and scoring with the game.
Public IP, Wi-Fi and WebRTC reachability have no bearing on opponent eligibility or access.

## Next two slices

### 1. Select exactly two signed-in parties

Start with the [existing behaviour tests](../../packages/tests/shared-server/rallar-system/matchmaking/party-matchmaking.test.ts).
Demonstrate the default combinations and trace the public intent through `MatchmakingService`,
`computeMatchmakingSearch`, storage and private readback. Inventory policy decoding, configuration,
party capacity, recovery and all callers before settling the contract.

- Introduce an opt-in, server-configured opposing-party format in existing matchmaking policy.
  Keep ordinary seat filling as the default. For fixed matches require an even total with an
  eligible party of exactly half on each side. Reject invalid configuration and give ineligible
  leaders an actionable reason before occupying a slot. Never trim a roster.
- Where formats coexist, validate the requested activity and format against server configuration.
  Bind the resolved rules to pending work so scope, activity, format or incompatible policy changes
  cannot mix searches. Keep one application/workspace pool, its bounds and its deadline owner.
- Use the existing party bindings to distinguish sources. Choose the earliest eligible unit that
  has a compatible partner and its earliest compatible opponent using the current tie-break.
  Require two distinct, disjoint parties. Skip incompatible entries without consuming or reordering
  them. Preserve the pair through proposal construction. Keep external enablement off until the
  result and admission contract is complete.

**Exit proof.** In 2v2, A2 waits through solo searches and an incompatible group, then meets B2.
Neither a single group of four nor two solos can stand in for B2. Test equal timestamps, 3v3,
full queues, wrong scope, concurrent starts, a stale roster and a policy change. Prove ordinary
searches still fill seats and a full party still confirms immediately in that format. Check API
configuration and party creation together.

### 2. Commit and recover the two sides

Trace the last confirmation through `compute-matchmaking.ts`, `matchmaking-admission.ts`,
`MatchmakingReader`, the browser facade and room entry. Establish where an admitted game can read
the assignment even after the next search replaces an account's latest result.

- Derive the two sides once from the selected bindings. Validate an exact partition of the
  participants. Use match-local side identifiers and admitted player identities. Keep source
  references, revisions, session proofs and other private details server-side.
- Use the existing per-player confirmation, cancellation, expiry and final authority checks. Commit
  the immutable room-scoped assignment with ordinary cohort admission and private results. Read it
  through authorized room/game access. Never reconstruct it from participant order, the leader or
  a later party lookup. Give it the lifetime of the match. A side confers no administrative powers.
- Update shared contracts, strict decoders, storage, OpenAPI, browser recovery and shared controls
  together. Reuse the existing retry and refresh owners. Expose only the information needed at each
  step. Show the destination only after commit.

**Exit proof.** A decline, timeout, roster change or lost authority before commit ends the pending
match without partial admission or automatic requeue. Race the last confirmation against departure.
Replay a lost response and prove one room and one assignment. Reload, restart, change the original
party and start another search. The admitted game still recovers the same sides. An outsider cannot.
Prove it with the service integration suite and an independent shared API consumer.

## Remaining required outcomes

Choose the next one or two slices after reviewing the evidence above. These outcomes are part of
completion, even if the implementation order changes.

### Temporary parties can find an opponent safely

Use the same matching operation with guest-room authority. Share the existing source reads and
guards from invitations wherever semantics agree. A guest grant is scoped to its room. Never
invent an account or give guests access to general account matchmaking. Bind a search to a current
manager, source, roster term, scope and expiry. Fence a changed manager, leave-and-return, stale
browser, expired lease and conflicting invitation. Preserve rate limits and bounded queue cost.

Both leaders explicitly opt in. Return a private proposal with only the activity, relevant group
sizes, hosting role and deadline. No directory of strangers, private names, links, credentials or
rosters. Require compatible event rules and space for both groups, counting the organizer once.
Allow unequal groups for rotating play. Refuse incompatible layouts or capacities. Never silently
relax the requested format after a long wait.

### A match can authorize one shared event

Resolve the gap between a proposed opponent and an authorized destination. RM3 currently requires
a known delivery or pairing proof. Introduce a narrowly scoped alternative backed by the exact
live match and both leaders' consent. Keep friend and manual pairing checks intact. No fabricated
friendship, simulated QR exchange, general invitation secret or automatic entry.

Prefer a symmetric search. Offer hosting to the earlier compatible leader. Use existing recoverable
event creation and require proof that the chosen host controls both the source and the destination.
Have the host explicitly accept and create the event, then the other leader accept that offer.
Bind consent to the exact parties, roster terms, activity, organizer session and lobby. Recheck
both invitation slots and authority at commit. Use existing invitation acceptance and claims.
Hosting includes the organizer's place. Everyone else, including the receiving leader, can join
individually, stay or join later while eligible. Avoid a second round of match confirmations.
For matched events, restrict player entry to the two authorized sources. Prove a generic link,
nearby request or unrelated invitation cannot bypass this restriction. Leave ordinary events alone.

Prove the handoff is single-use and recoverable across a lost reply or restart. Competing offers,
decline, expiry, a host disappearing during creation, capacity changes, moderation and revocation
must leave no usable stale grant or duplicate lobby. Bound and clean up abandoned destinations.
Respect one active invitation per source. A failed or withdrawn invitation preserves both original
gatherings and respects RM3 for already admitted members.

### Table demonstrates the whole journey

Keep Table responsible for wording, game choice, layout and rendering. Provide reusable controls
and recovery through the platform. Both direct invitation and Find another party reach the same
Game Night. Where opposing play is selected, carry an event-local side through admission, including
the organizer, and preserve it through guest transfer. Never expose the source room or derive sides
from display names. Use the existing court allocator to offer opposite sides on human tables.
Queue A1, A2, B1, B2 in that order on two human tables. Prove A1 and A2 cannot play each other,
A1 meets B1 and A2 meets B2. Repeat after device transfer, reload and return. Preserve fair order
within each side, ordinary seating elsewhere, computer tables, offer expiry and return to the queue.

Extend [the evening scenario](https://github.com/intact-software-systems/ar-eye-hunter/blob/codex/nearby-table-1431/apps/rallar-table/browser/game-night/evening.spec.ts)
using visible controls and isolated browsers on two simulated exits. Start independently with
discovery disabled, find without a link, accept, sit out, play, reconnect, rotate and return.
Demonstrate unequal sizes and a second round. Also prove cancellation followed by a fresh search,
the existing private invitation path, and no admission across scopes. Keep physical phones on two
networks as a separate rollout check. Do not claim a simulation proves that check.

## Implementation instructions for every slice

1. Implement the plan completely, adapting to evidence while preserving both user journeys. Keep
   only the next two slices concrete. Recover current owners, registration and runtime paths,
   existing consumers, examples, tests and affected legacy. State the observable change, its direct
   proof and a package or application check before edits.
2. Use sub-agent-driven development and independent testing. Assign a bounded implementation to a
   sub-agent and have a separate test agent verify the result. Establish current behaviour first
   for a feature and prove the new outcome at its owning boundary. For a suspected bug, static
   analysis is a hypothesis. Reproduce it before any
   platform change. Require a failing regression test, the smallest correction at the responsible
   layer and a passing rerun. Classify infrastructure or obsolete test coupling separately.
3. After **each** slice, have one independent agent step back and assess the original problem,
   vision, whole plan, user journeys and reuse. Have another review the actual PR diff, including
   interactions across the stack. Have a separate agent fix confirmed findings with strict
   red–green–refactor TDD. Rerun affected tests and both reviews against the revised change until
   no findings remain. Record evidence and reasons for dismissed hypotheses.
4. Use shared libraries, one owner per check and one implementation per behaviour. Remove unused
   code. Plan no legacy fallback or data migration. Verify real consumers and stored contracts
   before changes. Stop for a genuine compatibility decision if evidence contradicts that premise.
   Apply full touched-file standards, recursively including changed support files and excluding
   independent untouched code. Review legacy impact per slice and again across the final diff.
5. Keep implementation and fixes in draft. Update each PR at the start, after each slice, after
   review and fixes, regularly during long slices and at material decisions or blockers.
   Record plans, results, rulings,
   alternatives, validation evidence and remaining risks under Goal, Changes, Acceptance,
   Validation, Risk and rollback, and Follow-up. Keep durable decisions in the repository and
   progress in the PR. Do not create a parallel ledger.

## Validation and release

- Start with the matchmaking and party service tests, then affected invitations, event allocation,
  browser and shared React suites. Typecheck affected packages and API consumers. Build Table and
  run its unit and Playwright tests. Check public API snapshots and browser bundle boundaries.
  Update REST contracts and shared black-box recipes alongside each changed operation. Extend
  [matchmaking](../../packages/shared-test/black-box-runner/tests/api-v1/api-v1-matchmaking.json)
  and [event invitation](../../packages/shared-test/black-box-runner/cluster-proofs/room-events/prove-event-invitations.ts)
  coverage and run both against the affected services.
- All incoming mutations use AppInbox. Trace read, pure compute and validation, guarded write,
  commit and publication. Prove one attempt per delivery, fresh QueueBox redelivery on conflicts,
  deadline enforcement at commit per RM4, replay, rollback and final convergence on real PostgreSQL.
  Include cross-node races and stale notifications. Run the repo style and navigation checks,
  manual 5/5 review, required medium-scale and mutation performance comparisons per Rallar testing.
- Before broad validation run `npm run pr:delivery -- status` for each PR. Resolve actual conflicts.
  Check the complete stack, update product and architecture docs, and prove a second consumer can
  use the platform without Table imports. Measure wait time, expiration and successful starts with
  bounded dimensions. Keep opt-in rollout per application. Disabling new searches must preserve
  ordinary matching, private invitations and existing room recovery.
- Remove this plan in the completing change before handoff. Run `npm run pr:delivery -- ready`
  once per completed revision and follow the current Branch Release Gate to success or a concrete
  blocker. Return to draft for fixes. Stop on merge. Report any unverified rollout checks explicitly.
