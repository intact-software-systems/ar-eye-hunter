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
defines what visitors can discover. Both are proposals. Verify the capabilities
present in the target branch before starting each integration.

| Owner      | Responsibilities                                                                                        | Delivery boundary                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Cards      | Card presentation, rules, deal, private views, game controls and native scores                          | Cards phases 1–3 deliver Game Night phase 4 once. Use the same release exercise in both plans.                                |
| Rallar     | Identity, rooms, admission, transport, game authority protocol, event grants and match result contracts | Consume the controls and checks proven in Game Night phases 1–2. Report a missing shared behavior to its existing owner.      |
| Game Night | Activity selection, seat allocation, launch, return, paired displays and evening points                 | Cards phase 4 consumes Game Night phases 3, 5 and 6 as each becomes available.                                                |
| Arena      | Browse games, present approved listings and link to game-owned spectator views                          | Cards phase 5 supplies safe descriptions and applies Arena phases 1, 3 and 4. Arena TV requires separate exhibition approval. |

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

## Phase 1 — Prove a private deal and one trick

1. Establish an independently buildable React and Vite app under
   `apps/rallar-cards`. Follow [browser startup](../../examples/browser-startup-room/README.md)
   for initial `rallar.setup` and separate post-login `rallar.start`. Use existing
   guest invitations, scoped [room entry](../../packages/shared-web/browser/rooms/entry/rallar-room-entry.ts)
   and shared controls where available. Start a private room with four player
   places. Verify the current issued session, full room reference and assigned
   role on the server. Derive the seat from admission, never from a client claim.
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
   Bind completion to the authorized match attempt. Return the same receipt
   for an identical retry and reject conflicting results. Do not expose raw
   result identities to spectators. Keep evening points outside Cards.
5. Let each player review a pass before confirming, inspect the last completed
   trick, read the rules and request a rematch. Use existing readiness and
   [rematch behavior](../../packages/shared/rallar-game/rematch.ts) where
   supported. A rematch gets a new match identity and a fresh deal.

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
Cards and build both independently. This completes the Game Night phase 4 pilot.

## Phase 4 — Join a shared Game Night

Offer Hearts as a four-seat activity through the host's existing selection
and [room event](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts)
operations. Keep the event court in the host scope. Accept a destination match
only through the approved cross-application exchange for the player, role and
occurrence. Never copy host credentials or assume shared browser storage.
If delegation is unavailable, retain standalone invitations and omit the
integrated launch. Game Night owns the return path and accepted evening score.

**Acceptance**

Run Checkers and Hearts concurrently across separate HTTPS origins. Transfer
one waiting guest's place before claiming a seat. Deny the former device. Drop a
launch acknowledgement, rotate a court and retry result delivery. Verify one
seat per player, one accepted result and no private cards on the paired TV.
Returning players keep their evening identity. Closing Hearts leaves Checkers
running. An abandoned game earns no points.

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

Run the shared mixed-visibility exercise. A public party and tournament can
coexist with a private Hearts game. Opt one player in and keep another hidden.
Verify the private game stays undiscoverable. In a separately approved public
game, withdraw an alias, then revoke the exhibition. Check search, TV, network
responses and stale links. The game continues without exposing hidden players.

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

Enable standalone play before integrated launches, then discovery. Disable
the affected entry point on failure and preserve authorized recovery for active
matches. On a private disclosure, stop delivery, revoke affected access and
verify isolation before reopening. Test that Table, Game Night and Arena
remain usable with Cards disabled. Remove this plan when the work is complete.
