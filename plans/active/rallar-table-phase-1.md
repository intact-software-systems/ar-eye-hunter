# Rallar Table Phase 1 Implementation Plan

**Goal** — From one library, finish Checkers, Reversi, Four in a Row, Nine Men's Morris,
Chess and Hnefatafl against a computer or a friend using Rallar. Build on Checkers and Nine Men’s Morris. Reversi is next.
Each title becomes visible when both modes work.

**Architecture** — Keep the [existing app](../../apps/rallar-table/README.md) and
[RT1–RT3](../../docs/decisions/rallar-table.md). A game owns the meaning and presentation
of a complete turn. The table owns who may submit it and what happens after acceptance.
Use TypeScript, React, Three.js, browser workers, Rallar rooms and Rallar Game.

**Scope** — Two players, perfect information, casual play. The creator's browser is trusted
and may cheat. Losing its state ends play without a win. Explain this before joining.
Keep local play independent of sign-in and network services. Public matchmaking, ratings,
clocks, chat, saved games, hidden hands and more seats are separate decisions.

## What a player should experience

Keep the ivory library, green felt, tactile materials and orange turn indicator. Keep
the responsive collection usable as titles are added. Each card
shows original game-specific artwork, a name and a brief objective. Keep Join with code
prominent. No placeholders. Open rules from setup and from a direct invitation before Ready.

Choose Computer, Easy / Medium / Hard and either seat, or Friend, then create or join.
Always show whose turn it is, the last accepted move, history, relevant scores or reserves,
thinking or connection state, and a clear result with a reason. Keep status above the board
and controls below on narrow screens. Support touch, mouse, keyboard, named controls,
live announcements, reduced motion and a playable HTML fallback. Rotate the view only where
useful. A rematch swaps seats and starts a fresh ID, with both players' consent online.

## Evidence and ownership

Paths below are relative to [apps/rallar-table](../../apps/rallar-table/).

| Current evidence | Implementation direction |
| --- | --- |
| `src/table-match.ts` takes `TableRules<P,A>` with id, version, initial, apply and describe. `playTurn` accepts the returned position's side. | Keep this contract. A position supplies its next side and optional result. No turn-parity assumptions. Keep history as action notation unless context is needed. |
| `src/catalogue.ts` lazy-loads setup, help and friend views. The selected entry follows room creation and the lobby checks the joined room’s game ID. | Keep stable IDs aligned between rules, invitation and topic. Check rules version compatibility before play. |
| `src/game-setup.tsx` and `src/computer-match.tsx` share setup, worker lifetime, retry, cancellation and seat selection. | Pass the board, colours, rules and worker factory. Keep move generation, evaluation and the static worker import in each feature. |
| `src/game-table.tsx` renders the player strip. The game ID scopes seat markers. | Keep geometry and materials with the feature, as in Morris. Leave piece types and point names out of shared controls. |
| `src/online/online-match.tsx` takes a board, colours, rules and decoders. `tests/placement.ts` exercises a numeric action. | Use OnlineMatch and the existing authority, acknowledgements, retries and snapshots. Extend the shared UI only where two games need the same behavior. |

## Review focus

1. After a forced pass the same seat can play again, including a worker or remote guest.
2. A stale worker reply cannot alter a new game after navigation or rematch.
3. A changed game ID or incompatible version cannot silently join the wrong match.
4. A disconnect during animation restores the accepted board exactly once.
5. A phone, rotated camera or lost WebGL context never changes which action is selected.

## Task 1 — Reversi in both modes

**Deliverable** — Three playable titles with distinct visuals. Keep Checkers and Morris playable. Proposed ID `reversi`, rules version 1.

- [ ] **Pin the rules first.** Create `tests/reversi/reversi.test.ts`. Use files a–h and
  ranks 1–8. Black starts with e4 and d5, White with d4 and e5. Assert these examples
  before implementing the rules. Run the focused test and confirm the missing behavior.

  ```ts
  expect(legalMoves(reversi.initial()).toSorted()).toEqual(['c4', 'd3', 'e6', 'f5']);
  const next = reversi.apply(reversi.initial(), 'c4').right!;
  expect(next.board.d4).toBe(0);
  expect(next.side).toBe(1);
  expect(reversi.apply(next, 'd4').left).toBeDefined();
  ```

- [ ] **Implement pure turns** in `src/reversi/reversi.ts`. Export
  `reversi: TableRules<Position, string>` and `legalMoves(position: Position): readonly string[]`.
  Use a sparse square-to-seat board, Black 0 and White 1. One directional scan collects
  contiguous opponent discs ending at an own disc in each of eight directions. Reuse it
  for legal targets, previews, search and acceptance. Reject occupied, out-of-bounds,
  empty-capture and post-result moves. Test intersecting rays, gaps and edge wrap.
  Place and flip every bracketed line in one immutable change.
- [ ] **Prove automatic passes.** If the opponent cannot play, keep the mover only if
  they have a move. Announce the pass. No synthetic network command or extra revision.
  With rank 1 `.WB.WBBB` from a1 to h1 and every other square Black, Black plays a1,
  White passes and Black plays d1 to win 64–0. Assert two history entries, two revisions
  and no further search. Also test a tied final score and a board with empties where
  neither side can play. End by disc count and display the score and reason.
- [ ] **Reuse computer play.** Extend `browser/computer.spec.ts` to switch games
  during a pending search and verify no late result. Pass Reversi's board, rules, help,
  colours and worker factory to GameSetup. Verify that ComputerMatch schedules by
  the returned side and revision, including consecutive computer moves after a pass.
  Keep game-specific evaluation and the worker entry in the feature.
- [ ] **Give Reversi a bounded opponent** in `src/reversi/choose-turn.ts` and
  `src/reversi/computer.worker.ts`. Test legal seeded Easy choices, a safe corner,
  a forced pass and a known endgame in `tests/reversi/choose-turn.test.ts`. Medium and Hard
  use increasing node budgets, completed-depth fallback and a mobility, corner and
  frontier evaluation. Score terminal states by outcome and disc differential.
  Choose maximizing or minimizing by side, including passes. Share search code only
  if Checkers and Reversi have demonstrably equivalent control flow.
- [ ] **Build the playable view** in `src/reversi/reversi-game.tsx`,
  `reversi-board.tsx` and `reversi-scene.ts` in that folder. Use a walnut frame,
  green inset grid and black/ivory discs that turn over on acceptance. Derive counts
  and legal hints from rules. Skip intermediate animation on resync or reduced motion.
  Rebuild from canonical state on context restoration. Reuse geometry and dispose
  resources on exit. Add artwork in `public/reversi.webp` and test both seats in
  `browser/reversi.spec.ts`. Keep the entry private until both modes pass.
- [ ] **Bind friend play** in `src/reversi/friend-match.tsx` using OnlineMatch.
  Add action and position decoders in `src/reversi/is-position.ts`. Validate bounds,
  seats, terminal state and score consistency. Test malformed payloads, stale IDs,
  opposite-game actions and duplicate delivery in `tests/online/online-table.test.ts`
  and `tests/online/table-authority.test.ts`. Exercise the forced-pass fixture through
  the authority and compare the guest snapshot to local play.
- [ ] **Verify invitations across games.** Add the lazy entry to `src/catalogue.ts`.
  Test a Checkers link changed to Reversi and an incompatible rules version. The URL
  alone cannot establish match identity. Verify against room or director data before
  enabling input. Show a recoverable mismatch and release the seat instead of waiting
  indefinitely. Preserve scoped room references, separate codes, authenticated sessions
  and creator authority. Keep secrets out of logs and links.
- [ ] **Prove the journey.** Reuse account and room steps from `browser/friend.spec.ts`.
  Play through a normal scoring finish against the worker and between two authenticated
  browser contexts using the real API. Use a deterministic legal transcript for the
  online game. Disconnect around a flip and compare all squares, counts, turn, history
  and result on recovery. Rematch, reject late commands, leave and start Checkers.
  Run the checks below, review, then commit the verified slice on a feature branch.

## Task 2 — Four in a Row in both modes

**Deliverable** — A vertical game with no new room, worker-lifecycle or Checkers code.
Proposed ID `four-in-a-row`, version 1. Reassess this boundary after Reversi.

- [ ] Start `tests/four-in-a-row/four-in-a-row.test.ts` with a failing test for a
  7-column, 6-row board. Actions are integer columns 0–6, displayed as 1–7.
  `[0,1,0,1,0,1,0]` wins vertically for seat 0. Six alternating drops in column 3
  fill it, the seventh must leave position, history and revision unchanged. Cover
  horizontal wins, both diagonals, a full-board draw and a final-cell win before draw.
- [ ] Implement `fourInARow: TableRules<Position, number>` and
  `legalColumns(position: Position): readonly number[]` in
  `src/four-in-a-row/four-in-a-row.ts`. Derive the lowest free row from the column.
  Validate incoming positions for dimensions, gravity, side and result. Test illegal
  actions and floating pieces via the same decoders used by OnlineMatch.
- [ ] In this feature's `choose-turn.ts` and `computer.worker.ts`, reuse the computer
  contract. Test legal Easy choices, immediate wins, mandatory blocks and a fork
  that distinguishes deeper search. Keep board evaluation local.
- [ ] Build `four-in-a-row-game.tsx`, `four-in-a-row-board.tsx`,
  `four-in-a-row-scene.ts` and `friend-match.tsx` within the feature. Show a freestanding
  timber rack, contrasting discs and a winning-line highlight. Seven named column
  controls work by keyboard and touch. Never invert gravity for the second player.
  Animate one confirmed drop, then settle. Reconnecting must never replay a drop.
- [ ] Register one lazy catalogue entry with original artwork. In
  `browser/four-in-a-row.spec.ts` prove a full computer game and online win, a full
  column refusal, rapid double tap, reconnect, rematch and HTML fallback at phone
  size. Run the same checks as Reversi. If shared code needs to know row geometry,
  revisit ownership before committing the slice.

## Remaining Phase 1 outcomes

Promote only the next one or two outcomes into concrete tasks after reviewing the
preceding games. These proposed defaults need published in-app rules before release.

| Order | Game and character | What must be proven against both opponents |
| --- | --- | --- |
| 3 | **Chess** — carved Staunton pieces and a maple board | Untimed standard chess. Evaluate a maintained legal-move library and a browser worker engine for licence, bundle cost and strength. Verify check, castling, en passant, promotion choices, mate, stalemate and draw rules. Preserve rights, counters and repetition through reconnect. Derive notation with pre-move context if needed. |
| 4 | **Hnefatafl** — carved Nordic board with distinct attackers, defenders and king | Choose and document one named variant before implementation. Prefer Copenhagen 11×11. Pin king escape and capture, restricted squares, shield walls, fort and encirclement rules, repetition and stalemate with fixtures. Prove asymmetric bots, orientation and role-swapping rematches. |

## Release checks for every game

- Run focused Vitest cases first, then `npm --workspace rallar-table test`,
  `npm --workspace rallar-table run build` and `npm --workspace rallar-table run test:browser`.
  Expect all existing and new games green. Check desktop and phone screenshots and
  confirm unused games, engines and scenes stay out of initial loads.
- For room changes run `node_modules/.bin/vitest run packages/tests/shared-web/rooms/ packages/tests/shared-web/rallar-game-match.test.ts`.
  Exercise expired/full rooms, duplicate sessions, stale snapshots, lost acknowledgements,
  host loss and consent. Do not change the Rallar platform without a reproducing case.
- Check in a fresh review that another title needs a feature folder, tests, art and one
  catalogue entry. Keep the placement fixture. Avoid a universal board model or a
  transport per game. If a shared change is needed, name the concrete consumer and
  regression test. Preserve previous games when a new entry is disabled.
- Use subagent-driven implementation and independent testing. At each slice, one agent
  checks the whole player experience against this plan and another reviews the PR.
  A separate agent reproduces findings with failing tests before fixing them. Repeat
  review until clean. Review every changed file in full, including recursively changed
  support files. Leave independent code alone. Record decisions, evidence and changes
  of direction in the draft PR. Record durable rulings in the decision record.
- Check delivery status before broad validation. Run repository style and test selection
  checks. Retire this plan only when the six playable games meet both-mode acceptance.
  Mark the completed revision ready and monitor the required Branch Release Gate.
