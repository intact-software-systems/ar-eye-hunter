# Rallar Table · Second batch of six games

Bring six original, turn-based games to the [Table library](../../apps/rallar-table/README.md#add-a-game).
Start with **Festival Faces** to prove that a private visual puzzle works on a shared
tablet and a public TV. Follow with **Ridge Lines** to prove that a multiplayer
strategy game can finish within an evening. Each must work through tournament
recovery before it counts as complete. All six have the same release criteria below.

## Proposal review

The original 16 entries contain Stratego twice. Of 15 distinct ideas, Backgammon
and Mancala (Kalah) already have library entries. Batch one covers Black Hole,
Stigespill (Classic and Tactical count once) and Sugoroku. I count Harbor Tiles
toward Blokus, Signal Runs toward Rummikub and Mist Patrol toward Stratego by
mechanic. These are distinct games, not editions of those titles. See
[RT48](../../docs/decisions/rallar-table/rt48.md),
[RT49](../../docs/decisions/rallar-table/rt49.md) and
[RT50](../../docs/decisions/rallar-table/rt50.md).

Of the seven remaining proposals, defer **Sushida** assuming this means the sushi
typing game. Hardware keyboards, phone input methods and shared stations give
different speed advantages. Revisit for a typing mode if comparable input and
accessible scoring can be demonstrated. If a tabletop title was intended, revisit
this ranking with its rules.

The names and rules below are proposals. Use original boards, text, art and
scoring. Each supports 2–4 seats in Computer, Same Screen and Friend, with
two-seat event matches. Duration estimates are targets for a two-seat match.
Measure them before using them in tournament scheduling.

| Order | Working title  | Proposal         | Target    | Why include it                                                                          |
| ----- | -------------- | ---------------- | --------- | --------------------------------------------------------------------------------------- |
| 1     | Festival Faces | Fukuwarai        | 5–10 min  | A visual memory game for a short first round, with a checkable score                    |
| 2     | Ridge Lines    | Risk             | 10–15 min | Territory competition with no early elimination or long attack chains                   |
| 3     | Night Market   | Monopoly         | 10–15 min | Economic decisions with a fixed end and no bankrupt spectators                          |
| 4     | Waypoints      | The Game of Life | 10–15 min | A branching journey driven by personal goals, distinct from Sugoroku's race             |
| 5     | Lantern Case   | Clue             | 10–15 min | Deduction for two players without a third person to answer questions                    |
| 6     | Word Ferries   | Scrabble         | 10–15 min | Word construction adds a new audience, with the largest language and offline dependency |

## The next two implementation slices

### 1. Festival Faces from private preview to public result

- Start with fixtures for the same target and submissions from two seats. On a
  5×5 grid, show an original mask with five labelled features. Each player sees
  the target once per round, chooses Hide and places the features from memory,
  one per square. Allow corrections before committing. No blindfold, camera,
  freehand precision or speed bonus. Offer equivalent labelled coordinates and
  keyboard controls. Use a fresh mask for each of three rounds.
- Award two points per exact feature, one for an orthogonal neighbour and zero
  otherwise. Two exact and three adjacent score seven. Reject overlapping or
  incomplete submissions. Highest total wins, equal leaders draw. Give every
  seat the same target and reveal comparisons only after all have committed.
- Use the existing private-turn handover before preview. Persist the hide action
  in authoritative round state. Rejoin after Hide must restore placement without
  showing the target again. Send the computer a preview once, retain only a
  difficulty-limited recollection for its choice and keep other submissions out
  of its view. This is casual memory play. A player can photograph the preview.
- Follow the integration path below. Interrupt between Hide and submission,
  retry an accepted submission and recover a tournament from its journal.
  Verify one score, unchanged deadline and no early target or answer in any
  spectator payload. Run a four-seat handover and a two-phone match with TV.
  If recovery or accessible preview fails, fix it before adding another title.

### 2. Ridge Lines from a public map to a mixed tournament

- Use a small original network with protected home camps and three marked
  ridges. Each player starts at a camp and gets two supply per turn. Commit
  one order to reinforce a connected position or contest a neutral
  or rival site adjacent to a connected position with one or two supply. Unspent supply expires. Add committed supply to friendly
  strength. Against a rival subtract the weaker strength from the stronger,
  leaving a tie neutral. Camps cannot be attacked. Always allow a camp reinforcement.
- After all seats act, award one point per ridge connected to that player's
  camp through friendly sites. Rotate the opening seat each round. End after
  eight rounds, highest cumulative score wins and tied leaders draw. Preview
  connectivity and the projected score before confirmation. Provide a labelled
  site list for players who cannot use the map.
- Start with independent examples for cutting a supply line, equal forces,
  illegal camp attacks and a final move that changes two scores. Check that
  replaying the last order cannot score twice. Compare both starting seats
  and all four camp positions. Adjust the map if an opener dominates.
- Complete the same integration and release checks as Festival Faces. Alternate
  the games in a round robin and verify that changing from a private puzzle to
  a public map clears the previous view, clock and controls. Use measured play
  time, fairness and shared-screen results to choose the next two slices.

## Remaining outcomes

- **Night Market** should let players invest in stalls and satisfy public demand
  over six market days. A shared price forecast rewards timing. Everyone stays
  solvent through a free restock option. Highest earned income wins. A contested
  last sale must consume stock and pay once even after reconnect.
- **Waypoints** should give each player eight travel decisions balancing time,
  skills and community projects. Score completed personal goals and public
  contributions. The highest total wins. Two players reaching the same destination
  by different routes should be able to explain their different scores. Keep
  goals private until settlement and guarantee a legal choice at every fork.
- **Lantern Case** should generate a uniquely solvable incident from original
  locations, objects and witnesses. Players spend turns examining private evidence
  or sealing a conclusion. Compare correct conclusions by fewest investigations
  after equal opportunities, with a shared draw if nobody solves the case by the
  round limit. Prove unique solvability and prevent answers leaking through hints,
  retries or worker inputs. Provide a fresh case for replays.
- **Word Ferries** should let players build words from private letter cargo to
  connect ports with changing length and letter requirements. Score completed
  deliveries over six crossings. Highest total wins. Choose a redistributable
  offline lexicon, document its licence, language and normalization, and pin
  its version in the rules. Require identical phone, worker and referee verdicts.
  Hold release if rights, cache size or lookup latency remain unresolved.

For all four, tied best results draw. Confirm these outcomes through playable
examples before fixing detailed rules or identifiers.

## Integration and acceptance for every game

Paths below are relative to [apps/rallar-table](../../apps/rallar-table/).
Use the server-refereed games in batch one as the baseline. Reuse the existing
Table flows. A library tile alone cannot establish support for any mode.

| Surface and owner                                            | Evidence required for each title                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Library · src/catalogue.ts and src/library/                  | Stable versioned identity, lazy launch, category, duration, player range, illustrated How to play with scoring example, artwork, favorites, recent setup, seat and difficulty restored after reload. Old preferences and invitations still open the intended game.                                                                                                                                                       |
| Rules · src/party/party-game.ts and server/create-referee.ts | One deterministic rules implementation for local and refereed play. Decode complete actions, validate seat, revision and legality, record random inputs and produce public move descriptions, seat views and terminal scores. Reject stale, malformed and out-of-turn actions without advancing.                                                                                                                         |
| Computer · src/library/difficulty.ts and src/run-computer.ts | Account-free play from each seat against module workers. Qualify Beginner, Easy, Medium, Hard and Expert with tactical examples, paired trials, latency and watchdog recovery per RT28. Keep chance fair and use only information available to the acting seat. Resolve weak differentiation before release.                                                                                                             |
| Same Screen · src/local/                                     | Named seats, Tabletop, Couch, Pass and play, appropriate rotation, Ready privacy in every layout, cancel exit, rematch with rotated seats. Verify two, three and four people on one device.                                                                                                                                                                                                                              |
| Friend · src/party/ and server/room.ts                       | Guest QR, camera scan, paste and private link, signed-in link plus code, remembered opponents, offer decline and expiry, Ready, automatic return within the reconnect window, pending move retry, unanimous rotation and compatible game-change voting. Test departure and expired rooms.                                                                                                                                |
| Game Night · src/game-night/ and server/table-round.ts       | One or two tables, Easy computer at Table 2, participant codes, QR, queue, seat offers, opt-in alerts, guest transfer, resume, watch, host handover and recovery, release and rotation. Verify separate human and computer standings, public TV and independent boards.                                                                                                                                                  |
| Clocks · server/table-round.ts                               | Default untimed and optional 30-second turns. Preview, private phase changes, retries and disconnects never extend a turn. At the deadline the referee settles once. An interrupted release earns no points.                                                                                                                                                                                                             |
| Parties · src/game-night/table-layout.ts and local-api.ts    | Private and nearby gathering, invitations between parties and Find another party. Register each activity in deployment formats for six guests and two two-seat courts. Both hosts must choose the same game. Check cancellation, retry, transfer and opt-in. For mixed nights offer each new game alongside Checkers, route queues by chosen game and test Next game on release. Preserve existing Hex and Hearts flows. |
| Tournament · src/tournament/ and server/tournament/          | Registration, consent, phone claims, station pairing, physical results, estimates, draw locking, scheduling, score confirmation and disputes, knockout, winner stays, round robin and alternating games. Verify swapped-seat replays, league ties, final public board, Auto TV, journal restart and station recall.                                                                                                      |
| Installed app · src/install/ and src/board/                  | Launch offline after installation, including a first computer move, help, assets and lexicon. Recover an incomplete cache. Test touch at 320 px, tablet, keyboard, visible focus, non-colour cues, readable TV, zoom where needed and board cleanup.                                                                                                                                                                     |
| Privacy and support · src/diagnostics/                       | Inspect actual player, worker, watcher and TV messages, move history, errors and copied diagnostics before and after reconnect and finish. No other seat's secrets. Clear private UI on handover. A trusted shared station receives only the acting view after confirmation.                                                                                                                                             |

Use [RT28](../../docs/decisions/rallar-table.md#rt28) for difficulty,
[RT51](../../docs/decisions/rallar-table/rt51.md) for clocks,
[RT52](../../docs/decisions/rallar-table/rt52.md) for recovery and
[RT53](../../docs/decisions/rallar-table/rt53.md) for matching. Keep ordinary
Friend and Game Night lifetimes distinct from journal-backed tournament recovery.
No new database write path, ranked play or cross-app launch is proposed.

## Verification and rollout

For each game, start with hand-calculated examples in tests/ and replay them
through the referee. Run focused tests before the full Table suite. Use visible
controls in browser/ to finish a local game, recover an interrupted Friend turn,
play a timed evening and finish a tournament. Check all supported counts, all five
levels and every event format across the suite. Repeat the privacy checks with
diagnostics enabled. Keep a batch-one game as a regression control in each mode.

From the repository root, run these checks during implementation.

```sh
npm --workspace rallar-table test
npm --workspace rallar-table run build
npm --workspace rallar-table run test:browser
npm run typecheck:tests
```

Use the [field checklist](../../apps/rallar-table/field-test.md) on real phones,
a shared tablet and TV, including actual alert delivery. Record simulated checks
separately. Require a passing Branch Release Gate on the release revision.

Deploy referee readers and tournament recovery support before offering starts.
Register event formats before enabling discovery. Test enabled and paused builds
against the same existing invitation and pending turn. On rollback pause new
starts and searches while keeping readers, older assets, existing rooms, seat
claims and journal replay available. Verify the scope of shared switches before
using them since they can pause earlier titles too. Update the Table guide and
record accepted rule or contract decisions when each design is settled.
