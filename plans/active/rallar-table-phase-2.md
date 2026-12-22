# Rallar Table Phase 2

**Goal** — Let friends join a game from a phone without copying a long link. Then add
Backgammon, Mancala, Ludo, Chinese Checkers, Battleship and Dominoes. Every title must
work offline against the computer and online against real players through Rallar before
it appears in the library. Keep all work on `codex/rallar-table`.

**First playable milestone** — A host opens Friend in any current game and shows a QR
code. A second player scans with their phone’s camera, signs in if necessary, enters the
separate code and confirms Ready. Both players see the same first move. Neither needs
an installed app. Existing link sharing and manual entry continue to work.

The next two slices are concrete. After both, review the evidence and expand only the
next two outcomes. These are proposed implementation choices pending verification.

## 1. Display a scannable invitation

**Why first** — [createTable](../../apps/rallar-table/src/table-room.ts) already makes a
scoped room link with the game ID in the query, the Rallar destination in the fragment
and no join code. [The app entry](../../apps/rallar-table/src/main.tsx) captures the
whole URL before removing it from the address bar. A phone can use this path today.

1. In [browser tests](../../apps/rallar-table/browser/), use the existing
   [player helpers](../../apps/rallar-table/browser/players.ts) to create a real table.
   Start with a failing test that reads the rendered QR pixels using an independent
   decoder and compares the decoded string with the host’s exact Table link. Check
   the parsed invitation has no code. Avoid logging links, codes or account data.
2. Add a host-only QR to the Waiting view in
   [friend-lobby.tsx](../../apps/rallar-table/src/friend-lobby.tsx). Pass only
   `invitation.link` to the renderer. Keep the join code outside the QR and let the
   host reveal it separately so a screenshot need not share both. Preserve copyable
   link and code controls and Ready. Update `createInvitation` in `browser/players.ts`
   to verify the code is hidden before selecting **Reveal code**, then read it.
   Never call an external QR service.
3. Evaluate the existing `uqr` encoder used by
   [Dropworks](../../apps/dropworks/src/multiplayer/open-workshop.ts) and
   [Grumpy Town](../../apps/grumpy-town/src/online/render-guest-sharing.ts).
   Declare a direct Table dependency if selected. Keep generation in the lazy friend
   view. Render dark modules, an uninterrupted white margin and an enlarge control.
   Provide instructions in text. On failure keep manual sharing usable.
4. On loopback URLs explain how to open the host on a phone-reachable HTTPS origin.
   Do not guess a LAN address or rewrite a signed-in user’s origin. Test with both
   devices on the same reachable origin and a trusted certificate.

**Exit test** — Decode a live invitation for Checkers, Nine Men’s Morris, Reversi,
Four in a Row, Chess and Hnefatafl. Open each decoded link in a second browser context.
Check sign-in preserves the destination, the code is still required, a wrong code can
be retried, both seats must confirm and one move reaches both screens. Reuse the
existing two-player journeys for full matches, reconnect and rematch. Verify a fresh
table replaces the old QR. Scan a desktop and phone display with physical iOS and
Android cameras where available. Report actual devices separately from simulation.

## 2. Scan from inside Rallar Table

**Player flow** — Add **Scan QR code** beside **Join with code** in the library.
Open a camera panel on explicit request. Provide Cancel and Paste link. After a valid
scan show the intended game and prefill the existing friend form. Ask for the code
and wait for Join. Scanning alone must never navigate to arbitrary sites, start a
session in a room or mark a player ready.

1. Write table-driven tests for raw pasted and decoded values. Extract one pure
   invitation reader from `joinTable` for native camera links, pasted links and
   in-app scans. Capture the complete direct link in `main.tsx` before clearing the
   address bar, even for rejected invitations. Keep a validated link through sign-in
   without loading the online SDK on ordinary library visits. Reuse Rallar’s
   [room entry parser](../../packages/shared-web/browser/rooms/entry/rallar-room-entry.ts)
   and the game catalogue. Require the configured origin and app path, a known
   unambiguous game, correct application and workspace, player join intent and no
   embedded code. Reject malformed, unrelated, spectator and cross-origin inputs
   before any room call. Keep existing room metadata checks after joining. A wrong
   game or rules version must release the seat and allow a corrected invitation.
2. Evaluate camera support and QR decoding on the target phones. Use native decoding
   when supported and a lazy local decoder where needed. Reuse that decoder in the
   pixel tests if independent of the encoder. Keep camera frames on device. On
   denial, missing camera, unavailable decoder or insecure origin, offer manual
   entry and the phone camera option. Computer play must never request permission.
3. Own the stream and decode loop in the scanner view. Handle the first valid result
   once. Stop tracks and cancel pending work on success, cancellation, navigation,
   backgrounding or error. Ignore late callbacks and stop any stream arriving after
   dismissal. Recover from an unrelated QR without leaving the panel.
4. Test with generated camera frames in Playwright, including repeated frames,
   cancellation during permission prompts, denial, retry, stale or full tables,
   duplicate tabs and switching to local play. Verify the active camera indicator
   disappears on exit. Test native-camera and in-app joining over Wi-Fi, portrait
   and landscape, with keyboard navigation and accessible status messages.

**Exit test** — Both camera paths and manual entry reach the same authenticated
lobby. No second invitation format, room authority or per-game QR integration exists.
Confirm the initial library and a computer match load no scanner or camera code.

## Game rollout after QR

The first two games stay within two seats. Each subsequent shared capability earns
its place through a playable title. All variants below are proposed defaults. Publish
the chosen rules in setup and record material rulings before exposing a title.

| Order | Outcome                                                          | Evidence required against computer and real opponents                                                                                                                                                                                            |
| ----- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | **Backgammon**, standard single games without a doubling cube    | A single authoritative roll survives retries and reconnects. Prove opening ties, doubles, bar entry, forced dice use, higher-die priority, hits, bearing off and scoring. Bots evaluate legal sequences without seeing future rolls.             |
| 2     | **Mancala**, Kalah with six pits per side and four seeds per pit | Verify sowing past the opponent’s store, captures, extra turns, end sweep and ties. Preserve seed totals and schedule the same seat again when earned.                                                                                           |
| 3     | **Ludo**, two to four seats                                      | Prove a four-person Rallar table and a solo game with computer seats. Specify entry, safe squares, captures, bonus rolls and exact finish. Reuse dice ownership. Verify QR joins up to capacity, reconnect to the same seat and rematch consent. |
| 4     | **Chinese Checkers**, two, three, four or six seats              | Reuse the multi-seat flow. Prove starting camps, step versus multi-hop, no captures, goal occupancy, blocking rules and victory. Verify six distinct seats and playable phone targets.                                                           |
| 5     | **Battleship**, two players                                      | Prove private placement, legal fleet, alternating shots, hit, sink and victory. Test that opponent placement never reaches the other player’s DOM, worker, messages, snapshots or reconnect data.                                                |
| 6     | **Dominoes**, two-player double-six draw game                    | Reuse private views. Preserve tile conservation, a private ordered stock, draws, passes, legal ends, blocked rounds and scoring across reconnect. Bots receive only information a human in that seat can see.                                    |

Go, Fox and Geese, Halma and the Royal Game of Ur remain candidates after this phase.

## Boundaries for extending the collection

- Start from the [app guide](../../apps/rallar-table/README.md) and
  [existing decisions](../../docs/decisions/rallar-table.md). A game supplies its stable
  ID and rules version, lazy catalogue views, rules, notation, decoder, worker strategy,
  board, help, cover and tests. Shared code owns setup, worker cancellation, navigation,
  game status, invitations, seat authorization, recovery and rematches. Keep the
  placement fixture as evidence that the table does not depend on board geometry.
- **Dice** — The current [rules](../../apps/rallar-table/src/table-match.ts) apply
  deterministic actions. Model rolls as accepted facts, generated once by the local
  controller or online authority. Replaying history, retrying an intent or reconnecting
  must never sample again. Test with a deterministic source. Document casual host trust.
- **More seats** — Today `Seat` is 0 or 1, rooms cap membership at two, the
  [authority](../../apps/rallar-table/src/online/table-authority.ts) assigns two seats
  and resignation assumes one opponent. Before Ludo, prove configurable capacity,
  roster, turn order, departure policy, result and rematch behavior with the smallest
  multiplayer fixture. Keep the original two-player journeys green. Mixed human and
  bot rooms are optional beyond the two required modes.
- **Hidden information** — Full board snapshots and a player-hosted director expose
  secrets to the host. Before Battleship, prove an authority outside either player’s
  browser can deliver separate seat views, including recovery, without leaking private
  state. Inspect existing Rallar capabilities first. If that boundary is unavailable,
  keep private games out of the catalogue until resolved. Never rely on hiding UI.
- Avoid a common board geometry or a transport per title. Extract common behavior
  when multiple games actually share it. Require a reproducible failure before a
  platform bug fix. No platform changes are assumed for QR support.

## Verification and delivery

For every slice, have an implementation agent establish the baseline and exercise
the new behavior. Have one independent reviewer check the player experience against
the original goal and another review the PR. A separate agent reproduces findings
with failing tests before fixing them. Repeat until clear. Review each changed file
in full, including support files brought into scope. Leave unrelated code untouched.

Run focused tests, then `npm --workspace rallar-table test`,
`npm --workspace rallar-table run build` and
`npm --workspace rallar-table run test:browser`. For room changes also run
`node_modules/.bin/vitest run packages/tests/shared-web/rooms/ packages/tests/shared-web/rallar-game-match.test.ts`.
Add selected service tests when authority changes. Check desktop and phone layouts,
touch, keyboard, reduced motion, visible HTML fallback and lazy bundles. Exercise
all three difficulty levels, both sides or roles, a complete local and online game,
resignation, duplicate and stale commands, reconnect, host loss and rematch.
For every future title, extend the shared QR journey to prove a guest can join,
see the first accepted move and recover that same position after reconnecting.

Use one branch and one active PR for implementation. Respect the paused Phase 1
handoff. Record decisions, observed results, outstanding risks and changes of
direction in the PR at each milestone. Recheck delivery status before broad validation.
Run structure, style and test selection checks, then monitor the release gate for the
ready candidate. Keep the plan until the outcomes ship and retire it in that PR.
