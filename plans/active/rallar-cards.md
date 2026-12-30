# Rallar Cards — play Hearts privately and together

Rallar Cards is a proposed independent SPA. Four friends open one invitation
on separate phones and play a complete game of Hearts without a Game Night
host or Arena account. Each sees only their own hand. An invited fifth person
can watch the trick and scores. A player who reconnects after passing cards
recovers the correct hand without repeating the pass. After scoring, the same
group can explicitly choose another game of Hearts.

This is the first release exercise. Later, a host can offer Hearts alongside
Checkers in one evening, and players who want an audience can publish an
eligible game in Arena. Standalone play must still work with Game Night and Arena offline.

## One owner for each decision

The [shared Game Night plan](https://github.com/intact-software-systems/ar-eye-hunter/pull/1508)
defines the common audience choices and the second SPA milestone.
The [Arena plan](https://github.com/intact-software-systems/ar-eye-hunter/pull/1517)
defines what visitors can discover. [Rallar Party](https://github.com/intact-software-systems/ar-eye-hunter/pull/1521)
owns the later Trivia integration. The games share platform operations and
privacy tests without importing one another's game code. Verify the capabilities
present in the target branch before starting each integration.

| Owner      | Responsibilities                                                                                        | Delivery boundary                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Cards      | Card presentation, rules, deal, private views, game controls and native scores                          | Cards phases 1–3 deliver Game Night phase 4 once. Use the same release exercise in both plans.                                            |
| Rallar     | Identity, rooms, admission, transport, game authority protocol, event grants and match result contracts | Consume the controls and checks proven in Game Night phases 1–2. Report a missing shared behavior to its existing owner.                  |
| Game Night | Activity selection, offer presentation, launch, return, paired displays and evening points              | Cards phase 4 supplies the destination for Game Night phase 5. Phase 6 changes the host only.                                             |
| Arena      | Browse games, present approved listings and link to game-owned spectator views                          | Arena phase 1 uses approved descriptions. Cards phase 5 supplies live listings and Watch. Arena TV requires separate exhibition approval. |

After standalone release and approval, Arena can list Cards once under
**Apps**. Hearts and future games each appear under **Games**. Supply
the landing page and game entry from the same owner even if they share
a URL. Keep hand histories, match snapshots and launch grants out of
both views and the public catalogue JSON.

Follow [AGENTS.md](../../AGENTS.md) and the [repository code standard](../../.agents/skills/rallar-code-writing/references/repo-code-style.md).
Trace behavior through the current owner and its tests. Use package APIs directly.
Keep defaults and authority checks visible, calculations pure and effects explicit.
Do not import another SPA, copy Table's sockets, fork a platform service or
create a universal card engine. Keep card-specific behavior in Cards until a
second game demonstrates a shared need. No code, protocol or data migration
is proposed. Remove unused private code and redundant tests in affected paths
after checking consumers. Preserve independent behavior tests. Review each
changed file in full, including support files changed during cleanup. Leave
unrelated code alone. Raise incompatible contract changes separately.

## Implementation order and parallel work

Follow the [shared foundation order](./rallar-game-foundation.md#phase-3--integrate-independent-consumers).
The foundation (#1560) lands first and owns reusable UI, middleware,
discovery contracts, API startup and deployment checks. Keep physical-device
validation deferred.

The foundation includes the approved Hearts description with Cards. Use
its player limit in the game and verify the description against the rules.
The shared catalogue can display Hearts before launch is approved.

Cards lands third, after Game Night (#1508). Build private hands and the
Hearts adapter against the foundation in parallel with the host. Use the host
for the joint launch proof. Party (#1521) and Arena (#1517) follow.

- **Wave 1.** Prepare Hearts rules, deterministic deals and hand controls
  while Game Night phases 1–2 verify entry and admission in Table.
- **Wave 2.** Use those verified operations for phases 1–3 in sequence.
  Run alongside Game Night phase 3. The standalone acceptance exercise
  also verifies Game Night phase 4. Keep the Hearts implementation here.
- **Waves 3–4.** Phase 4 needs the standalone proof and Game Night phase 3
  allocation. Deliver it with Game Night phase 5 as one host and destination
  exercise. Schedule phase 5 with Arena phase 4. Its publication work can
  proceed in parallel with phase 4 once standalone privacy passes.
- **Wave 5.** Evaluate phase 6 using evidence from Hearts. Reuse the
  proven return path when testing a second title.

## Phase 1 — Prove a private deal and one trick

1. Establish an independently buildable React and Vite app under
   `apps/rallar-cards`. Follow [browser startup](../../examples/browser-startup-room/README.md)
   for initial `rallar.setup` and separate post-login `rallar.start`. Use
   [temporary room creation](../../packages/shared-web/browser/rooms/entry/temporary-room-creation.ts),
   [guest redemption](../../packages/shared-web/browser/rooms/entry/redeem-guest-invitation.ts)
   and scoped [room entry](../../packages/shared-web/browser/rooms/entry/rallar-room-entry.ts).
   Standalone play requires no event court, offer or launch grant. Reuse
   [session role and spectator capacity](../../packages/shared/api/group-spectating.ts).
   Verify that the chosen admission flow supports four players and a separate
   invited watcher before enabling Watch. A fifth player slot is unsafe.
   If guest spectator admission is missing, close that gap at the existing
   admission owner before declaring phase 3 complete.
   Bind four distinct admitted players to stable Hearts seats for the match.
   Recheck the issued session, full room reference and role before each deal
   and private reply. A second tab cannot occupy another seat. A replacement
   membership cannot inherit a hand.
2. Implement a deterministic Hearts rules core for a standard 52-card deck.
   Reuse [computeShuffledOrder](../../packages/shared/random/compute-shuffled-order.ts)
   with a server-only secure randomness source for live deals. Inject fixed
   orders for tests. Preserve one committed deal per hand through retries.
   Keep shuffle inputs, undealt order and other hands off the client.
3. Use the [server-authoritative game example](../../examples/server-authoritative-game/README.md)
   and [Rallar Game](../../packages/shared/rallar-game/mod.ts). Register the
   Cards operation in server composition before workers start. Use AppInbox
   for incoming durable mutations. Read current authority and match revision,
   compute and validate the complete transition, then conditionally commit
   state, exact acknowledgement and publication intent together. Conflicts
   return to outer redelivery. Never create a second queue or inner retry loop.
4. Separate the shared trick and score view from the hand for one verified
   seat. The [authority installer](../../packages/shared-server/game/install-rallar-game-authority-server.ts)
   broadcasts ordinary command snapshots to the room. Use those only for
   common state. Deliver hands through a currently authorized recipient-specific
   read or reply. Verify the recipient and current seat again at delivery.
   If targeting cannot be proven, withhold the hand. Never place private cards
   in room events, common acknowledgements, logs, analytics or client caches.
5. Render a 13-card hand, current trick, turn indicator and score using real
   controls. Support touch, keyboard, visible focus and spoken rank and suit.
   Explain illegal choices without revealing another hand. Use a fixed no-pass
   hand for this first test. The first production hand follows phase 2.

**Acceptance**

Four isolated browser contexts see 13 distinct cards each, with all 52 cards
accounted for on the server. The two of clubs leads. Verify following suit,
a legal discard, trick ownership and the next lead. Inspect delivered HTTP
and WebSocket payloads. A fifth unauthorized context gets no hand. A repeated
command cannot play twice. A stale command or a command for another room
changes nothing. Reuse [shuffle tests](../../packages/tests/shared/random/compute-shuffled-order.test.ts)
and [publication tests](../../packages/tests/shared-server/game/rallar-game-authority-server-router-publication.test.ts)
for the underlying mechanisms. Test Cards' own projections separately.

## Phase 2 — Complete a standalone Hearts match

Use one documented pilot ruleset so tests, explanations and referee decisions
agree. These are proposed game choices, independent of platform policy.

1. Deal 13 cards each. Pass three left, right, across and then hold on successive
   hands, repeating that cycle. Validate three distinct owned cards. Keep each
   confirmed selection private until all four commit, then exchange all four
   sets atomically. A retransmission or reload cannot exchange twice.
2. The two of clubs opens. Follow suit when possible. If void, discard freely
   except that the first trick forbids penalty cards when a legal alternative
   exists. A discarded heart breaks hearts. Leading hearts requires broken
   hearts or a hand containing only hearts. Highest card of the led suit wins
   and leads next. Aces are high. The queen of spades alone does not break hearts.
3. After 13 tricks, score one point per heart and 13 for the queen of spades.
   Taking all 26 gives the shooter zero and each opponent 26. End after a hand
   when someone reaches 100 and there is a unique lowest score. If lowest is
   tied, continue until the tie breaks. Display hand and cumulative scores.
4. Use [Rallar Match standings](../../packages/shared/rallar-match/standings.ts)
   with lower penalties first and the [server-validated result](../../packages/shared-server/game/match-result.ts).
   Finalize the native result once in the Cards authority transaction.
   Keep the original completion time and [result key](../../packages/shared/rallar-match/results.ts)
   on retries. The key includes the finish time, so rebuilding it with a new
   clock reading would defeat deduplication. Return the committed receipt
   for the same attempt and reject a conflicting outcome. Do not expose raw
   result identities to spectators. Keep evening points outside Cards.
5. Let each player review a pass before confirming, inspect the last completed
   trick, read the rules and request a rematch. Use [player participation](../../packages/shared/rallar-game/read-rallar-game-participants.ts)
   and [rematch consent](../../packages/shared/rallar-game/rematch.ts) for
   standalone play. Spectators never vote. A rematch gets a new match identity
   and deal. In Game Night, return to the host for another allocation.

**Acceptance**

Use independent fixtures covering all pass directions, no pass, invalid
selections, simultaneous final submissions, forced first-trick penalties,
unbroken hearts and all scoring branches. Verify an ordinary hand totals 26
and a moon hand totals 78 across opponents. Play through a tied threshold,
finish and rematch using visible controls. Restart after a committed pass and
after a lost final acknowledgement. Recover one exchange and one result.

## Phase 3 — Prove recovery, privacy and spectator access

Finish the standalone release exercise with a separate authorized watcher.
An interrupted player keeps their place under the existing room policy.
Pause while required seats are absent. On expiry record an interruption
without a winner. Recover from authorized state after reconnect. Clear the
old hand on account, role, room or seat changes. Reject in-flight deliveries
to a replaced session. Spectators cannot pass, play, direct or trigger a deal.

Use **Private** by default for new Cards sessions. Offer **Unlisted** only
where link access can be explained accurately. **Public** requires deliberate
publication to eligible signed-in viewers in the named game and workspace.
Listing never grants entry, watching, broadcast or replay. Keep **Show me in
Discover** off for each player, including the host. Apply the shared audience
rules at the source before delivering any listing or view. Withhold unsupported
choices. A private player can play without being identified in discovery.

**Acceptance**

Inspect all five clients during passing, play, reconnect and seat replacement.
Only the current player for each seat receives that hand and their own private
pass information. A spectator sees the approved trick and scores only.
Revoke the watcher during a pending read. No later view arrives. Test switching
accounts and browser Back. Run the same admission scenarios against Table and
Cards and build both independently. From a clean browser open the public
Cards landing URL. Verify it neither creates a deal nor joins a room.
The standalone exercise completes the Game Night phase 4 pilot.

## Phase 4 — Join a shared Game Night

Cards supplies the four-seat Hearts option from the same game description
used for discovery. Each player accepts their own offer in the host UI through
[room events](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts).
The court stays in the host scope. Accept a destination match
only through the approved cross-application exchange for the player, role and
occurrence. Never copy host credentials or assume shared browser storage.
If delegation is unavailable, retain standalone invitations and omit the
integrated launch. Pass the existing native result through the authorized
server path for the bound occurrence. Cards never interprets host points,
claims a second offer or accepts a client-uploaded result. Game Night owns
the return path and evening score. After result acceptance or explicit
abandonment, the organizer or authorized director can release the court.
An event rematch requires fresh consent and a new occurrence.

**Acceptance**

Use Game Night phase 5's cross-origin exercise. Check Cards' side by
replaying a launch after rotation and retrying a committed result after
restart. Expect no extra seat, deal or score. Only a waiting guest transfers
through the event flow. An active hand uses authorized match recovery.
Run the same destination against the independent host in Game Night phase 6.
In the optional switch to Trivia, deliver a delayed hand update after return.
Neither Back nor reconnect may restore the old hand, pass choices or seat.
Only the accepted result remains available for evening scoring.

## Phase 5 — Publish eligible games to Arena

Expose safe game metadata from Cards' own description and approved launch
destination. A signed-out visitor can discover Hearts even with no live games.
Use existing room listing and access controls. Publish live activity only
with explicit approval. Respect private parents, blocks and withdrawn aliases.
Arena links to the Cards spectator view. An approved exhibition receives
only the public trick and scores. An invited Game Night display grants no
Arena TV rights. Leave public replay and four-seat tournaments unavailable
until their owners support them. The current [tournament binding](../../packages/shared/api/tournaments/tournament-types.ts)
assumes two entrants per match.

**Acceptance**

Supply the private match in Game Night's mixed-visibility exercise.
Use an existing supported tournament from another game. Verify the private
match stays undiscoverable. In a separately approved public game, withdraw
an alias and revoke the exhibition. Cards must stop sending the affected
fields and views while play continues. Arena verifies removal from its UI.

## Phase 6 — Expand the card library from evidence

Evaluate a second title with different rules, such as Crazy Eights. Reuse the
existing invitation, admission and result paths. Share only card operations and
controls proven identical by both games. Keep title-specific rules and scoring
separate. Computer opponents and same-screen play need their own privacy tests
before being offered.

**Acceptance**

The second title can launch independently, finish and return without a new
multiplayer stack. An unchanged Hearts match still passes its privacy and
scoring tests. Neither title loads the other's game code on initial entry.

## Verification and rollback

Keep the first two slices concrete. Reassess later work against the current
platform and companion plans. For each slice run focused rules and package
tests, affected workspace typechecks and builds, and visible Playwright flows
on desktop and phone. Exercise authenticated API boundaries, conflicts,
replay and server restart when authority changes. Record accepted decisions
in the [decision record](../../docs/decisions/README.md).

Enable standalone play first. Gate event launch and discovery separately.
Disable the affected entry point on failure and preserve authorized recovery for active
matches. On a private disclosure, stop delivery, revoke affected access and
verify isolation before reopening. Test that Table, Game Night and Arena
remain usable with Cards disabled. Remove this plan when the work is complete.
