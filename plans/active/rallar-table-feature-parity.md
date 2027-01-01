# Rallar Table feature parity

All 31 games have local and Friend play. Only **six** have all five Table event options and a tournament final-board display. **Thirteen** cannot yet host a Table Game Night. Start with the seven games whose only missing Table event option is mixed tables. Then finish the two oldest tournament integrations.

## What players can do today

This is a source and test review of the [Table catalogue](../../apps/rallar-table/src/catalogue.ts). Each invitation identity gets a row, including both Stigespill variants and each Go size. Hearts runs in Cards. The columns describe implemented choices with the relevant services and switches enabled. They do not establish which switches are live on a particular deployment.

**Every row** has a library entry, instructions, favorites, recent setup, Computer, offline local play after installation, Same Screen (Tabletop, Couch and Pass and play) and Friend. Friend includes temporary link/QR and account play with a code, readiness, reconnect, resign, rematch and a vote to change to another game supporting the group size. Six people can only rematch Chinese Checkers or leave. Remembering an eligible opponent is device-local and a direct invitation is for two. Diagnostics are a field-build option. See [setup](../../apps/rallar-table/src/game-setup.tsx), [local cases](../../apps/rallar-table/browser/local/catalogue.spec.ts), [offline cases](../../apps/rallar-table/browser/install/offline.spec.ts), [game changes](../../apps/rallar-table/src/party/game-choice.tsx) and [direct invitations](../../apps/rallar-table/src/opponents/direct-invitation.ts).

**Yes** means supported and **—** means unavailable. Games without Night need that integration first. A missing Cup also precludes a Finish.

- **Seats** are the legal group sizes outside events. **View** describes local handoff. Covered requires Ready to reveal private information. Open games have no private hand to cover. **Rotate** is the optional two-seat Face the active player control.
- **AI** counts selectable Computer levels. Three means Easy through Hard. Five adds Beginner and Expert. Stigespill Classic has five choices but identical odds because every move is forced ([RT48](../../docs/decisions/rallar-table/rt48.md)).
- **Friend** names the referee. Host uses the creator's browser and Server uses Table's in-memory referee. Both offer Friend. A Host game depends on the original director and its reload checkpoint ([RT47](../../docs/decisions/rallar-table/rt47.md)).
- **Night** means a Table-hosted Game Night with two seats per game, one or two boards, optional Easy computer at Table 2, invitations, queue, seat recovery, watching, standings and TV. Party invitations, nearby discovery, alerts, transfer and hosting handover are shared lobby features where enabled.
- **Clock** is an optional 30-second turn in a single-title night. **Match** is Find an opponent for two parties, with two untimed human tables. **Mix** lets the host pick two different Table games for untimed human tables and change between that pair on release.
- **Cup** is Tournament Night (knockout, winner stays and round robin, including alternating games, phones, paired stations and physical reports). **Finish** means spectators can see the completed digital board after release. Scores and brackets still work without it.
- **External** covers two separate integrations. Both means Table can host the game alongside Hearts and the standalone Rallar Game Night app can launch it as a destination.

| Game                | Seats   | View    | Rotate | AI | Friend | Night | Clock | Match | Mix | Cup | Finish | External |
| ------------------- | ------- | ------- | ------ | -- | ------ | ----- | ----- | ----- | --- | --- | ------ | -------- |
| Checkers            | 2       | Open    | Yes    | 5  | Host   | Yes   | —     | Yes   | Yes | Yes | —      | Both     |
| Nine Men’s Morris   | 2       | Open    | —      | 3  | Host   | —     | —     | —     | —   | —   | —      | —        |
| Reversi             | 2       | Open    | —      | 5  | Host   | Yes   | —     | —     | —   | —   | —      | —        |
| Four in a Row       | 2       | Open    | —      | 5  | Host   | Yes   | Yes   | —     | —   | Yes | —      | —        |
| Chess               | 2       | Open    | Yes    | 3  | Host   | —     | —     | —     | —   | —   | —      | —        |
| Hnefatafl           | 2       | Open    | —      | 3  | Host   | —     | —     | —     | —   | —   | —      | —        |
| Backgammon          | 2       | Open    | Yes    | 3  | Host   | —     | —     | —     | —   | —   | —      | —        |
| Mancala             | 2       | Open    | Yes    | 3  | Host   | —     | —     | —     | —   | —   | —      | —        |
| Ludo                | 2,3,4   | Open    | —      | 3  | Server | —     | —     | —     | —   | —   | —      | —        |
| Chinese Checkers    | 2,3,4,6 | Open    | —      | 3  | Server | —     | —     | —     | —   | —   | —      | —        |
| Battleship          | 2       | Covered | —      | 3  | Server | Yes   | —     | —     | —   | —   | —      | —        |
| Dominoes            | 2       | Covered | —      | 3  | Server | —     | —     | —     | —   | —   | —      | —        |
| 9×9 Go              | 2       | Open    | —      | 3  | Server | —     | —     | —     | —   | —   | —      | —        |
| Hex                 | 2       | Open    | —      | 5  | Host   | Yes   | —     | —     | Yes | —   | —      | —        |
| Shogi               | 2       | Open    | Yes    | 3  | Host   | —     | —     | —     | —   | —   | —      | —        |
| 13×13 Go            | 2       | Open    | —      | 3  | Server | —     | —     | —     | —   | —   | —      | —        |
| Xiangqi             | 2       | Open    | Yes    | 3  | Host   | —     | —     | —     | —   | —   | —      | —        |
| 19×19 Go            | 2       | Open    | —      | 3  | Server | —     | —     | —     | —   | —   | —      | —        |
| Mist Patrol         | 2       | Covered | —      | 5  | Server | Yes   | Yes   | Yes   | —   | Yes | Yes    | —        |
| Festival Faces      | 2,3,4   | Covered | —      | 5  | Server | Yes   | Yes   | Yes   | Yes | Yes | Yes    | —        |
| Ridge Lines         | 2,3,4   | Open    | Yes    | 5  | Server | Yes   | Yes   | Yes   | Yes | Yes | Yes    | —        |
| Night Market        | 2,3,4   | Open    | —      | 5  | Server | Yes   | Yes   | Yes   | Yes | Yes | Yes    | —        |
| Waypoints           | 2,3,4   | Covered | —      | 5  | Server | Yes   | Yes   | Yes   | Yes | Yes | Yes    | —        |
| Lantern Case        | 2,3,4   | Covered | —      | 5  | Server | Yes   | Yes   | Yes   | Yes | Yes | Yes    | —        |
| Word Ferries        | 2,3,4   | Covered | —      | 5  | Server | Yes   | Yes   | Yes   | Yes | Yes | Yes    | —        |
| Signal Runs         | 2,3,4   | Covered | —      | 5  | Server | Yes   | Yes   | Yes   | —   | Yes | Yes    | —        |
| Harbor Tiles        | 2,3,4   | Open    | —      | 5  | Server | Yes   | Yes   | Yes   | —   | Yes | Yes    | —        |
| Stigespill Classic  | 2,3,4   | Open    | —      | 5  | Server | Yes   | Yes   | Yes   | —   | Yes | Yes    | —        |
| Stigespill Tactical | 2,3,4   | Open    | —      | 5  | Server | Yes   | Yes   | Yes   | —   | Yes | Yes    | —        |
| Sugoroku            | 2,3,4   | Open    | —      | 5  | Server | Yes   | Yes   | Yes   | —   | Yes | Yes    | —        |
| Black Hole          | 2       | Open    | —      | 5  | Server | Yes   | Yes   | Yes   | —   | Yes | Yes    | —        |

## Where the gaps are

| Capability                                | Available |  To add | Evidence                                                                                                                                                                                                      |
| ----------------------------------------- | --------: | ------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two-seat rotation                         |         7 |      24 | [Pass and play](../../apps/rallar-table/src/local/pass-and-play.tsx) and [private handoff](../../apps/rallar-table/src/local/private-turn.ts)                                                                 |
| Five AI choices                           |        17 |      14 | [Levels](../../apps/rallar-table/src/library/difficulty.ts)                                                                                                                                                   |
| Server-refereed Friend                    |        20 |      11 | [Referee registration](../../apps/rallar-table/server/create-referee.ts) and [browser match](../../apps/rallar-table/src/online/online-match.tsx)                                                             |
| Night                                     |        18 |      13 | [Round titles](../../apps/rallar-table/src/game-night/round.ts), [boards](../../apps/rallar-table/src/game-night/round-table.tsx) and [computer turns](../../apps/rallar-table/server/play-computer-turns.ts) |
| Clock                                     |        14 |      17 | [Host choices](../../apps/rallar-table/src/game-night/lobby/read-host-choices.ts) and [turn completion](../../apps/rallar-table/server/compute-round-action.ts)                                               |
| Match                                     |        14 |      17 | [Formats](../../apps/rallar-table/src/game-night/table-layout.ts) and [search](../../apps/rallar-table/src/game-night/gathering/find-opponents.tsx)                                                           |
| Mix                                       |         8 |      23 | [Court choices](../../apps/rallar-table/src/game-night/table-layout.ts) and [admission](../../apps/rallar-table/server/verify-round.ts)                                                                       |
| Cup                                       |        15 |      16 | [Eligibility and alternate](../../apps/rallar-table/src/tournament/cup.ts) and [assignment recovery](../../apps/rallar-table/server/tournament/decode-assignment.ts)                                          |
| Finish                                    |        13 |      18 | [Tournament release](../../apps/rallar-table/server/tournament/cup.ts) skips Checkers and Four in a Row                                                                                                       |
| Hearts pairing and standalone destination |    1 each | 30 each | [Host picker](../../apps/rallar-table/src/game-night/welcome.tsx) and [external event policy](../../apps/rallar-game-night/night-event-policy.ts)                                                             |

These counts overlap. For example, adding Night to Chess unlocks work on five more columns. No title has every optional feature across all apps. Private handoff applies to the eight Covered games only. Preserve each game's legal player counts, rules and information boundaries.

## First two implementation slices

### 1. Let seven more games join mixed tables

Start with Black Hole, Stigespill Classic, Stigespill Tactical, Sugoroku, Harbor Tiles, Mist Patrol and Signal Runs. All already have a referee, an Easy computer, spectators, clocks, matching and tournament recovery. This brings Mix from **8 to 15** without inventing another event format.

1. Exercise the host picker and Room Events with each game in either position. Extend `courtGames` in Table's table layout. Keep the six paired league games in `rotatingGames` unchanged. That list also controls clocks, matching and tournament partners.
2. Verify title creation and parsing, display-name limits, queue choice, offer, release, reconnect and TV through the existing court and round owners. Include the case where both boards now show the same game. Restore only the original pair under [RT60](../../docs/decisions/rallar-table/rt60.md).
3. Check [local guest policy](../../apps/rallar-cards/server/local-environment.ts) and publish matching hosted `courtActivities` instructions before enabling new choices. Keep Hearts fixed to its own layout here. Mixed human games must stay untimed and separate from Computer at Table 2.
4. Accept when all 210 ordered distinct pairs round-trip, an unrelated third choice is refused, and real browsers can queue, play, watch, release and return with a public and a private game. Verify both private projections, paused creation and continued play. Keep the previous eight working.

### 2. Complete Checkers and Four in a Row events

These games share an existing tournament pairing. Bring Clock to **15**, Match to **15**, Mix to **16** and Finish to **15**.

1. Add Checkers to clock eligibility. Exercise a complete capture chain, a rejected move, a retry, an absent opponent and expiry at the deadline. Only a committed whole turn renews the clock under [RT51](../../docs/decisions/rallar-table/rt51.md).
2. Add Four in a Row to mixed courts and matched formats. Check [local API](../../apps/rallar-table/local-api.ts) and deployed policy together. Exercise search, reload, confirmation, invitation and admission for the same activity. Preserve the Checkers default and the unsupported-activity decline path ([RT53](../../docs/decisions/rallar-table/rt53.md)).
3. Remove the special early release for both titles after proving the final position is public. Use the existing spectator finish path. Exercise win, draw, replay, Auto TV's twelve-second display, table reuse and restart. Confirm no second score, stale board or playable control appears ([RT52](../../docs/decisions/rallar-table/rt52.md)).
4. Verify the existing Checkers and Hearts evening, standalone Checkers launch and alternating league still work. All 15 current tournament games should now support every Table event column.

## Remaining outcomes in recommended order

Reassess after the first two slices. Each group below needs every missing event column, including Finish. Use the existing rules for each two-seat event. Keep larger games available in their existing modes.

| Group           | Games                                 | Evidence needed before opening the format                                                                                                                                                                          |
| --------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Existing nights | Hex, Reversi, Battleship              | Replay Hex's opening swap and Reversi's forced passes. Cover fleet setup on shared stations, time only agreed phases and expose only public waters to viewers. Preserve Hex mixed play.                            |
| Public boards   | Nine Men’s Morris, Mancala, Hnefatafl | Commit mill and removal together, handle bonus sowing turns, and reproduce asymmetric escape and capture results.                                                                                                  |
| Races           | Ludo, Chinese Checkers, Backgammon    | Reproduce accepted dice, pending choices, extra turns, complete jump paths and legal dice usage. Keep six-seat Chinese Checkers working outside events.                                                            |
| Private tiles   | Dominoes                              | Rebuild the deal, draws, passes and blocked result from trusted facts. Keep hands and remaining stock out of public views.                                                                                         |
| Chess family    | Chess, Shogi, Xiangqi                 | Preserve promotion, drops, declarations, repetition and each game's draw or loss rules. Confirm estimates on real games and legal play within the computer budget.                                                 |
| Go              | 9×9, 13×13 and 19×19 Go               | Keep size-specific identity and history through pass, dead-group marking, agreement and resumption. Define who owes the next decision before timing review. Verify pan, zoom and station use on the largest board. |

### Other differences to close across all groups

- **Friend reliability.** Give the 11 Host rows the same server-refereed option as the other 20. Prove both seats can recover independently of the creator's page. Preserve existing room ownership, pending votes, invitations and game switches across both paths. Never change referee mid-match. Treat retirement of the original path separately under the compatibility rules.
- **Computer.** Qualify the 14 three-level rows with legal, distinguishable Beginner and Expert play from both sides, seeded comparisons against adjacent levels, worker limits, private-information checks and saved setup. Revisit the inconclusive Mancala result in [RT28](../../docs/decisions/rallar-table.md#rt28). Show forced-play limitations honestly. Keep event computers on Easy.
- **Local.** Offer active-player orientation to the remaining 24 two-seat boards. Verify readable labels, correct touch and keyboard coordinates, gravity direction, private covers and stable notation after turning the device. Keep the fixed layout available. Where rotation would misrepresent a rule, demonstrate the problem and agree on an equivalent view before claiming parity.
- **Cross-app.** Extend both Hearts pairing and standalone launch to the other 30 identities once their two-seat referee and public views are proven. Keep Table plus Hearts at two and four seats, with separate results. For standalone launch, preserve [Checkers' destination contract](../../apps/rallar-table/server/checkers-court.ts), verify each game's registered binding in [hosted games](../../apps/api-v1/src/game/hosted-games.ts), and test authorized launch, return, rejoin, completed result collection exactly once and abandonment. These integrations need coordinated releases across apps.

## Release and acceptance

1. **Prove each game.** From visible controls, start, make a legal move, reject an invalid or stale turn, reconnect, finish and return. Run local cases at every supported seat count, installed offline Computer, both Friend entry routes and rematch. Check library state, private cover after page hiding and field diagnostics. For each Night, verify a human and computer round, guest and party admission, queue, seat transfer, alerts, host handover, TV and separate standings. Include failure and cancellation paths.
2. **Prove results.** Reuse [round rules](../../apps/rallar-table/server/round-match.ts) and [recorded actions](../../apps/rallar-table/server/tournament/to-recorded-action.ts). Test phones, stations, physical disputes, estimate and alternate partner, draws and swapped replays. Recover phone assignments from the committed journal, recall unbound stations and retain scores through restart. Failed saves must leave the last committed display intact. Public finishes expire on reuse or restart. Keep tournament writes through AppInbox ([RT42](../../docs/decisions/rallar-table.md#rt42)).
3. **Release compatible choices.** Keep lazy game loading and measure initial transfer and installed cache separately. Validate configured activity IDs, longest paired titles and guest policies before exposing choices. One matched format per game uses 31 of the [32 permitted formats](../../packages/shared/api/matchmaking/matchmaking-policy.ts). Test all 930 ordered distinct Table pairs at the target. Preserve invitations, existing searches and rounds under [paused settings](../../apps/rallar-table/README.md#roll-out-or-pause-game-night-features). Withdraw new choices first if rollback is needed.
4. **Verify independently.** Start with affected Table rule, Game Night, tournament and persistence tests. Run `npm --workspace rallar-table test`, `npm --workspace rallar-table run build` and the relevant `npm --workspace rallar-table run test:browser` scenarios with enabled and paused settings. Include Cards, standalone Game Night and API tests for their changed boundaries. Compare visible choices with successful admission and a finished game for each identity. A registration alone cannot establish parity.
5. **Finish at 31.** Require all 31 rows to pass each applicable feature above. Resolve any exceptions explicitly. Before each implementation change, identify affected legacy branches such as title exclusions and duplicate lists. Remove obsolete branches once consumers are covered. Require maintainer approval and a registry entry for retained compatibility boundaries. Review changed files in full and recheck the complete matrix before retiring this plan.
