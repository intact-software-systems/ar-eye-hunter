# Rallar Table Phase 7 — Tournament Night

Product and implementation proposal for [PR #1238](https://github.com/intact-software-systems/ar-eye-hunter/pull/1238) on `codex/rallar-table`. The features below are proposed. Existing Computer, Rallar Friend and casual Game Night remain available independently.

## The evening we want to make possible

Eight friends finish a private tournament with three phones, one shared tablet and a TV browser or a laptop connected to the TV. Five people never need a personal device or an account. Anyone can follow the evening from the sofa. The organiser can compete without giving someone else their unlocked phone.

1. **Set up.** Alex chooses Four in a Row, knockout and two tables. The host screen previews seven matches, the available equipment and an estimated finish based on table availability. Alex pairs the TV by entering its short code on the phone. The TV shows the event title, a join QR and the roster. The organiser can hide the QR.
2. **Register.** Alex, Bea and Cam use their phones. Alex adds Dani, Eli, Fran, Gio and Hal by name. Everyone gets a distinct participant identity and short public label. Two people called Alex can tell their seats apart. A spectator can watch without registering. The host checks attendance, previews the draw and locks it before play.
3. **Play.** Bea and Cam play on phones while Dani and Eli share the tablet. Alex and Fran then use the tablet, followed by Gio and Hal. The other table can sit idle. A pair that needs the tablet never receives a deadline while it is busy. Any later pairing can use the tablet, even if both finalists have no phone.
4. **Watch.** The TV announces who goes where. Players outside a match can follow either public board on a phone. Everyone else sees both boards, the bracket and the next pairing on TV. Eliminated players stay welcome as spectators.
5. **Finish.** The final fills the screen. An accepted result advances exactly one winner. The TV shows the champion and completed bracket. The host can start a new event with a reviewed roster. Old station and display permissions end with the event.

**Release test.** Run that exact evening with real people. Finish all four quarterfinals, two semifinals and the final. Require zero account prompts for manual entrants, zero duplicate advances and no device loans involving private accounts. Record time to first move, time waiting for equipment, missed table calls and any help needed. Ask a person across the room to identify the active player, next pairing and champion without looking at a phone.

## What each screen does

| Screen          | Primary actions                                                                                                   | Boundary                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Organiser phone | Add people, pair or revoke equipment, preview pairings, call a table, resolve interruptions and hand over hosting | Playing a match gives no extra control over its score. A successor must be authorised before old controls stop working. |
| Personal phone  | Scan, choose a public label, check in, play, watch or opt into a match call                                       | An alert opens the current assignment for confirmation. It never takes a seat.                                          |
| Shared station  | Show the next pair, collect both ready confirmations, play alternating turns and return to the station lobby      | One assignment at a time. Clear names, actions and local board data at handoff. No organiser session on the station.    |
| TV              | Show public information, connection state and the next action for the room                                        | Read-only access, no player slot, queue position, private hands, host controls or access to the participant lobby.      |

### TV tournament screen

In this example Bea and Alex won their quarterfinals and can play on their phones. Dani and Hal won the other two and share the tablet. The bracket screen connects the four opening pairs to these two semifinals and the final. Mark each match as waiting, called, live, awaiting confirmation or complete. Show the assigned station and highlight the path of each confirmed winner.

Design for a 16:9 display viewed from across a room. The host picks **Auto**, **Bracket**, **Both tables** or **Feature a table** from their phone. Keep names large, identify turns with text and shapes as well as colour, and respect reduced motion. A TV without a browser can use a connected laptop displaying only the paired page.

```text
FRIDAY CUP                         Semifinals                 LIVE

TABLE 1                            TABLE 2
Bea vs Alex                        Dani vs Hal
[ public board ]                   [ public board ]
Alex to move                       Dani to move

FINAL   Winner of Table 1 vs Winner of Table 2    Shared tablet
```

Auto starts with joining and check-in, shows the draw, follows occupied boards and shows the updated bracket between rounds. With one active match, enlarge it and keep the next call visible. Never rotate away during the final. A finished table shows its confirmed result while the other continues. If disconnected, mark the picture stale and stop announcing changes until a fresh snapshot arrives. On revocation, clear the picture. Use participant codes unless a player agrees to a public name. Hide invitations after registration closes.

## Existing boundaries and the work they imply

- [Game Night](../../apps/rallar-table/src/game-night/round.ts) supports five games. [Layouts](../../apps/rallar-table/src/game-night/table-layout.ts) allow one or two tables. [TV view](../../apps/rallar-table/src/game-night/standings/scoreboard.tsx) renders public boards from a joined lobby. Its evening totals reset on referee restart. They cannot decide a tournament.
- [Round verification](../../apps/rallar-table/server/round-match.ts) binds a seat to a principal and offer revision. A [guest transfer](../../apps/rallar-table/src/game-night/transfer/) moves existing access. Passing a tablet between people needs a separate, deliberately limited grant. Never share credentials, impersonate an account or invent guest accounts for absent devices.
- [Rallar tournaments](../../docs/product.md#individual-tournaments) currently serve four registered accounts with two semifinals and a final. Inspect the [browser client](../../packages/shared-web/browser/tournaments/rallar-tournament.ts) and [server authority](../../packages/shared-server/rallar-system/tournaments/README.md) before extending them. Prove the exact gap with a failing guest, station or bracket scenario. Preserve existing games and their account checks.
- Table owns game rules, board rendering, device interaction and its referee. Prefer Rallar for reusable entrant, bracket, admission, result and recovery contracts. Keep one authoritative bracket. Route new incoming persistent mutations through AppInbox. A browser cache, a display and a local replay cannot award a win. Retain the existing Rallar setup and signed-in start lifecycle for applicable clients.

## First two implementation slices

### 1. Play a complete match on one device

Start with Four in a Row, then prove the same interaction with Checkers. Offer **Pass and play** in [game setup](../../apps/rallar-table/src/game-setup.tsx) for supported games. Choose two labels, explain who starts and offer a fixed or player-facing board where appropriate. Keep labels separate from the board orientation. Confirm resignation and leaving. Offer a rematch with starting seats swapped.

Use [TableRules, createMatch and playTurn](../../apps/rallar-table/src/table-match.ts) and existing board components. Derive the next actor from accepted state. In Checkers a forced continuation stays with the capturing player. Reject stale input after a handoff. No AI worker, login, network or tournament write is required. Explain before leaving that this first local game is disposable. Keep hidden-information games unavailable on a shared screen.

**Proof.** First reproduce the missing choice through visible controls. Test wrong-seat and repeated actions, a chained capture, a win, a draw and swapped seats. On a narrow phone and landscape tablet play through a result and rematch, then return to the library. Confirm Computer and Friend still launch. Use [match tests](../../apps/rallar-table/tests/table-match.test.ts) and [Four in a Row browser coverage](../../apps/rallar-table/browser/four-in-a-row.spec.ts) as starting points.

### 2. Pair a TV to a live evening

Deliver independent viewing against an existing Game Night before depending on a bracket. Keep the joined TV option working. A fresh browser selects **Show on TV**. It displays a short-lived, single-use code. The organiser enters it and confirms the matching display. Keep the display code separate from player invitations. Limit attempts, reject replay and expiry, and let the organiser revoke the display immediately.

Trace [lobby entry](../../apps/rallar-table/src/game-night/active-lobby.tsx), [Broadcast](../../apps/rallar-table/src/game-night/round-table.tsx) and [server round access](../../apps/rallar-table/server/verify-round.ts). Establish the smallest event-scoped read permission that can deliver a public projection without guest membership. Test the existing access boundary before proposing any Rallar extension. Reuse the board renderer and public position rules. Filter data before sending it to the TV. A hidden button is insufficient.

**Proof.** Extend [spectator journeys](../../apps/rallar-table/browser/game-night/standings.spec.ts) with a fresh TV browser, host and players. Pair at capacity, follow two boards through rotation, unplug the network and recover, then revoke. Assert unchanged roster and queue, denied move and organiser requests, no hidden Battleship fleet in responses, and rejection of expired, reused and wrong-event codes. Verify fullscreen and legibility on a physical TV. This stage can show live play and standings. Bracket pages require tournament authority.

## Outcomes after the first field trial

Choose the next two slices from observed friction. Prioritise completing the device-free path before adding formats.

| Outcome                          | Acceptance                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entrants and equipment           | A host can add, rename and withdraw a person without a device. A later phone claim needs explicit approval and preserves the same entrant. Pair a station separately from a TV. Reserve each entrant and station for at most one active match. Queue by equipment availability and show why a table is idle.                                                                                                                      |
| First complete cup               | Four people play two semifinals and a final, including a shared-device pairing. The referee checks the current assignment, attempt, side and revision on every action. Reassignment invalidates the old station. Both players confirm the pairing. Sharing assumes trust between the people at that board. It cannot prove whose finger tapped.                                                                                   |
| Live bracket and durable results | Only a confirmed result advances the bracket. Duplicate submissions and simultaneous finishes converge. A draw gets a fresh attempt with swapped starts. A disconnect pauses play without awarding a win. The host can reschedule an unresolved match. Recover the bracket after restart and explicitly replay an interrupted game if its position cannot be recovered. Exercise host handover and late TV join during the final. |
| Eight-player evening             | Finish the seven-match scenario above. Let the host choose a featured board. Show a clear next call on the TV for players who cannot receive push. Keep tournament seats separate from casual queue rotation and computer opponents.                                                                                                                                                                                              |
| More ways to play                | Offer round robin for guaranteed games, then winner stays for informal play. Preview 28 matches for eight players in a single round robin. Publish draw scoring and tie rules before registration closes. Keep multi-game championship points separate from per-game results.                                                                                                                                                     |
| Physical tables                  | Announce the pairing and show a result pending confirmation. Collect agreement from both people, witnessed by the host for device-free play. Keep disputed results pending and distinguish manually reported outcomes from digital referee evidence.                                                                                                                                                                              |

## Delivery and release

Use one branch and the current PR. For each slice capture the failing behaviour first, implement the smallest change with a separate contributor, and use independent product and PR reviews. Have a different contributor reproduce and fix each confirmed defect test-first. Recheck until clear. Document decisions, evidence, tradeoffs and the next two priorities on the PR.

Run focused tests before `npm --workspace rallar-table test`, `npm --workspace rallar-table run build` and the relevant journeys from `npm --workspace rallar-table run test:browser`. Verify the full browser suite before release. For any Rallar change include affected package tests, client compatibility and API black-box coverage. Exercise retries, simultaneous claims, stale assignments and restart against the actual storage and transport in use.

Pilot each capability privately. Disable new registrations, pairing or assignments independently if a pilot fails. Preserve access to existing matches, accepted results and revocation. On a privacy failure blank affected displays and revoke grants immediately. Keep casual play available. Defer public rankings, paid entry and hidden-hand pass-and-play until separately justified.
