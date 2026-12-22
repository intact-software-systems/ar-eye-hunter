# Rallar Table decisions

| Id          | Decision                                               | Status   |
| ----------- | ------------------------------------------------------ | -------- |
| [RT1](#rt1) | Accept a complete turn in one operation                | In force |
| [RT2](#rt2) | Keep the game independent of its opponent and renderer | In force |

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
