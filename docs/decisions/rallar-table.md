# Rallar Table decisions

| Id          | Decision                                                | Status   |
| ----------- | ------------------------------------------------------- | -------- |
| [RT1](#rt1) | Accept a complete turn in one operation                 | In force |
| [RT2](#rt2) | Keep the game independent of its opponent and renderer  | In force |
| [RT3](#rt3) | Use the creator as director for casual games            | In force |
| [RT4](#rt4) | Submit a Morris mill and removal as one turn            | In force |
| [RT5](#rt5) | Check room compatibility and use the accepted next seat | In force |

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
