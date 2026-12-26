# Rallar Table decisions

The Hex, Shogi, Xiangqi and larger Go browser tests cited in RT23–RT27 now live in
[`browser/recovery/`](../../apps/rallar-table/browser/recovery).

| Id            | Decision                                                      | Status                    |
| ------------- | ------------------------------------------------------------- | ------------------------- |
| [RT1](#rt1)   | Accept a complete turn in one operation                       | In force                  |
| [RT2](#rt2)   | Keep the game independent of its opponent and renderer        | In force                  |
| [RT3](#rt3)   | Use the creator as director for casual games                  | In force                  |
| [RT4](#rt4)   | Submit a Morris mill and removal as one turn                  | In force                  |
| [RT5](#rt5)   | Check room compatibility and use the accepted next seat       | In force                  |
| [RT6](#rt6)   | Use chess.js with the bounded worker                          | In force                  |
| [RT7](#rt7)   | Play Copenhagen Hnefatafl with explicit end conditions        | In force                  |
| [RT8](#rt8)   | Share a room link by QR and reveal the join code separately   | In force                  |
| [RT9](#rt9)   | Keep accepted rolls and bonus turns in the match              | In force                  |
| [RT10](#rt10) | Verify every seat before publishing a private view            | In force                  |
| [RT11](#rt11) | Award another Ludo roll on sixes                              | In force                  |
| [RT12](#rt12) | Exchange with blockers inside the goal camp                   | In force                  |
| [RT13](#rt13) | Share shot outcomes and keep fleets private                   | In force                  |
| [RT14](#rt14) | Draw one tile at a time and score a single round              | In force                  |
| [RT15](#rt15) | Restore device-local setup choices by account                 | In force                  |
| [RT16](#rt16) | Invite a verified opponent to a fresh table                   | In force                  |
| [RT17](#rt17) | Require every seat to agree to a new game                     | In force                  |
| [RT18](#rt18) | Score 9×9 Go by agreement with dispute resumption             | In force                  |
| [RT19](#rt19) | Opt into guest event hosting per deployment                   | In force                  |
| [RT20](#rt20) | Verify guest players and spectators for each round            | In force                  |
| [RT21](#rt21) | Transfer the organizer role independently of play             | In force                  |
| [RT22](#rt22) | Verify the evening game before switching court credentials    | In force                  |
| [RT23](#rt23) | Swap the Hex opening while keeping Rallar seats fixed         | In force                  |
| [RT24](#rt24) | Keep Shogi drops and promotion in one accepted action         | In force                  |
| [RT25](#rt25) | Admit Go players by board size                                | In force; amended by RT27 |
| [RT26](#rt26) | Track Xiangqi threats by piece identity                       | In force                  |
| [RT27](#rt27) | Pack large Go snapshots without losing repetition history     | In force                  |
| [RT28](#rt28) | Offer additional difficulty choices per game                  | In force                  |
| [RT29](#rt29) | Install at a stable address and rediscover guest visits       | In force                  |
| [RT30](#rt30) | Treat table alerts as requests to check a private offer       | In force                  |
| [RT31](#rt31) | Limit diagnostics to a privacy-safe field preview             | In force                  |
| [RT32](#rt32) | Move a guest without losing the seat offer deadline           | In force                  |
| [RT33](#rt33) | Reuse game rules and public boards at Game Night              | In force                  |
| [RT34](#rt34) | Fill the human pair before offering a computer game           | In force                  |
| [RT35](#rt35) | Count each result once and show public views on TV            | In force                  |
| [RT36](#rt36) | Let the referee decide timed Four in a Row turns              | In force                  |
| [RT37](#rt37) | Pause new features independently while preserving recovery    | In force                  |
| [RT38](#rt38) | Hand off a shared screen after a complete local turn          | In force                  |
| [RT39](#rt39) | Pair a read-only screen without joining the event             | In force                  |
| [RT40](#rt40) | Register tournament entrants separately from lobby devices    | In force                  |
| [RT41](#rt41) | Separate station permissions from TV viewing                  | In force                  |
| [RT42](#rt42) | Referee digital cups across restarts                          | In force                  |
| [RT43](#rt43) | Score leagues and challenges independently of the boards      | In force                  |
| [RT44](#rt44) | Require agreement at physical boards                          | In force                  |
| [RT45](#rt45) | Limit calls and name reuse to the current participant and tab | In force                  |
| [RT46](#rt46) | Find another party for two Checkers tables                    | In force                  |

### RT1

- Date: 2026-12-22
- Status: In force
- Question: When should Checkers change the position, history and side to move?
- Options: Commit each jump or the complete path.
- Decision: Commit one complete legal path. The board may preview an unfinished jump sequence.
  Crowning ends the turn. Any complete capture sequence is valid when captures are available.
  Count repetition with the same side to move. Draw on the third occurrence or 80 consecutive
  turns without a capture or movement by an uncrowned man.
- Reason: A partial capture must never hand the opponent the turn. A single revision also lets
  the computer and a remote player submit the same action.
- Code and tests: `apps/rallar-table/src/checkers`, `apps/rallar-table/tests`
- Source: [Rallar Table plan, computer game](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT2

- Date: 2026-12-22
- Status: In force
- Question: What should another board game reuse?
- Options: Share a square board model or share the table lifecycle.
- Decision: Share the table lifecycle. Keep legal actions, notation, search and board interactions
  with the game. The computer proposes a move. The same rules decide whether to accept moves
  from the worker and from human players. Keep Three.js resources outside the rules.
- Reason: A game with a placement action needs neither a jump path nor an eight-by-eight board.
  Computer play also needs to remain available without an API connection.
- Code and tests: `apps/rallar-table/src`, `apps/rallar-table/tests`
- Source: [Rallar Table plan, adding a game](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT3

- Date: 2026-12-22
- Status: In force
- Question: Who can accept turns when two people play Checkers?
- Options: Dedicated server, peer consensus or the room creator as Rallar Game director.
- Decision: Use the creator's browser for casual games. Require a two-player code room, share
  the scoped link separately from the code and bind each seat to an authenticated participant
  after explicit readiness. A Web Lock limits the browser profile to one online table at a time.
  Reconcile uncertain moves with the director's full snapshot before resending the same command.
  Both players must accept a rematch, which swaps colours and gets a new ID.
- Reason: Reusing the local rules and existing room and match APIs avoids adding game storage.
  A modified host can cheat. Losing the host's state ends the table without awarding a win.
  Rated games would need a separate authority decision.
- Code and tests: `apps/rallar-table/src/online`, `apps/rallar-table/src/table-room.ts`,
  `apps/rallar-table/tests/online`, `apps/rallar-table/browser/friend.spec.ts`
- Source: [Rallar Table friend play](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT4

- Date: 2026-12-22
- Status: In force
- Question: How should a Morris player form a mill and take a stone?
- Options: Synchronize an intermediate capture phase or submit the complete choice together.
- Decision: Preview the placement or movement locally and submit it with one removal, including
  when two mills close. Protect stones in mills unless all opposing stones are in mills.
  Ivory opens. After placement a player with three stones may fly. A third occurrence with
  the same player to move or 100 movement turns without capture draws the game.
- Reason: Both opponents can validate one complete action through the same rules. A background
  refresh must preserve a pending choice. Resigning discards it. A single history entry records
  the accepted move and removal.
- Code and tests: `apps/rallar-table/src/morris`, `apps/rallar-table/tests/morris`,
  `apps/rallar-table/browser/friend.spec.ts`
- Source: [Rallar Table Morris](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT5

- Date: 2026-12-22
- Status: In force
- Question: What identifies compatible players and dictates the next turn?
- Options: Infer the game from its link and alternate seats, or check the room and use the accepted position.
- Decision: The room records the game ID and rules version. A mismatched guest leaves before Ready.
  A second tab waits for the first to finish closing. Take the next seat from the accepted board.
  Reversi automatically skips a player with no move, retaining one revision per placement.
  On recovery replace a missed position without replaying motion. An unchanged revision keeps
  pending input. The match and board must agree on a terminal result except for resignation.
- Reason: Display names can change, moves can be missed, and a forced pass gives the same
  seat another turn. A game-specific network command for passing would add another failure point.
- Code and tests: `apps/rallar-table/src/online`, `apps/rallar-table/src/reversi`,
  `apps/rallar-table/tests/online`, `apps/rallar-table/browser/reversi.spec.ts`
- Source: [Rallar Table Phase 1](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT6

- Date: 2026-12-22
- Status: In force
- Question: How should Chess enforce rules and choose a reply on a phone?
- Options: Use [chess.js](https://github.com/jhlywa/chess.js) with the existing search, or
  add [Stockfish.js](https://github.com/nmrugg/stockfish.js) for stronger play.
- Decision: Use chess.js 1.4.0 (BSD-2-Clause, licence included) for legal moves and canonical
  algebraic notation. Reconstruct rights, counters and repetitions from the accepted history
  when validating snapshots. Automatically draw on a third occurrence or 50 moves each
  without a capture or pawn move. Run bounded search in the worker.
- Reason: The initial Chess build produced a 39.86 kB worker and a 38.55 kB lazy board chunk
  (13.34 kB compressed). The npm package totals were 724 kB for chess.js and 205 MB for
  Stockfish 19.0.2 (GPL-3.0), before selecting any engine build. The smaller dependency keeps
  casual play simple at the cost of engine strength. Neither dependency is needed at startup.
- Code and tests: `apps/rallar-table/src/chess`, `apps/rallar-table/tests/chess.test.ts`,
  `apps/rallar-table/browser/chess.spec.ts`
- Source: [Rallar Table Chess](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT7

- Date: 2026-12-22
- Status: In force
- Question: Which rules should govern king capture and the end of a siege?
- Options: A simplified corner race or [Copenhagen Hnefatafl](https://aagenielsen.dk/copenhagen_rules.php)
  with explicit rulings for repetition, exit forts and scarce forces.
- Decision: Use the Copenhagen 11×11 layout, hostile throne and corners, shieldwalls and a strong
  king. The attacker must close the trap. The king can escape at a corner or form an exit fort.
  For this table a fort needs a mobile edge king, an interior with no attackers and guards
  protected against capture on both axes. Encirclement wins for the attackers. A player
  without a move loses. A third occurrence with the same side to move loses for the defenders.
  A lone king against one attacker draws.
- Reason: Both browsers and the computer must reach the same result without an adjudicator.
  Recording prior positions since the last capture suffices for repetition. Verify the
  recorded board and repetition history by replaying accepted turns on receipt.
- Code and tests: `apps/rallar-table/src/hnefatafl`, `apps/rallar-table/tests/hnefatafl.test.ts`,
  `apps/rallar-table/browser/hnefatafl.spec.ts`
- Source: [Rallar Table Hnefatafl](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT8

- Date: 2026-12-22
- Status: In force
- Question: How does a phone identify the right game and room?
- Options: Encode admission credentials or share the same code-free link as manual entry.
- Decision: Encode only the canonical Rallar room URL and game ID. Hosts reveal the join code
  separately. Validate the same destination for direct links, pasted links and local camera scans.
  Check the authenticated room metadata before Ready. Never join from a scan alone.
- Reason: Existing links already survive sign-in. Keeping the code separate limits what a screenshot
  discloses. A local decoder can stop the camera on exit without sending frames to a third party.
- Code and tests: `apps/rallar-table/src/read-invitation.ts`, `apps/rallar-table/src/table-invitation.tsx`,
  `apps/rallar-table/src/qr-scanner.tsx`, `apps/rallar-table/browser/invitations/scanner.spec.ts`
- Source: [Phase 2 invitations](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT9

- Date: 2026-12-22
- Status: In force
- Question: Where do dice rolls and bonus turns belong?
- Options: Let each board roll on display or have the match owner supply accepted rolls.
- Decision: Roll at creation and after a valid nonterminal turn. Use the prior roll in notation.
  Backgammon plays single games without a cube. Kalah starts with four seeds in each of twelve
  pits. An empty landing pit captures only with seeds opposite. The rules choose the next seat.
- Reason: Reconnecting must preserve the dice. Only the match owner needs randomness, and
  the worker can evaluate legal choices independently. A Kalah bonus uses the same turn path.
- Code and tests: `apps/rallar-table/src/roll-die.ts`, `apps/rallar-table/tests/backgammon.test.ts`,
  `apps/rallar-table/tests/mancala.test.ts`
- Source: [Phase 2 games](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT10

- Date: 2026-12-22
- Status: In force
- Question: Who may see a deal and decide turns for larger tables?
- Options: Extend the trusted creator browser or move authority for these games to the Table server.
- Decision: Keep Rallar sessions and group membership authoritative for admission. A single
  in-memory Table process verifies the players, applies the same rules as computer play and
  publishes separate views over a same-origin socket. Reserve the first seat for the creator.
  Require unanimous rematch votes and rotate seats. Leaving closes the table. Pause for
  a disconnected player for one minute. At larger tables resignation ends play without a winner.
- Reason: A player-hosted director can inspect every hand. The existing two-seat authority
  remains suitable for casual public boards. There are no new database writes. An interrupted
  process loses its games.
- Code and tests: `apps/rallar-table/server/`, `apps/rallar-table/tests/referee.test.ts`,
  `apps/rallar-table/tests/table-server.test.ts`
- Source: [Phase 2 multiplayer](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT11

- Date: 2026-12-22
- Status: In force
- Question: Which Ludo rules apply at two to four seats?
- Options: Grant bonus turns on captures or only on sixes.
- Decision: Enter on six and roll again on every six. Finish exactly. Stars and starts
  are safe. Pawns may jump others but may share a space only at safe stops and home.
- Reason: One roll and one pawn selection or pass form a complete, replayable action.
- Code and tests: `apps/rallar-table/src/ludo/`, `apps/rallar-table/tests/ludo.test.ts`
- Source: [Phase 2 Ludo](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT12

- Date: 2026-12-22
- Status: In force
- Question: How can a player finish Chinese Checkers if another player occupies the goal?
- Options: Count occupied holes as filled or let the incoming marble exchange with a blocker.
- Decision: Fill all ten holes with your own marbles. Steps and final hop landings can swap
  with an opponent in your target camp, including moves from inside it. Keep your goal marbles
  in that camp. Other camps may be crossed but are never resting places. Skip blocked seats. If nobody can move the game is a draw.
- Reason: A passive defender could otherwise seal the last two holes behind the advancing
  marbles. The mobile game reproduced this stalemate over 480 turns.
- Code and tests: `apps/rallar-table/src/chinese-checkers/`, `apps/rallar-table/tests/chinese-checkers.test.ts`
- Source: [Phase 2 Chinese Checkers](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT13

- Date: 2026-12-22
- Status: In force
- Question: Which parts of a naval battle may leave the referee?
- Options: Broadcast both boards or derive a view for each seat.
- Decision: Each player deploys five ships on a ten-by-ten chart in turn, then fires once per
  turn. Announce deployments without locations. Show each player their own fleet and the
  public shots and outcomes. Keep the opposing layout private even after a win.
- Reason: Concealing hulls in the interface would expose the fleet in browser memory.
  The worker and remote seat must have the same information.
- Code and tests: `apps/rallar-table/src/battleship/`, `apps/rallar-table/browser/battleship/battleship.spec.ts`
- Source: [Phase 2 Battleship](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT14

- Date: 2026-12-22
- Status: In force
- Question: How does a double-six draw round end?
- Options: Draw until playable or pass immediately when blocked.
- Decision: Deal seven tiles per player. Ruby opens with any tile. Draw one tile at a time
  while blocked. With an empty stock, consecutive passes end the round. Lowest pip count
  scores the difference, with equal pips a draw. Going out scores the opponent’s remaining
  pips. A rematch starts a fresh round.
- Reason: One action per draw keeps stock order and the next decision stable across a reconnect.
  Public history identifies played tiles but never names a drawn tile.
- Code and tests: `apps/rallar-table/src/dominoes/`, `apps/rallar-table/tests/dominoes.test.ts`
- Source: [Phase 2 Dominoes](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT15

- Date: 2026-12-22
- Status: In force
- Question: What should Play again restore?
- Options: Persist a match or save catalogue choices locally.
- Decision: Remember three distinct games after their first turn. Restore supported choices for confirmation.
  Use separate Rallar Data stores for anonymous play and each scoped account. Reset pending choices on account change.
  A started computer game keeps its original owner through rematches.
- Reason: Reopening a shortcut should never join a room or expose a previous player's position.
- Code and tests: `apps/rallar-table/src/library/`, `apps/rallar-table/browser/return.spec.ts`
- Source: [Phase 3 library](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT16

- Date: 2026-12-22
- Status: In force
- Question: How can two returning players meet again?
- Options: Reuse a code, require a mutual friendship or offer a fresh invite-only Rallar room.
- Decision: Save a verified opponent ID and local label only on request at a result. Offer a fresh two-seat
  room through an in-memory app service. Require named admission, acceptance and Ready. Expire pending offers
  after five minutes or ten seconds without sender polling. Resolve cancellation before releasing the room.
- Reason: The rooms list did not surface pending direct invitations in the API probe. Rallar admission
  still isolates the room. The separate link and code flow stays available if either person cannot use offers.
- Code and tests: `apps/rallar-table/server/offers.ts`, `apps/rallar-table/browser/invitations/`
- Source: [Phase 3 invitations](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT17

- Date: 2026-12-22
- Status: In force
- Question: How can everyone switch games without scanning a new code?
- Options: Create a new room per title or retain the original room and start fresh games inside it.
- Decision: Keep the original Rallar admission, owner and group size. Each seat must agree to the same
  result, proposal and compatible title. A new series gets a fresh referee or a distinct game topic.
  Only the original director may host. Revalidate participants and pause voting on disconnect.
  Close the table on departure or loss of the in-memory room.
- Reason: Changing admission would require another join. A referee can verify its own result.
  In a browser-hosted game both players attest to the same match and revision under the existing casual trust model.
- Code and tests: `apps/rallar-table/server/game-night.ts`, `apps/rallar-table/browser/invitations/game-night.spec.ts`
- Source: [Phase 3 switching](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT18

- Date: 2026-12-22
- Status: In force
- Question: What ends a teaching game of 9×9 Go?
- Options: Automatic dead-stone estimates or agreement with the option to resume.
- Decision: Capture before testing suicide. Forbid repeating any earlier board by placement. Passes are exempt.
  Two passes start alternating review. Mark whole groups, with any change resetting agreement. Two successive
  approvals finish the game. A player resuming clears all marks and plays first. The computer disputes marks on
  its stones. Count live stones and territory after agreed removals, with shared regions neutral and White +7.5.
  Black 40 against White 34 with seven neutral points gives White a 1.5 point win.
- Reason: Exact board history is practical at 81 intersections. The inspected
  [Goban engine](https://github.com/online-go/goban/blob/main/src/engine/GobanEngine.ts#L1400-L1410)
  bounded its repetition search. Keeping the rules local gives the worker and referee the same deterministic replay.
- Code and tests: `apps/rallar-table/src/go/`, `apps/rallar-table/tests/go.test.ts`, `apps/rallar-table/browser/go.spec.ts`
- Source: [Phase 3 Go](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT19

- Date: 2026-12-23
- Status: In force
- Question: How should Table host a private evening without enabling anonymous event creation on every Rallar deployment?
- Options: Change the shared default policy or let each deployment supply its own application policy table.
- Decision: Use the existing guest event policy decoder with a deployment override. Limit the Table development API to the default workspace with
  six participants and two courts. The browser has a separate opt-in for showing Game Night.
- Reason: Table creation returned 403 where the pickup example succeeded. The temporary room setting did not enable
  guest events. An explicit setting preserves existing defaults and lets operators limit hosting independently of the UI.
- Code and tests: `apps/rallar-table/local-api.ts`, `apps/api-v1/src/configuration/read-api-v1-configuration-environment.ts`,
  `apps/api-v1/test/configuration/guest-event-environment.test.ts`
- Source: [Game Night](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT20

- Date: 2026-12-23
- Status: In force
- Question: Who runs a guest round while the organizer watches and waits in the queue?
- Options: Appoint a seated browser, require account play or run the existing rules in the Table server.
- Decision: Rallar owns the event, offers and court occupancy. A single Table instance runs each round in memory.
  Verify current event access for public projections and require a claimed offer and active court membership for moves.
  Scope rounds to the lobby, court and occurrence. Check match identity and revision for actions.
- Reason: The private court refused a queued watcher. The private event read worked for both lobby and seated guests.
  This leaves account verification intact for friend games. A disconnected player can resume while the referee lives.
  Release an interrupted table without awarding a winner. A process restart loses the position.
- Code and tests: `apps/rallar-table/server/verify-round.ts`, `apps/rallar-table/server/table-round.ts`,
  `apps/rallar-table/tests/game-night/round.test.ts`, `apps/rallar-table/browser/game-night/rotation.spec.ts`
- Source: [Game Night](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT21

- Date: 2026-12-23
- Status: In force
- Question: How should two tables continue when the host leaves?
- Options: Move the games to a replacement host or keep the referee running and transfer only event management.
- Decision: Leave each court on its own occurrence. Offer hosting to a participant and require acceptance.
  After unexpected host loss show a claim only when Rallar supplies the current recovery claim.
  The local pilot uses the default server grace period with no nominated successors.
- Reason: A live handover to a seated participant preserved both courts. Rallar immediately denied the
  former organizer access to the private roster. A second participant was able to claim control after
  the new host disconnected. A name or local timer cannot prove that a player may take over.
- Code and tests: `apps/rallar-table/src/game-night/organizer-controls.tsx`,
  `apps/rallar-table/browser/game-night/evening.spec.ts`
- Source: [Game Night](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT22

- Date: 2026-12-23
- Status: In force
- Question: How can visitors consent to a game and watch Battleship without seeing other players’ ships?
- Options: Accept a game selected by the first socket, ask players to vote at every round or bind the lobby to one game.
- Decision: Put the game and creator label in the Rallar event title. Verify the durable title and active lobby
  session before court entry. Keep the selected game fixed until the event expires. A name grants no rights.
  Use the existing seat projection for players and send watchers only shot results, public history and match status.
  At first registration after a referee restart, mark occupied occurrences interrupted until release.
- Reason: The guest event API lacks a game preference in its queue. A visitor could read the title with the lobby
  grant and received 403 with the court grant. The title preserves the choice through recovery without exposing
  the invitation to the referee. The referee cannot restore lost positions. Conservative interruption can cost
  an unstarted pair its seats, but prevents silent resets even when both browsers lose their local state.
- Code and tests: `apps/rallar-table/server/event-courts.ts`, `apps/rallar-table/server/table-round.ts`,
  `apps/rallar-table/tests/game-night/battleship.test.ts`, `apps/rallar-table/browser/game-night/fleet.spec.ts`
- Source: [Game Night](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)

### RT23

- Date: 2026-12-23
- Status: In force
- Question: How should the second player take the first move in Hex?
- Options: Exchange players’ colors or reflect the opening stone and change its color.
- Decision: Blue may use its first action to replace the red stone at the transposed coordinate.
  Red moves next. Both participants retain their seat and edge pair. Reapply the public move list
  when checking a received position, including the single swap action.
- Reason: A swap changes the board without granting a different player control of a seat. Replaying
  the bounded list distinguishes a swapped opening from an illegal first blue move after recovery.
- Code and tests: `apps/rallar-table/src/hex`, `apps/rallar-table/tests/hex`, `apps/rallar-table/browser/hex.spec.ts`
- Source: [Advanced classics, Hex rules](https://github.com/intact-software-systems/ar-eye-hunter/blob/59b14c729/plans/active/rallar-table-advanced-classics.md#hex-rules-and-interaction)

### RT24

- Date: 2026-12-23
- Status: In force
- Question: What does a Shogi player send when choosing a promotion or dropping a piece?
- Options: Publish each selection, or submit one complete move in USI notation.
- Decision: Only the completed action advances the match. Use MIT-licensed tsshogi for legal moves
  and verify canonical notation and allowed drop types in Table. Replay the accepted history to
  check recovered hands, side and repetition. Fourfold repetition draws automatically unless
  a continuous checker loses. Only a valid entering-king declaration is offered.
- Reason: Both players can cancel a preview without changing the board. The library parser accepts
  trailing text and king drops, so parsing alone cannot authorize a turn.
- Code and tests: `apps/rallar-table/src/shogi`, `apps/rallar-table/tests/shogi`, `apps/rallar-table/browser/shogi.spec.ts`
- Source: [FESA rules, articles 3 and 5](https://fesashogi.eu/rules/)

### RT25

- Date: 2026-12-23
- Status: In force; amended by RT27
- Question: How do players and the referee agree on a Go board size?
- Options: Version the setup protocol to negotiate dimensions, or register each size as a rules identity.
- Decision: Keep `go` version 1 for 9×9. Register `go-13` version 1 for 13×13.
  Resolve a shared grid from the board length. Check the length against the admitted identity
  before accepting a move or displaying the friend board. Use the same scoring and superko rules.
- Reason: Room verification already includes game, version and player count. Setup, invitations,
  recent games and rematches can carry this choice without another negotiation.
- Code and tests: `apps/rallar-table/src/go`, `apps/rallar-table/server/create-referee.ts`,
  `apps/rallar-table/tests/go-13.test.ts`, `apps/rallar-table/browser/go-13.spec.ts`
- Source: [Advanced classics](https://github.com/intact-software-systems/ar-eye-hunter/blob/59b14c729/plans/active/rallar-table-advanced-classics.md#later-outcomes-and-decisions-to-earn)

### RT26

- Date: 2026-12-23
- Status: In force
- Question: Does repeating a Xiangqi board automatically end the game?
- Options: Draw on repeated positions, or adjudicate continuous threats and lack of progress.
- Decision: Adopt Club Xiangqi rules. Track each piece by its starting square. Count consecutive
  threats to the same target, allowing six, twelve or eighteen for one, two or more attackers
  respectively. When the opponent is at the limit, allow the immediate reply to resolve mutual
  offences. Checking loses against chasing. Equal offences draw. Track progress and effective
  moves separately from the absolute 300 turns per side. Stalemate loses.
- Reason: A board alone cannot show which piece was chased. Use BSD-licensed
  `@weshell/xiangqi.js` for legal moves and the Table history for adjudication. Both Shogi and
  Xiangqi can verify snapshots by replaying the canonical actions shown in history.
- Code and tests: `apps/rallar-table/src/xiangqi`, `apps/rallar-table/tests/xiangqi`,
  `apps/rallar-table/browser/xiangqi.spec.ts`, `apps/rallar-table/src/online/matches-notation.ts`
- Source: [Club Xiangqi basic, advanced and automatic drawing rules](https://www.clubxiangqi.com/rules/)

### RT27

- Date: 2026-12-23
- Status: In force
- Other entries: amends RT25
- Question: How can a late 19×19 reconnect retain exact positional superko?
- Options: Send a full character per point, use a lossy history cutoff, or encode each position exactly.
- Decision: Register `go-19` version 1 for 19×19 under the same admission rules as RT25.
  On 19×19 only, group four consecutive points into one base-three number and store it
  as one printable character. The fixed size makes the last group's empty padding unambiguous.
  Keep all prior keys. Keep the existing smaller games' representation.
- Reason: Complete 19×19 trials reached 165,690 bytes with one character per point. Every prior
  position remains relevant for enforcing superko, including on the reconnecting player's board.
- Code and tests: `apps/rallar-table/src/party/games.ts`, `apps/rallar-table/src/go/stones.ts`,
  `apps/rallar-table/server/create-referee.ts`, `apps/rallar-table/tests/large-go.test.ts`,
  `apps/rallar-table/browser/large-go.spec.ts`
- Source: [Advanced classics, larger Go](https://github.com/intact-software-systems/ar-eye-hunter/blob/59b14c729/plans/active/rallar-table-advanced-classics.md#later-outcomes-and-decisions-to-earn)

### RT28

- Date: 2026-12-23
- Status: In force
- Question: Which games can offer Beginner and Expert?
- Options: Expose all five labels everywhere, or qualify extra choices per game.
- Decision: Add both choices for Hex, Checkers, Reversi and Four in a Row. Use one list for setup
  and saved choices. Beginner deliberately offers a low-scoring one-ply reply. Expert permits
  four times the Hard node budget and ten plies. Keep the best completed iteration. Leave the
  existing choices, legal move generation and worker watchdog in place.
- Reason: The deeper search scored more wins than losses against Hard in these four small paired
  trials and found a forced Four in a Row win missed on Hard. Mancala split its six games evenly.
  The trial supports offering alternatives, with no guarantee of a win or rating at any level.
- Code and tests: `apps/rallar-table/src/library/difficulty.ts`, `apps/rallar-table/src/search-turn.ts`,
  `apps/rallar-table/browser/difficulty.spec.ts`, `apps/rallar-table/tests/four-in-a-row.test.ts`
- Source: [Advanced classics, stronger opponents](https://github.com/intact-software-systems/ar-eye-hunter/blob/59b14c729/plans/active/rallar-table-advanced-classics.md#later-outcomes-and-decisions-to-earn)

### RT29

- Date: 2026-12-24
- Status: In force
- Question: How can players return to an evening after closing the installed app?
- Options: Install an invitation URL, rely on the previous tab, or launch the library and find saved visits.
- Decision: Install at the origin root. Retain scoped lobby references for discovery and keep guest
  proofs in the credential store. On explicit resume, read the private event again. A failed home
  navigation offers retry. Let the browser activate worker updates when existing windows have closed.
- Reason: A Home Screen launch can lose tab history. Shared installation metadata must stay free
  of invitations. A cached board cannot establish who currently holds a seat.
- Code and tests: `apps/rallar-table/src/install/`, `apps/rallar-table/src/game-night/game-night-visits.ts`,
  `apps/rallar-table/browser/install/install.spec.ts`, `apps/rallar-table/browser/game-night/cold-start.spec.ts`
- Source: [Connected Game Night](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md)

### RT30

- Date: 2026-12-24
- Status: In force
- Question: What may a notification tap do for a guest?
- Options: Claim a seat on tap or reopen a verified private offer for explicit acceptance.
- Decision: Enroll after a tap and show confirmation only for the corresponding Rallar event action.
  Withdraw consent per device and event. Use the SDK to decode the push, retain the click and compare
  the offer revision and deadline. Confirm access to the lobby before showing the offer. Leave the
  decision to take a seat with the player. Offer a choice when another game is open.
- Reason: A device subscription can serve several events. It cannot establish consent for one evening.
  A guest may have moved or an offer may have expired before delivery. A Home Screen launch can
  discard the URL and a notification can arrive during a match.
- Code and tests: `apps/rallar-table/src/install/table-worker.ts`, `apps/rallar-table/src/game-night/alerts/`,
  `apps/rallar-table/src/game-night/seating.tsx`, `apps/rallar-table/browser/game-night/alerts/`
- Source: [Connected Game Night, table-ready alerts](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#2-get-a-table-ready-alert-and-return-safely)

### RT31

- Date: 2026-12-24
- Status: In force
- Question: How can a field tester describe a missed offer without sharing a private game?
- Options: Capture raw network logs or show a bounded local report of existing observations.
- Decision: Gate the drawer at build time. Separate lobby, round and Friend observations.
  Display known roles, revisions, relative times and connection outcomes. Copy only the
  preview on request. Exclude identifiers, endpoints, commands, boards and personal data.
- Reason: A probe can change the connection under test. A subscription or an open socket
  alone cannot confirm an offer, delivery or a claim. Missing measurements stay unknown.
- Code and tests: `apps/rallar-table/src/diagnostics/`, `apps/rallar-table/browser/diagnostics/`
- Source: [Connected Game Night, diagnostics](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#rallar-diagnostics-panel)

### RT32

- Date: 2026-12-24
- Status: In force
- Question: How can a guest move from the browser into a separate installation at capacity?
- Options: Join a second time or redeem a guest transfer on the original event.
- Decision: Issue or cancel through GuestEventTransfer. Offer redemption before joining
  even when full. Reuse the SDK grant, replay protection and transfer status. Preserve
  the offer deadline and require fresh consent on the new device.
- Reason: Only the event can move a place without creating a second player. A revoked
  connection alone cannot distinguish transfer from removal or network loss.
- Code and tests: `apps/rallar-table/src/game-night/transfer/`,
  `apps/rallar-table/browser/game-night/transfer.spec.ts`
- Source: [Connected Game Night, guest transfer](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#remaining-phase-6-outcomes)

### RT33

- Date: 2026-12-24
- Status: In force
- Question: Which parts of each new game belong in the Game Night referee?
- Options: Build a separate engine per mode or call the existing rules and validators.
- Decision: Share the public position types, validate each turn through its game and
  let the existing match rules enforce turn order. Keep Battleship projection separate.
  Reuse the same boards for seats and read-only spectators.
- Reason: The server owns accepted moves and reconnect snapshots. A watcher may see
  the entire Hex, Reversi or Four in a Row board. A Battleship fleet must remain private.
- Code and tests: `apps/rallar-table/server/round-match.ts`,
  `apps/rallar-table/src/game-night/round-table.tsx`, `apps/rallar-table/browser/game-night/titles.spec.ts`
- Source: [Connected Game Night, more games](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#remaining-phase-6-outcomes)

### RT34

- Date: 2026-12-24
- Status: In force
- Question: How can a third guest play without displacing a human pair?
- Options: Add a fake participant or dedicate one table to a single guest and a referee-controlled opponent.
- Decision: Use Rallar's ordered court capacities of two and one. Offer the human pair first.
  The guest explicitly accepts a computer game. Use existing Easy move selection with the
  same referee turn checks and only the computer's own view of a hidden board.
- Reason: The computer needs no identity, admission or seat claim. A late guest cannot
  replace it during play. The normal two-table setup remains available for four people.
- Code and tests: `apps/rallar-table/src/game-night/table-layout.ts`,
  `apps/rallar-table/server/play-computer-turns.ts`, `apps/rallar-table/browser/game-night/mixed.spec.ts`
- Source: [Connected Game Night, mixed tables](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#remaining-phase-6-outcomes)

### RT35

- Date: 2026-12-24
- Status: In force
- Question: How can one display follow two games and count each result once?
- Options: Infer winners from displayed snapshots or count accepted terminal turns in the Table referee.
- Decision: Accumulate scores in the evening, separate human and computer results and
  return public participant codes. Use the lobby membership and spectator views for TV.
  An unseated viewer takes one lobby place. Do not add a public broadcast URL.
- Reason: Reconnecting or changing hosts can replay a position. Only the referee can
  distinguish a new result from a repeated view. Interrupted games score nothing.
  Restarting this in-memory referee loses the standings.
- Code and tests: `apps/rallar-table/server/evening-scores.ts`,
  `apps/rallar-table/src/game-night/standings/scoreboard.tsx`, `apps/rallar-table/browser/game-night/standings.spec.ts`
- Source: [Connected Game Night, evening standings and TV](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#remaining-phase-6-outcomes)

### RT36

- Date: 2026-12-24
- Status: In force
- Question: Who decides when a turn ends if a phone sleeps or a move races the clock?
- Options: Use a local countdown or serialize expiry with verified turns in the Table referee.
- Decision: Offer a 30-second turn only for Four in a Row. Default to untimed.
  Keep the deadline through reconnects. A connected mover can play while
  the opponent is absent. At or after the deadline the
  opponent wins. Require a current court occurrence before awarding the result.
  The client displays server time and waits for the referee to settle the game.
- Reason: A suspended tab cannot decide a match. A released court must not earn
  points when an old timer wakes. An offer deadline governs a different decision.
- Code and tests: `apps/rallar-table/server/table-round.ts`,
  `apps/rallar-table/tests/game-night/turn-clock.test.ts`, `apps/rallar-table/browser/game-night/clock.spec.ts`
- Source: [Connected Game Night, timed games](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#remaining-phase-6-outcomes)

### RT37

- Date: 2026-12-24
- Status: In force
- Question: How can a pilot pause one feature without stranding a guest?
- Options: Disable all Game Night entry or independently hide new actions in the next client build.
- Decision: Gate enrollment, issuing transfer codes, hosting extra games, mixed
  tables, standings with TV and timed creation independently. Preserve withdrawal,
  pending click handling, code cancellation and redemption, admission and existing
  rounds. Serve the replacement worker at the original scope.
- Reason: Clearing a visit or changing the rules of a running match breaks return
  from an invitation. Client settings govern rollout. Rallar and the referee
  continue to own authorization and results.
- Code and tests: `apps/rallar-table/src/game-night/`, `apps/rallar-table/browser/game-night/rollout.spec.ts`
- Source: [Connected Game Night, evidence and rollout](https://github.com/intact-software-systems/ar-eye-hunter/blob/9eec9904af514dc9152c8954443a1b210aa2f397/plans/active/rallar-table-connected-game-night.md#evidence-and-rollout)

### RT38

- Date: 2026-12-26
- Status: In force
- Question: When can a second person use the same board?
- Options: Hand over after each gesture or wait for a complete legal turn.
- Decision: Four in a Row and Checkers share the existing match rules. Wait for the next player's
  confirmation after an accepted turn. Swap starters on rematch. Keep the game on this page and
  outside personal history and tournament results.
- Reason: A Checkers jump may require further captures. The accepted position identifies the next actor.
- Code and tests: `apps/rallar-table/src/local/pass-and-play.tsx`, `apps/rallar-table/browser/local/pass-and-play.spec.ts`
- Source: [Tournament Night, shared play](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md#1-play-a-complete-match-on-one-device)

### RT39

- Date: 2026-12-26
- Status: In force
- Question: How can a television follow a full evening without a participant seat?
- Options: Join as another guest or approve an event-scoped public projection.
- Decision: The organiser approves a short-lived display code. The Table referee retains the
  event access evidence in memory and uses the spectator projection for each current table.
  A screen presents only its own key. It must pair again after referee restart.
- Reason: The existing joined view requires event membership. A shared screen needs public boards
  and standings without participant controls, host credentials or private positions.
- Code and tests: `apps/rallar-table/server/display-pairing.ts`, `apps/rallar-table/src/game-night/display/`,
  `apps/rallar-table/browser/game-night/display.spec.ts`, `apps/rallar-table/tests/game-night/display.test.ts`
- Source: [Tournament Night, TV pairing](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md#2-pair-a-tv-to-a-live-evening)

### RT40

- Date: 2026-12-26
- Status: In force
- Question: How can people without devices participate alongside Rallar guests?
- Options: Require one account per person or let Table assign entrant numbers within a Rallar event.
- Decision: Table allocates a stable number for each entrant and rechecks Rallar event access on
  every request. A phone can take over a manual entry with organiser approval. Other guests see
  participant numbers until a player agrees to publish a name.
- Reason: The existing individual tournament accepts four registered principals. Exercising it with
  a repeated identity, no principal and a fifth principal confirmed that it cannot represent this
  eight-person evening. The guest lobby remains the authority for membership and hosting.
- Code and tests: `apps/rallar-table/server/tournament/`, `apps/rallar-table/src/tournament/`,
  `apps/rallar-table/tests/tournament/roster.test.ts`, `apps/rallar-table/browser/tournament/registration.spec.ts`
- Source: [Tournament Night](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md)

### RT41

- Date: 2026-12-26
- Status: In force
- Question: How does a shared tablet pair without using a player's account?
- Options: Share the host session or approve a limited grant for one named station.
- Decision: A single code issuer serves both screen roles. The role binds the pending code and
  approved key. A tournament can reserve two numbered stations. The organiser can revoke either
  station independently. A tablet may release only its own grant.
- Reason: Parallel approval must never allocate the same station twice. Exiting without release
  stranded the slot in the first browser trial. TV viewers must never acquire a playing seat.
- Code and tests: `apps/rallar-table/server/screen-pairing.ts` (supersedes the file name in RT39),
  `apps/rallar-table/tests/tournament/station-pairing.test.ts`, `apps/rallar-table/browser/tournament/station.spec.ts`
- Source: [Tournament Night](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md)

### RT42

- Date: 2026-12-26
- Status: In force
- Question: Who may advance a mixed-device knockout and how does it survive referee restart?
- Options: Accept browser winners, checkpoint casual standings, or commit the referee's accepted
  tournament state through AppInbox.
- Decision: Table assigns a pair to phones or one approved station. Both seats confirm readiness.
  The referee validates the attempt, actor, turn and match revision with the existing game rules.
  A terminal move records one winner or starts a new attempt with swapped seats after a draw.
  A private file-backed PGlite database stores the roster and cup through Rallar AppInbox and
  conditional runtime-state writes. One referee owns each directory under the server user's home.
  The lobby and its closing time identify a competition. Screen keys remain in memory.
  Revocation removes a key immediately and serializes the recall with accepted turns. A new
  tablet at the same station has no binding to the old attempt. If opening storage or saving
  a recall fails, the next operation reloads the last commit and recalls unbound attempts.
- Reason: Independent tables can finish concurrently. One guarded update preserves both the
  accepted match and its effect on the draw. Reopening the referee recovers phone games and
  recalls unfinished shared games for replay after pairing again. Rallar event access must
  still be valid. Restarting the in-memory guest API ends those sessions.
- Code and tests: `apps/rallar-table/server/tournament/`, `apps/rallar-table/server/persistence/`,
  `apps/rallar-table/tests/persistence/`, `apps/rallar-table/browser/tournament/eight.spec.ts`
- Source: [Tournament Night](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md)

### RT43

- Date: 2026-12-26
- Status: In force
- Question: What determines a winner outside knockout play?
- Options: Reuse casual scores or score the locked schedule from accepted results.
- Decision: Round robin awards three points for a win, one for a draw and zero for a loss.
  Equal points share rank. An alternating league starts with the selected game, changes games
  each round and keeps separate per-game results. It needs at least three players. Winner stays
  offers each challenger one place in order and replays ties with starting seats swapped.
- Reason: Casual games and varying board scores must have no effect on a championship. League
  matches can finish out of order, so the TV uses the last two accepted results in finish order.
- Code and tests: `apps/rallar-table/server/tournament/draw.ts`, `apps/rallar-table/src/tournament/draw.ts`,
  `apps/rallar-table/browser/tournament/formats.spec.ts`
- Source: [Tournament Night](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md)

### RT44

- Date: 2026-12-26
- Status: In force
- Question: When can a result from a physical board advance a draw?
- Options: Accept a single report or wait for two matching reports with a witness for manual seats.
- Decision: A phone owner reports only for their seat. The organiser records each device-free
  player's answer separately and witnesses their agreement. Any mismatch keeps the pairing
  pending. A repeated identical report leaves the revision unchanged. Accepted results retain
  their physical or digital origin through referee restart.
- Reason: The referee cannot observe moves on a physical board. A witness is a trust decision
  within the group. Concurrent edits must never approve a different pair of answers.
- Code and tests: `apps/rallar-table/server/tournament/physical.ts`,
  `apps/rallar-table/tests/tournament/reports.test.ts`, `apps/rallar-table/browser/tournament/physical.spec.ts`
- Source: [Tournament Night](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md)

### RT45

- Date: 2026-12-26
- Status: In force
- Question: What should follow a player across a device or event handoff?
- Options: Store notification subscriptions and a roster across events, or let the host
  review manual names and each player enable calls in the current screen.
- Decision: Match calls use an opt-in browser notification while Tournament Night is open.
  A worker click addresses the originating tab. A fresh call is tied to the entrant, match
  and attempt. A tap can focus the board but cannot confirm readiness. After completing
  a tournament the host may retain manual names in tab memory, close the old event and
  add attendees individually in a fresh event with public names disabled.
- Reason: Passing a phone must not pass on consent. A missed poll must not cause repeated
  calls. Closing a Game Night can revoke access before the host receives the closed view.
  In that case the host checks that the invitation has ended before offering a new event.
- Code and tests: `apps/rallar-table/src/tournament/match-calls.tsx`,
  `apps/rallar-table/src/tournament/reuse-roster.tsx`, `apps/rallar-table/browser/tournament/calls.spec.ts`,
  `apps/rallar-table/browser/tournament/reuse.spec.ts`
- Source: [Tournament Night](https://github.com/intact-software-systems/ar-eye-hunter/blob/26dde145327bab49275339064d32c34cb5da7346/plans/active/rallar-table-tournament-night.md)

### RT46

- Date: 2026-12-26
- Status: In force
- Question: Which choices belong to Table when two gatherings meet through matchmaking?
- Options: Customize team selection locally or offer a fixed activity through the platform.
- Decision: Offer Checkers on two human tables in a six-person Game Night. Reuse the
  matchmaking panel, event creation, acceptance and voluntary entry. Keep the original
  proposal with the pending request. A transfer link supplies only the lobby locator.
  The existing transfer code moves a place. Retain the private path for custom layouts.
- Reason: Unrelated hosts need to agree on the activity before creation. A matched lobby
  cannot issue a general invitation. Players must still be able to change devices.
- Code and tests: `apps/rallar-table/src/game-night/gathering/party-invitation.tsx`,
  `apps/rallar-table/src/game-night/table-layout.ts`,
  `apps/rallar-table/browser/game-night/evening.spec.ts`
- Source: [PR #1443](https://github.com/intact-software-systems/ar-eye-hunter/pull/1443).
