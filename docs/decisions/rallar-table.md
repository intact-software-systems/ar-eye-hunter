# Rallar Table decisions

| Id          | Decision                                                    | Status   |
| ----------- | ----------------------------------------------------------- | -------- |
| [RT1](#rt1) | Accept a complete turn in one operation                     | In force |
| [RT2](#rt2) | Keep the game independent of its opponent and renderer      | In force |
| [RT3](#rt3) | Use the creator as director for casual games                | In force |
| [RT4](#rt4) | Submit a Morris mill and removal as one turn                | In force |
| [RT5](#rt5) | Check room compatibility and use the accepted next seat     | In force |
| [RT6](#rt6) | Use chess.js with the bounded worker                        | In force |
| [RT7](#rt7) | Play Copenhagen Hnefatafl with explicit end conditions      | In force |
| [RT8](#rt8) | Share a room link by QR and reveal the join code separately | In force |
| [RT9](#rt9) | Keep accepted rolls and bonus turns in the match            | In force |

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
  `apps/rallar-table/src/qr-scanner.tsx`, `apps/rallar-table/browser/scanner.spec.ts`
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
- Code and tests: `apps/rallar-table/src/dice.ts`, `apps/rallar-table/tests/backgammon.test.ts`,
  `apps/rallar-table/tests/mancala.test.ts`
- Source: [Phase 2 games](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238)
