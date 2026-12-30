# Rallar Party — play a quiz together on phones and a shared screen

Rallar Party is a proposed standalone SPA for social games. Start with Trivia.
Six friends join a private game from one QR invitation. Each phone shows the
question and four possible answers. Players confirm privately, see whether
their answer was accepted and learn the correct answer together. A seventh
browser can show the question and scores on a TV without taking a seat.
Unplugging the TV leaves the game playable on phones.

This is the release exercise for phases 1–3. Start with six players, five
original questions and a 20-second answer window per question. These are
pilot choices. The first release needs no Game Night host, Arena listing,
Cards installation or signed-in player. Test smaller groups before expanding
capacity. Never assume that a deployment permits a particular room size.

## Product boundaries and dependencies

**Rallar Party** names the game application. A **party** in Rallar is an
existing group of friends. Use **Host Trivia**, **Join game** and **Watch**
in this app. Reserve **Create party** for the existing
[party feature](../../packages/shared-web/browser/parties/rallar-party.ts)
and its [React panel](../../packages/shared-react/party-panel.tsx).
Keep the existing `RallarParty` SDK name for group operations.
A guest joining Trivia does not create a friendship or a persistent party.
Party leadership, game hosting, room administration and event organization
carry different permissions.

| Owner                                                                                   | Responsibility                                                                                       | Relationship to the other plans                                                                                                                            |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rallar Party                                                                            | Question content, answer rules, reveal, native score, phone controls and safe spectator view         | Owns the standalone release and supplies one game description and supported entry points.                                                                  |
| Rallar platform                                                                         | Scoped sessions, admission, room timing, delivery, game authority infrastructure and match contracts | Use existing owners directly. Extend only a verified gap, with a test at that owner.                                                                       |
| [Shared Game Night](https://github.com/intact-software-systems/ar-eye-hunter/pull/1508) | Audience terminology, activity allocation, event launch, return, device pairing and evening points   | Reuse phases 1–2 where available. Party phase 4 consumes Game Night phases 3, 5 and 6.                                                                     |
| [Rallar Cards](https://github.com/intact-software-systems/ar-eye-hunter/pull/1520)      | Hearts rules, hands, seat-specific views and native results                                          | Cards remains the second SPA pilot. Reuse its platform findings and privacy scenarios. Keep quiz logic independent.                                        |
| [Rallar Arena](https://github.com/intact-software-systems/ar-eye-hunter/pull/1517)      | Catalogue, approved discovery, navigation and exhibition presentation                                | Arena can show static metadata early. Party phase 5 supplies approved live content independently of phase 4. Arena never collects answers or grants seats. |

These are separate proposals. Check what has shipped before each integration.
After standalone play, Game Night and Arena integration can proceed independently.
A public description needs neither a running match nor a cross-app launch grant.
Arena can list Party once under **Apps** after standalone release and
approval. It can describe Trivia separately under **Games**. Keep question
packs, answer keys and invitations out of both views and the public JSON.

Follow [AGENTS.md](../../AGENTS.md) and the [repository standard](../../.agents/skills/rallar-code-writing/references/repo-code-style.md).
Trace behavior from each public operation to its owner and tests. Keep policy
visible, calculations pure and effects explicit. Use package APIs without
imports from other SPAs. Avoid copied examples, duplicate clocks, admission
services, polling loops, result stores and generic party-game frameworks.
No code, storage or protocol migration is proposed. Check consumers, remove
unused private paths and redundant tests in the affected change, and preserve
independent behavior coverage. Review changed files in full, including any
support files changed during cleanup. Leave unrelated code alone. Raise
incompatible public contract changes separately.

## Implementation order and parallel work

Follow the [shared foundation order](./rallar-game-foundation.md#phase-3--integrate-independent-consumers).
The foundation (#1560) lands first and owns reusable UI, middleware,
discovery contracts, API startup and deployment checks. Keep physical-device
validation deferred.

Reuse the approved Trivia description in the foundation for capacity and
scoring information. Account party offers belong to the existing Rallar
party service, independently of the Trivia room and shared display.

Party lands fourth, after Cards (#1520). Standalone Trivia, its adapter
and the shared display can proceed alongside Cards. Only event launch needs
Game Night (#1508). Arena (#1517) follows for discovery.

- **Wave 1.** Prepare question content, scoring examples and phone layouts
  alongside Cards. Keep common admission work with the Rallar owners.
- **Waves 2–3.** Build phases 1–2 in order while Cards proves Hearts.
  Reuse Game Night phases 1–2 findings where available. Qualify the
  standalone spectator in phase 3 without waiting for host pairing.
- **Wave 4.** Prefer phase 5 before phase 4. After phase 3, supply an
  approved Trivia view to Arena phase 4 while Game Night builds its
  independent host. Test publication and withdrawal with Arena once.
- **Wave 5.** Phase 4 requires phase 3, Game Night phase 6 and a configured
  six-seat court. Neither integration blocks the other. Omit event launch
  where capacity is unsupported.
- **Wave 6.** Evaluate phase 6 from the Trivia pilot independently of
  Arena replay or a second card game.

## Phase 1 — Join privately and play one timed question

1. Create an independently buildable React and Vite app under
   `apps/rallar-party`. Follow [browser startup](../../examples/browser-startup-room/README.md)
   for initial `rallar.setup` and separate post-login `rallar.start`.
   Use [temporary room creation](../../packages/shared-web/browser/rooms/entry/temporary-room-creation.ts),
   [guest redemption](../../packages/shared-web/browser/rooms/entry/redeem-guest-invitation.ts)
   and [scoped room entry](../../packages/shared-web/browser/rooms/entry/rallar-room-entry.ts).
   Use shared invitation controls where available. For local QR rendering
   reuse `uqr` as [Table does](../../apps/rallar-table/src/table-invitation.tsx).
   Provide a paste fallback without importing Table's component. Keep
   guest credentials out of presentation state. A standalone game has no
   court claim or Game Night queue.
2. Show admitted players and let the authorized host start. Bind the roster
   to distinct admitted players when play begins. Use existing
   [participant rules](../../packages/shared/rallar-game/read-rallar-game-participants.ts)
   and [live session roles](../../packages/shared/api/group-spectating.ts).
   A second tab cannot gain another answer. A late arrival waits for the next
   match or explicitly chooses authorized Watch.
3. Use the [shared deadline poll](../../examples/shared-deadline-poll/README.md)
   as a behavior reference. Use its fixed-cutoff approach for a server-owned
   quiz. Commit the opening and closing instants with the question occurrence.
   Drive the phone countdown with `rallar.compareDeadline` and the deployment's
   authority offset bound. Disable confirmation during clock uncertainty or
   stale access. Avoid a parallel director-controlled timer. If later games
   require editable room deadlines, use [room time operations](../../packages/shared-web/browser/rooms/time/room-time-operations.ts).
4. Follow [server-authoritative games](../../examples/server-authoritative-game/README.md).
   Register game mutations on Rallar AppInbox before workers start. Authorize
   each attempt against the current issued session, full room reference, match
   and question. Use trusted server time at the authority's acceptance decision.
   Accept only from opening inclusive to closing exclusive. Never trust a
   phone timestamp. An unaccepted request arriving after timeout is late.
5. Validate an option from the current question. The first accepted answer
   per player and occurrence wins. Guard the write against both duplicate
   answers and closure. Commit the private answer, exact acknowledgement
   and publication intent together. A retry of the same command returns its
   recorded decision even after closing. A different submission cannot replace
   it. On conflict let outer redelivery reread current authority and state.
6. Show **Answer received** only after confirmation. If the response is lost,
   read the player's own receipt before offering a retry with the same request
   identity. Use [Rallar Game](../../packages/shared/rallar-game/mod.ts) for
   game communication. Publish only the question, options, phase and cutoff
   to the room. Neither the answer key nor individual selections belong in
   shared snapshots, static client assets, logs or analytics.

**Acceptance**

Use two phones or isolated browser contexts with opposite clock skew. Submit
different answers together, then race two tabs for one seat. Drop a request,
lose an acknowledgement and retry after closure. Verify one accepted choice
per player, no vote at the exact cutoff and no disclosure in network traffic.
Reject a stale question, foreign room and replaced session. Exercise QR denial
and paste, keyboard selection, spoken option labels and visible confirmation.
Keep the underlying [clock tests](../../packages/tests/shared-web/session/shared-deadline.test.ts)
and [poll cases](../../packages/tests/shared-web/session/poll-authority.test.ts)
at their existing owners. Add Party tests for the quiz decisions.

## Phase 2 — Reveal, score and recover a complete game

1. Use a reviewed, server-held pack of five questions with one correct option
   and a short explanation each. Freeze the pack version and question order
   per match. Never send future questions or answer keys to the host browser.
2. At the cutoff the server closes the occurrence and scores its committed
   answers. Use the existing server scheduling and AppInbox delivery mechanisms.
   A deadline alone does not execute game logic. Recover overdue work after
   restart. A delayed close cannot accept a late vote or close the next question.
   Reveal only after the scoring commit, even if everyone answered early.
3. Give one point for a correct answer and zero for a wrong or missing answer.
   Use no speed bonus. Show the correct option, explanation and permitted
   standings. Each player can review their own answer. Keep other choices
   private. The game authority verifies the host before each advance from
   reveal. Neither event organization nor party leadership grants this right.
   If the host disconnects, finish the current window and hold at reveal
   until an authorized host returns or takes over under existing room policy.
   Room expiry before completion ends play without a winner.
4. On foreground return or reconnect, reread the authorized phase, original
   cutoff, score and private receipt. Ignore stale replies after room, account
   or occurrence changes. Dispose timers and subscriptions on exit. Keep a
   readable text countdown and avoid announcing every second to screen readers.
5. After the fifth reveal use [Rallar Match standings](../../packages/shared/rallar-match/standings.ts)
   with higher scores first and equal scores sharing rank.
   Finalize one [server-validated result](../../packages/shared-server/game/match-result.ts)
   per attempt. Preserve its original finish time and [result key](../../packages/shared/rallar-match/results.ts)
   across retries. Keep raw identities and answer histories out of public views.
   Use existing [rematch consent](../../packages/shared/rallar-game/rematch.ts)
   for a new standalone match. Event play returns to its host.

**Acceptance**

Play all five questions across six clients. Include a tie, an unanswered
question, a backgrounded phone and a host disconnect. Restart after accepting
an answer and again after scoring but before acknowledgement. Verify the same
cutoff, one reveal per question, no double points and one final result.
Test conflicting host advances, no active host, room expiry and fresh
rematch consent. A spectator cannot advance, answer or affect readiness.

## Phase 3 — Qualify the shared screen and private audience

Start with a separately admitted read-only spectator in the game's own view.
Prove the deployment supports that role alongside six players before offering
Watch. Never turn a player or organizer credential into a display shortcut.
Reuse Game Night pairing only when available for event screens. Show large
question text, labeled choices, countdown, reveal and permitted scores.
Every phone remains independently usable without a display.

Apply the Game Night audience choices. Default new sessions to **Private**.
Offer **Unlisted** only when the direct link's actual access is clear.
**Public** requires explicit publication to eligible signed-in viewers in the named
game and workspace. Keep **Show me in Discover** off for every player.
Listing, admission, watching, exhibition and replay are independent decisions.

**Acceptance**

Run the full release exercise with six phones and one TV. Inspect every
recipient's messages before and after reveal. Revoke the TV mid-question,
verify the stale display clears and finish on phones. Confirm a private game
never appears in discovery. Compare the public app URL with a private invitation.
Only the invitation can preview that room and joining needs a separate
action. Test an actual phone returning after suspension.

## Phase 4 — Bring the group together through Game Night

Use the optional six-seat exercise in Game Night phase 6. Each player
claims their own offer through [room events](../../packages/shared-web/browser/rooms/events/rallar-room-event.ts).
Game Night presents the launch, waiting guest transfer, pairing, return and
evening points. Leave allocation and release checks with Rallar. Offer
standalone play if no eligible six-seat court was configured.

Party verifies
the delegated participant, destination, role, occurrence and match, then
reports its committed native result through the authorized server path.
A launch carries no publication permission. Start the first question only
after all six players are admitted. The offer deadline never sets the quiz
cutoff. Recover an active player through the match without restarting the
clock. Event closure invalidates the launch even if question time remains.

**Acceptance**

Finish Checkers and Hearts, then let the six friends explicitly opt into
Trivia. Retry a lost launch and result acknowledgement. Reject an old court
grant after rotation. Close the event mid-question and verify an abandoned
attempt earns no evening points. On the successful path,
confirm one place per player, one evening score and
return to the same lobby. The paired display never receives private answers.

## Phase 5 — Publish approved experiences in Arena

Expose a safe Trivia description for signed-out browsing. A public listing
for a group looking for players and a live Trivia listing are separate.
Arena links to Party's authorized spectator destination. Supply an exhibition
only with separate approval. Withhold an identifying result when a player
cannot be represented safely. Keep live answers, future prompts, raw names
and invitation secrets out of discovery and display payloads.

**Acceptance**

Run the private Trivia variant of Game Night’s mixed-visibility exercise.
Withdraw one alias and revoke a separate public exhibition
during a pending refresh. Inspect search, TV, links and network responses.
Verify no old listing reappears on reconnect. Leave replays and multiplayer
tournament registration unavailable until their owners support this game.

## Phase 6 — Validate a second social game

Evaluate a drawing-and-guessing round after the Trivia pilot. Check existing
Rallar CRDT support for collaboratively authored drawings and existing room
messaging for guesses. Keep prompts, moderation, scoring and safe reveal in
the game. Establish content reporting and deletion behavior before public play.

**Acceptance**

Run a private round without creating another lobby, clock or multiplayer
service. A watcher cannot see the secret prompt. Both games retain standalone
entry and their own rules. Share UI only where the two games prove the same need.

## Delivery and rollback

Keep the first two slices concrete and reassess the others against the current
companion plans. Run focused behavior tests, affected typechecks and builds,
visible Playwright journeys and relevant API black-box checks for each change.
Exercise conflict, restart and replay at actual authority boundaries. Record
accepted decisions in the [decision record](../../docs/decisions/README.md).

Enable standalone play first. Enable displays, event launch and discovery
independently after their checks pass. Disable a failing surface without
ending unaffected games. On disclosure, stop delivery and revoke affected
access before reopening. Verify Table, Cards, Game Night and Arena still work
with Party unavailable. Remove this plan when implementation is complete.
