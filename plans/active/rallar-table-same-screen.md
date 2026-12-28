# Rallar Table shared-screen multiplayer implementation plan

## Player experience

Open any library game, choose **Same Screen**, then **Start game**. Two local
players can start with default names. Show who starts, the seat colours and
any supported player counts. No login, second device, room, invite or server
is required. The match must work with the network disabled once the app and
game assets are available. Computer and Friend keep their existing flows.

| Layout                                 | What players see when control changes                                                                                                                                                                     |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tabletop** (default for a new group) | The board stays fixed on a flat device. Place readable seat labels facing their players around the edges. Highlight the active seat by name and symbol as well as colour. Public moves need no Ready tap. |
| Pass and play                          | Show the next name and wait for Ready. Offer player-facing rotation on boards that support it. Rotate after acknowledgement, keeping coordinates and input aligned.                                       |
| Couch                                  | Everyone faces one upright screen. Keep labels upright, enlarge the turn prompt and support shared keyboard, pointer and touch controls. Public turns flow directly.                                      |

For example, when Bea captures twice in Checkers, she keeps control through
both jumps. Only after the last jump does Ari's seat light up. In Pass and
play, Ari now gets the device and presses Ready.

Let players switch layout between moves without resetting seats, position or
dice. Defer a change during an unfinished action. Keep names in memory, allow
renaming, confirm resignation and exit, and explain that reload ends play.
Rematch keeps the layout and rotates players one seat, swapping sides for two.
Proposed first release uses human seats throughout. Mixed bots, saved matches,
clocks, rankings and tournament integration can ship independently.

## Navigation and safe exits

### What happens today

In Chromium, open a different page in the same tab first, then open the
library and choose Four in a Row. In separate runs, press browser Back at
opponent selection, player setup, after the first move and after a win.
All four returned to the preceding document. The unfinished game gave no
warning. With no preceding entry there may be nowhere for Back to go.

The library sets `current` in `src/main.tsx`. Choosing local play sets
`sharing` in `src/game-setup.tsx`. Starting a match sets `setup` in
`src/local/pass-and-play.tsx`. These React transitions create no browser
history entries. Only the local Leave handler asks before abandoning play.
The invitation hash listener and Game Night's history replacement serve
different purposes. Neither handles Back through these screens.

### Proposed destinations

Use the same destination for browser Back, a system back gesture delivered
to the browser and the visible Back control. Keep an explicit Game library
shortcut for people who want to change games.

| Current screen                             | Back destination and state                                                                                                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Library                                    | Allow native navigation to the preceding site. Never trap the user at the root.                                                                                                    |
| Choose opponent                            | Restore the library's search, filters, scroll and focus on the selected game.                                                                                                      |
| Same Screen setup                          | Return to Choose opponent for this game. Preserve draft names, layout and count in memory for re-entry.                                                                            |
| Help, settings or resignation confirmation | Close the top overlay first, restore focus to its opener and leave the underlying screen unchanged. Back never confirms resignation.                                               |
| Playing or waiting for Ready               | Ask “Leave this game? Your moves will be lost.” Default to Stay. Leave returns to Same Screen setup. An explicit Game library exit confirms the same loss and goes to the library. |
| Result                                     | Return to populated Same Screen setup without warning. Rematch starts a fresh round in place. Back never replays a result or undoes a move.                                        |

Stay must preserve the exact round, actor, revision, pending choice, dice and
view. Cover private content before prompting and require Ready again on return.
A second Back during confirmation dismisses it safely. Announce the restored
screen heading or turn and keep keyboard focus visible. Always provide an
on-screen way out for standalone installs and full-screen play.

### Implementation and proof in slice 1

- [x] Add `browser/local/navigation.spec.ts` first. Reproduce the four cases
      above with a known preceding page and Playwright's `page.goBack()`. Assert
      headings, focus, restored inputs and board state after Stay. Compare with
      visible controls. Test Forward, rapid Back twice, cancel, confirmed exit,
      overlay dismissal, rematch and a final Back out of the library.
- [x] Give `src/main.tsx` ownership of the local navigation path. Seed the
      ordinary library entry with replaceState. Push a tagged entry per screen
      and dismissible overlay. Replace the round entry for result and rematch.
      Never push for moves, Ready, layout changes or dice. Share this path across
      both setup components. Keep names, credentials, hands and board state out
      of URLs and history. Preserve unrelated history fields and invitation URLs.
- [x] Handle popstate before unmounting a live round. It fires after traversal,
      so keep the round mounted, restore its history position on Stay and consume
      that restoration event once. Serialize transitions while the prompt is open.
      On confirmed departure invalidate the round. Forward to an expired round
      must resolve to safe setup without starting play or duplicating Back stops.
      On reload use a safe screen if memory is gone. Use beforeunload only during
      unfinished play as a best-effort warning for reload or closing the tab.
      Mobile browsers can skip it. Re-cover private views on pagehide and verify
      a back-forward cache restore cannot reveal a hand.
- [ ] Repeat on a phone with a swipe or Android Back, an installed app, a
      landscape tablet and a keyboard-driven couch display. Extend the checks
      to party setup in slice 2 and private games before enabling them. Audit
      Computer, Friend, invitation, scanner, Game Night, display and station
      entry and exit separately. Verify local history handling never consumes
      their links, reopens a departed room or bypasses an existing leave guard.

## Implementation boundary

Start in [Rallar Table](../../apps/rallar-table/). Paths below are relative to
that app. Extend the local round already used by Checkers and Four in a Row.
A separate local engine would duplicate move validation. Routing through Friend
would bring room and identity dependencies into offline play.

- Keep the match in memory under `src/local/`. Use `createMatch`, `playTurn`
  and `resign` from `src/table-match.ts`. Derive the actor and result from the
  accepted match. Never advance by counting taps or alternating names.
- Keep game-specific setup and rendering with the existing boards. For
  `src/party/party-game.ts`, use the definition's counts, colours, rules and
  `view(position, seat)`. Only the local match owner needs the full position.
  No worker, credentials, socket or tournament result write belongs in this path.
- Preserve the exclusions in the initial [tournament plan](rallar-table-tournament-night.md)
  until the private handover tests below pass. Shared-device play assumes
  cooperation. It cannot authenticate the person holding the device.

## First two implementation slices

### 1. Make Tabletop the default in the two existing games

- [x] In `browser/local/pass-and-play.spec.ts`, first reproduce the absent
      Same Screen choice. Expect a second player to move immediately on a fixed
      board by default. Select Pass and play explicitly in existing Ready tests.
- [x] Update `src/game-setup.tsx` and `src/local/pass-and-play.tsx` to expose
      one local entry and the three layouts. Retain default names, duplicate-name
      checks, rematch and Checkers rotation. Style the seat labels and focus
      indicators in `src/local/pass-and-play.css`.
- [x] In `src/local/handover.ts` define a pure decision from layout, previous
      actor, next actor, privacy and result. Return play, await Ready or finished.
      Test in `tests/local/handover.test.ts` with initial turns, forced jumps,
      actor changes and a draw. Bind Ready and board callbacks to round, actor
      and revision. Reject stale events, including callbacks from a prior rematch.
- [x] Play Four in a Row to a win and draw, then rematch. Check forced
      captures and rotated input in Checkers. Switch from Tabletop to Couch and
      finish by keyboard. Verify 18-character labels at 320 px and opposing seats
      on a landscape tablet. Commit when both games pass in all layouts.

### 2. Prove both setup paths with Chess and Ludo

- [x] Add failing cases in `browser/local/same-screen.spec.ts` for Chess
      promotion and a four-player Ludo round. Block API and socket access. Confirm
      players can enter both from a fresh anonymous library.
- [x] Extend the sharing condition in `src/game-setup.tsx` to Chess. In
      `src/local/pass-and-play.tsx` replace the name pair with a roster sized from
      the selected game's colours. Keep the existing two-seat default. Validate
      supported counts before creating a match and clear obsolete seat selections.
- [x] Add the same local entry in `src/party/party-setup.tsx`. Use Ludo's
      definition to create rules for 2, 3 or 4 and render the acting seat's view.
      Keep the roll and piece choice together. A bonus turn stays with its owner.
- [x] Test promotion cancellation, stale taps after a roll, all three Ludo
      counts, rematch seat rotation and exit back to the library. Verify Computer
      and Friend can still be selected. Commit the two working paths together.

Run from the repository root for each slice. Start with the relevant failing
case, then run the complete local browser directory and app tests.

```sh
npm --workspace rallar-table run test:browser -- browser/local
npm --workspace rallar-table test
npm --workspace rallar-table run build
```

## Remaining coverage and release criteria

Expand each proven path against `src/catalogue.ts`. Keep a parameterized
browser case per catalogue entry and legal count. Fail coverage when a new
entry lacks a case. All rows must work in all three layouts before release.

| Games                                  | Observable acceptance                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Four in a Row, Checkers, Chess         | Win, draw, chained captures and promotion preserve the correct actor.                                               |
| Nine Men’s Morris, Backgammon, Mancala | Removal, dice moves and bonus turns finish before control passes.                                                   |
| Reversi, Hex, Hnefatafl                | Handle skipped turns, opening swap and asymmetric sides without changing player identity.                           |
| Shogi, Xiangqi                         | Drops, promotion and directional labels stay aligned with legal moves after rotation.                               |
| Ludo, Chinese Checkers                 | Support 2, 3 and 4 players in both, plus 6 in Chinese Checkers. Reject 5. Complete a multi-hop move before passing. |
| 9×9 Go, 13×13 Go, 19×19 Go             | Preserve zoom and coordinates. After two passes, let each player review dead groups, agree or resume play.          |
| Battleship, Dominoes                   | Both players can finish a match without exposing the other fleet or hand during play.                               |

### Private handovers in every layout

Cover the first private turn, including fleet setup. Show only a neutral prompt
such as **Pass to Bea · Ready**. Ask others to look away or let Bea take the
device. A fixed TV offers no physical secrecy. Explain that limitation before
start and offer Pass and play. Never reveal both players' secrets together.

Mount only the acting player's projected board after Ready. Remove private
content before announcing the next player, including accessible text, focus
targets and previous selections. Cover again on tab hiding or layout change.
Keep secrets out of history, logs and storage. A public result must not
accidentally remount the last hand.

Replace the existing Battleship exclusion test only when a seeded game proves
that opposing ship locations and tiles are absent from visible and accessible
content. Check setup, draw, extra action, handover, background/return, rapid
double tap, resignation and rematch. Verify a stale Ready cannot reveal a
later turn. Keep these protections mandatory even on Tabletop and Couch.

### Release check

Exercise the full matrix from a signed-out browser with services unavailable.
Verify the installed app can reopen cached games offline. Check touch from
opposite edges, keyboard focus, readable turn announcements and no clipped
controls on phone, tablet and TV-sized displays. Run the full browser suite
with services available for Computer and Friend regressions. Update the
two-game guidance in `README.md` and record physical-device checks in
`field-test.md`. If a game fails, withdraw its new entry while preserving
the two original games and hold the all-games release until coverage passes.
