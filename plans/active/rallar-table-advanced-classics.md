# Rallar Table Phase 5 — Advanced classics

**Product and implementation proposal.** Start with Hex. A player who learns a game against the computer can invite a friend through Rallar and play the same rules on the same board. A game is ready only when both paths work. Keep all work on `codex/rallar-table` in the [Table PR](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238).

## The first game

Alex opens Hex on a phone, sees two pairs of marked edges and reads “Connect your two edges with a chain of stones.” Alex chooses Blue against the computer. Red opens at D6. Alex can play normally or choose **Swap opening**. A preview explains that swapping puts a blue stone at F4 and gives Red the next move. Later, a highlighted chain explains exactly why Blue won.

Alex chooses **Friend** and shares a QR invitation. Bea joins from another browser, both confirm readiness, and the opening feels familiar. Bea reconnects immediately after a swap. Both players see one blue stone, two history entries and Red to move. After the result they agree to a rematch with the starting seats reversed. Nobody has to set up a second room.

That recovery is the first release test. It exercises a turn that changes ownership on the board while the people and their Rallar permissions stay put.

## What players get

| Proposed order | Game                         | What makes the game worth adding                        | Required in Computer and Rallar Friend                                      |
| -------------- | ---------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1              | Hex, 11×11                   | Simple turns, deep connection strategy                  | Either side, opening swap, visible winning chain                            |
| 2              | Shogi, 9×9                   | Captured pieces can return to play                      | Clear pieces in hand, legal drops, promotion choices, check and mate        |
| 3              | Go, 13×13                    | A step up from the existing 9×9 board                   | Accurate touch selection, captures, scoring agreement and dispute recovery  |
| 4              | Xiangqi, 9 files by 10 ranks | Different movement and threats on an intersection board | River, palace, cannon screens, blocked moves, facing generals and stalemate |
| 5              | Go, 19×19                    | Full-board strategy on a phone or desktop               | Zoom and precise play, responsive searches, long-match recovery and scoring |

This adds three games and two board sizes. Keep 9×9 Go available. Show each size explicitly in setup, invitations, history and rematches. Preserve all 13 existing games, their computer levels and their friend flows. Keep the library familiar with original artwork, an objective, **How to play**, favorites and recent games. Measure duration before promising a play time.

**Friend** means real players in the existing Rallar room flow. Support QR, copied link and the existing manual entry path. The [Game Night pilot](rallar-table-game-night.md) has separate guest admission, spectator and rotation requirements. Keep its existing games working. Mixed tables and wider Game Night enrollment belong to Phase 6. Phase 4 physical acceptance remains a separate release requirement.

## Hex rules and interaction

Use the [Hex rules and pie rule](https://www.hexwiki.net/index.php/Rules) with this proposed fixed-seat presentation.

- Red connects top to bottom and moves first. Blue connects left to right. Label columns A–K and rows 1–11 from the top. Keep that orientation for both players. Mark edges with text and distinct patterns as well as color.
- A turn places one stone on an empty cell. In zero-based column and row coordinates the six neighbor offsets are (±1, 0), (0, ±1), (1, −1) and (−1, 1). Never wrap a row. A continuous chain touching both target edges wins immediately. No pass, capture or draw.
- Blue may instead swap only as the second action. Remove the first stone, transpose its coordinates, place Blue there and return play to Red. A diagonal opening changes color in place. Record one swap action and one revision. A normal reply closes the option. Neither action changes seat assignments. On rematch clear every stone and reopen the option only after the next first move.
- Let one traversal supply both the outcome and the winning path. Highlight a deterministic valid chain, freeze play and announce the result. Keep the last move and goal visible. Resignation uses the shared result flow without inventing a winning chain.
- Use the Table visual style, a shallow Three.js rhombus and raised stones. Keep an aligned, keyboard-operable HTML board with named cells and a usable flat fallback. On a narrow screen allow inspection and zoom without sending a turn during a pan. A player must be able to select a corner, edge and center reliably. Announce turn, pending action, swap and result. Respect reduced motion.

## Implementation boundaries

Paths below are relative to [apps/rallar-table](../../apps/rallar-table). Proposed new paths are named explicitly. Follow the existing [Table decisions](../../docs/decisions/rallar-table.md), particularly RT1–3, RT5, RT8, RT15–16 and RT18. Record new rulings there when implementation evidence settles them.

| Responsibility          | Existing owner and proposed fit                                                                                                                                                                                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Library and identity    | Register `hex` version 1 in `src/games.ts`. Follow `src/catalogue.ts` for lazy setup, help and friend loading. Keep rules and rendering out of initial admission. Check `src/library/library-preferences.ts` for valid saved options.                                                                 |
| Legal turns             | Use `TableRules` and `playTurn` in `src/table-match.ts`. The rules own actions, position transitions and outcomes. The match owns revision, history, resignation and stale-turn rejection. The renderer and computer propose actions.                                                                 |
| Computer                | Reuse `src/game-setup.tsx`, `src/computer-match.tsx` and `src/run-computer.ts`. Compare `src/search-turn.ts` against the Hex workload before extending it. Keep CPU work off the UI thread and solo play independent of Rallar availability.                                                          |
| Public two-player games | Follow `src/reversi/friend-match.tsx` into `src/online/online-match.tsx`. Use `src/table-room.ts` for room identity and `src/online/online-table.ts` for the existing Rallar game match, director, commands and snapshots. The director accepts turns. A transport receipt alone never advances play. |
| Go                      | Keep the existing `PartyGame` and `server/create-referee.ts` path. Today `src/go/stones.ts` fixes size at nine and `public-description.ts` declares one Go identity. Prove size agreement before introducing another board.                                                                              |
| Platform boundary       | Keep rules and presentation in Table. No new Rallar API, database, account system or second transport is proposed. A suspected platform defect needs a minimal reproduction on a supported surface and a failing shared regression before a platform change.                                          |

## Next two implementation slices

### 1. Finish a game of Hex against the computer

**Outcome.** A player can learn, finish and replay Hex offline from either seat. Keep the entry private to development until the friend slice passes. A production card must never offer a dead Friend button.

1. Run the existing Reversi and computer journeys as a baseline. Inspect `src/reversi/`, `tests/reversi/` and `browser/players.ts`. Start a new `browser/hex.spec.ts` at the missing Hex selection. Prove the missing behavior before wiring it.
2. Add focused tests under `tests/hex/` and implement the pure rules under `src/hex/`. Cover both axes, bent paths, disconnected near misses, false row joins, occupied and out-of-range cells, diagonal and off-diagonal swaps, a declined or repeated swap, and play after a win. Use hand-authored expected boards independent of the implementation. Check that a full legal board cannot remain undecided.
3. Build the board, setup, help and worker around one position and one action vocabulary. Use one coordinate mapping for drawing and hit targets. Exercise keyboard, touch, portrait and WebGL-unavailable play. Hide the development entry with the existing build tooling until both modes are available.
4. Require a legal reply for either seat at each supported level, including when swap is available. Start with immediate wins and forced blocks, then compare connection costs through friendly, empty and blocked cells. Keep a legal candidate while searching. Test a fixed tactical set with deterministic inputs and record elapsed time on representative opening, middle and late positions.
5. Play to a connection and separately exercise resignation, rematch, leaving during search and a delayed old worker reply. Verify the new match cannot inherit a move. With API requests blocked, a loaded app must still start and finish computer play.

**Exit evidence.** Show the winning chain, history and clean rematch in a browser. Report search timing, worker recovery, non-WebGL behavior and the isolated rules results. Reassess board precision and search cost before adding networking.

### 2. Finish the same game with a Rallar friend

**Outcome.** Two independent browser profiles can join, swap, recover, win and rematch under one verified room identity. Publish the library entry only after this journey and the solo journey pass together.

1. Extend `browser/hex.spec.ts` with `startTable`, `play` and `reconnect` from `browser/players.ts`. First reproduce the missing friend flow. Include an invitation opened on a phone-sized guest and a separate copied-link or manual join. Keep the join code separate from the QR. Check game, version, count and seat assignment before play. The shared `readBoard` currently expects 64 buttons. Let the caller specify the expected count and verify all 121 Hex cells without weakening existing board checks.
2. Add the Hex friend adapter and decoders beside its rules. Reuse the existing board. Validate cell values, dimensions, turn and swap eligibility, and recompute outcome consistency using the rules. Prove the one-stone position after a swap survives decoding. Reuse match-level guards instead of copying them into React.
3. Exercise the D6 → F4 example with the response interrupted after acceptance. Resynchronize from the accepted snapshot. Assert both views converge on board, next turn, history and revision. Cover a declined swap, duplicate delivery, forged seat, stale revision, incompatible room, malformed snapshot and a late command after rematch. No rejection may mutate the match.
4. Play a legal connection with both profiles observing the same path. Cover resignation and mutual rematch, a disconnect during a pending move and director loss under the current Table policy. Check that the lobby, remembered opponent and recent setup select the correct game. Keep secrets and raw invitation URLs out of artifacts.
5. Enable Hex for both modes together, update the catalogue description and Table README, and exercise the existing library, invitations and Game Night journeys. Verify that unrelated game engines still load lazily.

**Exit evidence.** Provide two-profile browser results and actual reconnect observations. Record any device-only gaps separately. Confirm one accepted action produces exactly one revision and neither browser can play out of turn.

## Later outcomes and decisions to earn

**Stronger opponents across the collection.** Keep the existing Easy, Medium and Hard choices working while qualifying a proposed five-level range from Beginner to Expert. The current controller already has a ten-second watchdog, one replacement after silence and a visible recovery path. Treat the watchdog as a failure limit. Set smaller search budgets from measured device results. Bound work per turn, return the best completed legal choice and cancel obsolete searches. Use shared search where it fits and evaluate specialist libraries for correctness, worker compatibility, license and bundle cost before adoption. Qualify extra levels against fixed puzzles and paired games with colors reversed. Record results and latency by level. Do not expose indistinguishable levels or silently reinterpret stored choices.

**Shogi and Xiangqi.** Choose and cite a published ruleset for each before coding. Resolve Shogi repetition, perpetual check, impasse, compulsory promotion, duplicate pawns on a file, illegal drops and pawn-drop mate. Resolve Xiangqi repetition, perpetual check and chase under a named ruleset. Prove these outcomes using independent fixtures. Preview a promotion or drop locally and commit one complete action. Offer readable piece labels and movement help. Both games need a bounded computer and an authenticated Rallar friend before release.

**Larger Go.** Qualify 13×13 before 19×19. Preserve the existing 9×9 identity and scoring behavior. Compare explicit size-specific rules identities with a versioned setup contract. Choose the smallest option that makes board size unambiguous at admission, on the referee, during reconnect and on rematch. A mismatched size must be rejected before play. Require size-aware coordinates, liberties, capture, suicide, repetition, passes, dead-group agreement and dispute resumption. Measure board selection accuracy, search time and long-history snapshot size on mobile. Share one rules implementation across sizes.

## Proof and delivery

Run from the repository root. These are future implementation checks. Introduce the Hex tests before running their filters.

| Check                               | Command                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| Existing baseline                   | `npm --workspace rallar-table run test:browser -- reversi.spec.ts computer.spec.ts`                |
| Hex rules and existing match guards | `npm exec --workspace rallar-table -- vitest run tests/hex tests/table-match.test.ts tests/online` |
| Real browser journeys               | `npm --workspace rallar-table run test:browser -- hex.spec.ts`                                     |
| Full Table regression               | `npm --workspace rallar-table test` and `npm --workspace rallar-table run test:browser`            |
| Types and production bundles        | `npm --workspace rallar-table run typecheck` and `npm --workspace rallar-table run build`          |

For each game and size, show a computer game from each side and a two-profile Rallar game. Include legal completion, a refused action, reconnect, resignation and clean rematch. Test normal and degraded rendering. Check a narrow phone and a desktop, record actual hardware separately from emulation, and compare both views after an interrupted turn. A stuck search, silent divergence, unauthorized move or unusable phone board blocks that release.

For Hex, run at least 30 fixed positions per level on a reference phone and desktop. Report median, 95th percentile, maximum and automatic retry count. Proposed targets are a 95th percentile under two seconds, zero illegal replies and zero watchdog retries in normal play. Verify fault recovery separately by suppressing worker replies and delivering a stale result. If a target fails, profile the position and adjust the search budget before increasing difficulty.

Keep one draft PR. For each slice use a separate implementer and tester, then independent product and PR reviews. Revisit the original player journey before expanding scope. Have a separate fixer reproduce findings with failing tests, fix the responsible layer and repeat review until clean. Publish decisions, evidence, risks and the next outcome regularly in the PR. Make only the next two slices concrete after reviewing the preceding evidence.

If a game fails qualification, withhold its new entry from setup and invitations together. Keep already active compatible tables able to finish. Preserve existing identities and user choices. Do not roll back unrelated games or drop active sessions to disable a new option.
