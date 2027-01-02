# Rooms

| Decision      | Title                                           | Status   |
| ------------- | ----------------------------------------------- | -------- |
| [RM1](#rm1)   | Discovery is a temporary view of a private room | In force |
| [RM2](#rm2)   | Guest consent belongs to group membership       | In force |
| [RM3](#rm3)   | A shared destination has one consent decision   | In force |
| [RM4](#rm4)   | Commit before the earliest admission deadline   | In force |
| [RM5](#rm5)   | Match two whole parties in the existing pool    | In force |
| [RM6](#rm6)   | Each matched member carries their own side      | In force |
| [RM7](#rm7)   | One guest manager reserves one whole gathering  | In force |
| [RM8](#rm8)   | A live proposal authorizes one pending invite   | In force |
| [RM9](#rm9)   | Opposing players take individual seats          | In force |
| [RM10](#rm10) | The match selects the activity                  | In force |
| [RM11](#rm11) | Only assigned players can re-enter a team match | In force |

### RM1

- Date: 2026-12-26
- Status: In force; amended by RM25
- Question: How can someone find a local gathering quickly without publishing a private room?
- Options: Public listing, a same-network hint, WebRTC reachability or private invitation.
- Decision: Let a present temporary-room manager or guest event organizer opt into a renewable
  advertisement. Only configured application and workspace pairs participate. Derive the lookup
  key from the trusted request address at ingress. Return only a label, handle, availability and
  expiry during discovery. Require explicit selection before disclosing a scoped room reference.
  Keep invitation links independently usable.
- Reason, as the plan states it: Shared exits can group strangers, and peers on the same network
  can have different addresses. Discovery has no standing to authorize membership.
- Code and tests: `apps/api-v1/src/nearby/`, `packages/shared-server/rallar-system/nearby/`,
  `packages/shared-web/browser/rooms/nearby/`, `packages/tests/shared-server/rallar-system/nearby/`,
  `tests/playwright/rallar-black-box/full-stack-nearby-pickup.spec.ts`
- Source: [PR #1431](https://github.com/intact-software-systems/ar-eye-hunter/pull/1431), first increment.

### RM2

- Date: 2026-12-26
- Status: In force
- Question: How can an uninvited guest request a place and recover an approval?
- Options: Redeem a guest invitation, grant general guest administration, or use the pending member
  with a private proof binding.
- Decision: The pending group member owns consent. AppInbox commits the pending row and a
  short-lived private binding to the application, advertisement, visitor and transport digest.
  The issuing host can approve or decline that exact request. The guest can cancel. A grant
  rechecks the room, host generation, advertisement, request and capacity and writes the normal
  membership, lease and transport in the same transaction. An independently verified private
  invitation may supersede the transient request. The guest can recover an approved seat with
  the original browser proof after the advertisement ends.
- Reason, as the plan states it: Invitation redemption already includes consent. An applicant
  needs no seat or transport. Reusing group admission preserves its capacity and moderation rules
  without adding another roster or general management rights.
- Code and tests: `packages/shared-server/rallar-system/group-state/mutation/membership/guest-admission-change.ts`,
  `packages/shared-server/rallar-system/nearby/nearby-admission-service.ts`,
  `packages/tests/shared-server/rallar-system/group-state/mutation/guest-admission-change.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/room-events/prove-nearby-rooms.ts`
- Source: [PR #1431](https://github.com/intact-software-systems/ar-eye-hunter/pull/1431), second increment.

### RM3

- Date: 2026-12-26
- Status: In force
- Question: What does accepting a Game Night invitation on behalf of a party authorize?
- Options: Move an entire group, send invitations per member, or share a destination with two
  existing rosters and admit each willing member separately.
- Decision: Keep one active invitation per participating source. An organizer who also leads the
  sending party selects the destination. Guests use a private pairing fragment, a single offer
  and a matching code checked by the sender. Account leaders use existing friend delivery.
  Both paths require the receiving leader's consent. Recheck both roster terms, organizer term,
  sharing session, moderation and available places. Invalidate unused permissions on a changed
  roster. A claim binds the member once, with a separate credential for a guest destination.
  Commit the claim, membership and private refresh notices together through AppInbox.
  Revoke unused entry without evicting an admitted player. The exact friend delivery must
  still exist. Restoring a friendship cannot revive a dismissed invitation. Guest claims live
  privately on the event and follow guest transfers. A new invitation to the same lobby cannot
  give the same source member a second active place or override an organizer removal.
- Reason, as the plan states it: A household can stay together while individual members play or
  sit out. Ordinary friend delivery shares a destination. Matchmaking chooses opponents. Neither
  a move nor a queue registration expresses voluntary entry into an already chosen event.
- Code and tests: `packages/shared-server/rallar-system/room-events/invitations/`,
  `packages/shared-web/browser/rooms/events/event-invitations.ts`,
  `packages/tests/shared-server/rallar-system/room-events/invitations/`,
  `packages/shared-test/black-box-runner/cluster-proofs/room-events/prove-event-invitations.ts`
- Source: [PR #1431](https://github.com/intact-software-systems/ar-eye-hunter/pull/1431) and
  [Table #1437](https://github.com/intact-software-systems/ar-eye-hunter/pull/1437).

### RM4

- Date: 2026-12-26
- Status: In force
- Question: How can an approval stay valid when an AppInbox write waits past its deadline?
- Options: Check when the worker reads the request, or also guard completion in the transaction.
- Decision: Supply the earliest applicable deadline alongside a conditional write. After writing
  the guarded changes and receipt, compare that deadline with both the existing completion time
  and the database clock. A missed deadline rolls back the whole attempt. QueueBox redelivers
  for a fresh read. Retained results stay replayable. Commands without deadlines keep their
  existing transaction path.
- Reason, as the tests show: A request or session can expire while its revision stays unchanged.
  Reading an application clock before the transaction missed that case. The database can also
  reach the deadline ahead of the application clock.
- Code and tests: `packages/shared-server/rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts`,
  `packages/tests/shared-server/rallar-system/app-inbox/handler/app-inbox-write-deadline.test.ts`,
  `packages/tests/shared-server/rallar-system/nearby/nearby-admission-races.test.ts`,
  `packages/tests/shared-server/rallar-system/room-events/invitations/invitation-consent.test.ts`
- Source: [PR #1431](https://github.com/intact-software-systems/ar-eye-hunter/pull/1431), deadline review.

### RM5

- Date: 2026-12-26
- Status: In force
- Question: How can one application offer ordinary matchmaking and equal opposing parties?
- Options: Change the seat count, maintain separate pools or retain the choice in each party binding.
- Decision: An application allows specific roster sizes through `opposingPartySizes`. The leader
  requests `opponents: true` on a party search. Bind that choice to the current roster. Pair the
  earliest compatible distinct parties of equal size in the existing scoped queue. Keep their
  searches out of ordinary seat filling through policy changes. Disabling a size refuses new
  starts while pending searches can still cancel or expire and proposals can finish.
- Reason, as the plan states it: An exact seat total also allows a full party on its own or
  opponents assembled from solo players. Changing that total would change party capacity.
- Code and tests: `packages/shared/api/matchmaking/matchmaking-policy.ts`,
  `packages/shared-server/rallar-system/matchmaking/compute-matchmaking-search.ts`,
  `packages/tests/shared-server/rallar-system/matchmaking/party-matchmaking.test.ts`,
  `packages/tests/shared-server/rallar-system/parties/party-matchmaking-service.test.ts`
- Source: [PR #1442](https://github.com/intact-software-systems/ar-eye-hunter/pull/1442).

### RM6

- Date: 2026-12-26
- Status: In force
- Question: Where can a game recover opponents after the account starts its next search?
- Options: Retain party pointers, attach both rosters to the group or store a side on the admitted member.
- Decision: Derive the match-local side from the selected party binding. Show it at confirmation
  and assign it to the member through trusted cohort admission. Preserve that member's side through
  subsequent lifecycle writes. The game reads the authorized roster. A later party edit affects
  only future matches.
- Reason, as the tests show: The latest matchmaking view changes on a new search. Existing
  membership visibility limits which player records the reader may see. Keeping the assignment on
  each member avoids a second roster visible in the group's aggregate fields.
- Code and tests: `packages/shared-server/rallar-system/matchmaking/matchmaking-party-search.ts`,
  `packages/shared-server/rallar-system/group-state/mutation/membership/read-new-group-cohort-admission.ts`,
  `packages/tests/shared-server/rallar-system/parties/party-matchmaking-service.test.ts`,
  `apps/api-v1/test/matchmaking/matchmaking-integration.test.ts`
- Source: [PR #1442](https://github.com/intact-software-systems/ar-eye-hunter/pull/1442).

### RM7

- Date: 2026-12-26
- Status: In force
- Question: How do temporary parties of different sizes find an opponent without guest accounts?
- Options: Queue every guest separately, add a guest queue or let the current manager enter one
  existing search with an authoritative roster term.
- Decision: Give the current manager one ticket in the application and workspace pool. Use a
  scoped room credential and the same manager, roster, session, invitation slot and expiry checks
  used for private sharing. The server resolves an activity to an exact capacity and court layout.
  Pair the oldest compatible sources that fit together. Never use network proximity. Expiry and
  cancellation release the proposal without entering anyone. The host must still choose to host.
- Reason, as the tests show: Two managers can recover a 3+2 proposal while keeping the other
  gathering's room, names and credentials private. Existing room-access invalidations and deadline
  reads suffice for private updates. Account confirmation can never admit this pair.
- Code and tests: `packages/shared-server/rallar-system/matchmaking/event-match-authority.ts`,
  `packages/shared-server/rallar-system/room-events/invitations/read-event-invitation.ts`,
  `apps/api-v1/test/matchmaking/event-match-integration.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/room-events/prove-event-invitations.ts`
- Source: [PR #1442](https://github.com/intact-software-systems/ar-eye-hunter/pull/1442).

### RM8

- Date: 2026-12-26
- Status: In force
- Question: What authorizes a pending invitation between strangers?
- Options: Exchange a pairing secret, grant general entry to the lobby or consume one live proposal
  when its designated manager creates the event.
- Decision: The guest creation request proves control of the source session and binds the destination
  organizer credential. Recheck both managers, roster terms, slots, format and proposal deadline.
  One AppInbox commit settles the match, creates the lobby and courts and publishes a pending
  invitation. The receiving manager accepts before the proposal expires. Existing invitation claims
  then govern voluntary entry. Only the organizer starts in the lobby. Keep the side in each
  private event claim. The lobby rejects generic entry, advertising and fresh pairing.
- Reason, as the tests show: Concurrent retries recover one lobby. A changed recipient or wrong
  layout fails before creation. A member may stay home. Revocation stops new claims and preserves
  existing admissions under RM3. The original event idle and close deadlines bound abandoned rooms.
- Code and tests: `packages/shared-server/rallar-system/room-events/invitations/matched-event.ts`,
  `packages/shared-server/rallar-system/room-events/temporary-event-service.ts`,
  `apps/api-v1/test/matchmaking/event-match-integration.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/room-events/prove-event-invitations.ts`
- Source: [PR #1442](https://github.com/intact-software-systems/ar-eye-hunter/pull/1442).

### RM9

- Date: 2026-12-26
- Status: In force
- Question: How can an event rotate opponents without splitting or exposing either gathering?
- Options: Preassign permanent pairs, run a separate queue per side or constrain the existing court choice.
- Decision: Keep one event queue. Opposing players request one seat each. Use each private claim's
  side to fill the oldest compatible human vacancy by offer revision. When no opponent is
  waiting, take the first empty court. One-seat computer tables need no opponent.
  Within one mutation, each opposing offer advances the logical revision to preserve queue order
  across simultaneous releases and expiries. The storage guard still uses the entry revision.
  Device transfer moves the claim together with the offer. Ordinary events retain multi-player
  queue entries.
- Reason, as the tests show: Capacity alone seats the first two arrivals together even when both
  came from one gathering. Requiring one claim per queued player also prevents a bundled request
  from bypassing the order. Expiry, removal and requeue continue through the existing allocator.
- Code and tests: `packages/shared/api/room-events/room-event-courts.ts`,
  `packages/shared/api/room-events/opposing-courts.ts`,
  `packages/tests/shared/api/room-events/opposing-courts.test.ts`
- Source: [PR #1442](https://github.com/intact-software-systems/ar-eye-hunter/pull/1442).

### RM10

- Date: 2026-12-26
- Status: In force
- Question: How does a game enforce the agreed activity when the host supplies a display name?
- Options: Parse the title, interpret game rules in the platform or carry the selected activity
  through the event and its private views.
- Decision: Copy the live ticket's activity into the event when consuming the proposal. Provide
  `matchedActivity` to authorized invitation and event readers. Keep titles as presentation.
  The application resolves its game and rules from the agreed activity.
- Reason, as the tests show: Two games can use identical court layouts. A host could choose a
  different title without changing the layout. Clients and referees need the same trusted value
  after reload and after searches have been disabled.
- Code and tests: `packages/shared-server/rallar-system/room-events/invitations/matched-event.ts`,
  `packages/shared/api/room-events/event-invitation.ts`,
  `packages/tests/shared-server/rallar-system/room-events/invitations/matched-event-handoff.test.ts`
- Source: [PR #1442](https://github.com/intact-software-systems/ar-eye-hunter/pull/1442).

### RM11

- Date: 2026-12-26
- Status: In force
- Question: Who can take a vacated place in a match between two signed-in parties?
- Options: Admit any player who fits, store a separate roster or use the original side assignments.
- Decision: Keep the two sides fixed. Only the initial cohort admission can assign a side.
  A returning player keeps the stored assignment and still needs ordinary room permission.
  Invitations, direct membership changes, waiting and spectator entry cannot add outsiders.
  Ordinary seat filling and rotating guest events retain their existing admission rules.
- Reason, as the tests show: Checking capacity alone let an outsider join after a departure.
  An outsider could also receive the roster through a membership request without joining.
- Code and tests: `packages/shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts`,
  `packages/tests/shared-server/rallar-system/group-state/mutation/matched-membership.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/room-events/prove-party-matchmaking.ts`
- Source: [PR #1442](https://github.com/intact-software-systems/ar-eye-hunter/pull/1442).
