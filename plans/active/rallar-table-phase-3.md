# Rallar Table Phase 3 — Play again with the same people

**Player outcome** — Find a favorite game quickly, play again with someone you know,
then switch games together without a second QR scan. Keep all twelve current games
available against the computer and real players through Rallar. Add 9×9 Go as the
next classic once that return journey works.

**First demonstration** — Two friends finish Checkers. The next evening one opens
**Play again**, selects the other person and offers Reversi. The other player sees
who invited them, accepts and confirms Ready. They play a complete game. Either
can decline a later offer. A fresh link and separate code still work for a third
person on another device.

This is a proposal. The existing [app guide](../../apps/rallar-table/README.md)
and [table decisions](../../docs/decisions/rallar-table.md) describe shipped behavior.
Work on the same feature branch and PR. Plan the next two slices in detail and
reassess the rest after each demonstration.

## 1. Make the library useful on the second visit

[The library](../../apps/rallar-table/src/main.tsx) currently renders the full
[catalogue](../../apps/rallar-table/src/catalogue.ts) on every visit. It has no
record of favorites or previous choices. The shared [setup](../../apps/rallar-table/src/game-setup.tsx)
and [table](../../apps/rallar-table/src/game-table.tsx) already see the selected
game and the accepted result.

1. Start with a failing phone journey. Favorite a title, finish a computer game,
   reload, and start another game from **Play again**. Record the current number
   of taps, initial network requests and keyboard focus order for comparison.
2. Keep **Scan QR code**, **Join with code** and the full library visible. Add a
   separate, keyboard-accessible favorite toggle beside each cover. Avoid nesting
   controls. Show favorites and up to three distinct recently played titles, newest
   first. Omit empty sections and avoid duplicate shortcuts. Let players unpin and
   clear recents. Opening setup or watching an invitation must not count as play.
3. Store only stable catalogue IDs and useful setup choices. Record a game once
   after its first accepted turn. A shortcut restores valid options and opens setup
   for confirmation. It never silently joins a table. Check the
   [browser data example](../../examples/browser-data-store/README.md) and
   [Dropworks store](../../apps/dropworks/src/multiplayer/workshop-draft.ts).
   Prove what works before sign-in without loading the online SDK into ordinary
   computer play. Keep anonymous preferences device-local. Isolate signed-in data
   by application, workspace and principal. Never copy between accounts implicitly.
4. Resolve IDs against today's catalogue and supported player counts. Ignore missing
   games and invalid options. If storage is denied, continue in memory. Test repeated
   renders, rematches, clearing history, a stale record, two accounts sharing one
   browser, sign-out and a direct invitation arriving during hydration.

**Exit** — At 320px, landscape and desktop, reach a previously used setup with one
selection. Start and finish without an account, camera, API or restored match state.
Capture keyboard and touch evidence. Existing QR, direct link and manual entry
journeys still work. No links, join codes, credentials, hands or fleets enter storage.

## 2. Offer a fresh game to a recent opponent

The current [room flow](../../apps/rallar-table/src/table-room.ts) creates a scoped,
code-protected table for one title. [Participants](../../apps/rallar-table/src/table-participants.ts)
distinguish active players from spectators. The [Rallar rooms facade](../../packages/shared-web/browser/rooms/browser-rallar-rooms.ts)
exposes invite and accept operations. Discoverability, expiry and interaction with
code-protected rooms need proof before promising a notification.

1. Use two authenticated contexts and the real API. Record what the recipient can
   discover while online, after a reload and after signing out. Confirm whether the
   existing room policy admits a named invitee and how revocation works. Try a third
   principal, a stale session and a duplicate acceptance. Do not weaken the QR path.
2. Offer **Remember opponent on this device** after a completed human game. Save
   only an opted-in, account-scoped reference and display label. First prove how the
   completed roster binds a seat to a verified Rallar principal after rotating seats or
   a departure. The current [referee update](../../apps/rallar-table/src/party/party-game.ts)
   has no opponent identities. Never infer them from session order, a seat number or
   a display label. Suppress the offer if identity is uncertain. Support forgetting one person
   or clearing the list. Do not imply online presence or disclose another account's
   history. Leave computer opponents, spectators and unconfirmed guests out.
3. Let the sender select a title and confirm **Invite**. Create a fresh table using
   current rules and capacity. Show the recipient the verified sender, game and seat
   count with explicit Accept or Decline. Require Ready before play. Cancel and expire
   outstanding invitations, prevent double seating and release abandoned rooms.
   If direct delivery is unavailable, offer the existing QR or link and separate
   code. State that the direct invitation remains undelivered. Never claim delivery
   from transport admission alone.
4. Prove Checkers → Reversi across separate browser sessions, including wrong account,
   decline, cancel, occupied seat, retry and reconnect. Repeat with a private game and
   verify the new player sees only their own view. Confirm the earlier game cannot be
   reentered with a stale command. Verify no automatic outgoing invitation on reload.

**Exit** — Returning opponents can accept a directed invitation and complete a new
match without copying a link when supported. A fallback alone does not satisfy that
milestone. If a platform gap is reproduced, document the failing case and alternatives
in the PR before proposing changes. Keep new database writes outside this plan.

## Next outcomes after those demonstrations

### Keep the group together between games

Let a signed-in group stay in a shared lobby for the session. After a result, offer
**Rematch**, **Choose another game** and **Leave**. Show only titles supporting the
current group size. Each participant sees the proposal and confirms a new game.
Declining returns everyone to the lobby. Never remove extra players silently.
Test six friends after Chinese Checkers. While it is their only compatible title,
hide **Choose another game** and keep **Rematch** and **Leave** available.

The current room binds game ID, rules version and capacity. The
[creator authority](../../apps/rallar-table/src/online/table-authority.ts) and
[server referee](../../apps/rallar-table/server/referee.ts) have different trust
boundaries. Prove a lobby can coordinate new match identities without reusing old
seat credentials or mutating a live game's identity. Compare fresh child rooms with
a session-level lobby using the actual admission evidence from slice 2.

Demonstrate two players switching Checkers → Battleship → Dominoes and four switching
Ludo → Chinese Checkers without scanning again. Test stale proposals, simultaneous
votes, owner departure, disconnect during a switch, capacity changes and private
data isolation. A lobby restart must have a clear recovery or closure screen.
Durable cross-device rooms and resuming an interrupted server process remain separate
product decisions.

### Add 9×9 Go

Offer a short teaching game with legal intersections, captures, liberties, ko,
passing and an understandable final score. Propose area scoring, no suicide,
positional superko for placements, 7.5 komi and two consecutive passes. Settle
dead-stone agreement, dispute resumption and scoring examples in help and the
decision record before release. Compare a maintained TypeScript library with an
app-owned rules implementation against known positions. Check licensing, deterministic
replay and worker cost on a phone.

Deliver the same lazy game entry, three computer levels, both colors, accessible
board, QR join, direct invitation, lobby switch, reconnect, resignation and rematch.
Prove captures, shared liberties, repetition, pass exceptions, disputed scoring and
complete scored games against a worker and a real opponent. Keep larger boards,
clocks, ranked matchmaking, chat and tournaments for later.

## Evidence and publication

- Before each slice record the baseline, acceptance journey and proposed ruling in
  the PR. Use a separate implementer, a player-experience reviewer and a PR reviewer.
  Reproduce each finding with a failing test in a separate fix agent. Repeat review
  until clear. Revisit the return-to-play goal and update only the next two slices.
- Run focused tests first, then the app tests, production build and browser commands
  in the app guide. For invitations and rooms run the shared room and match suites.
  Check phone layouts, keyboard, touch, account boundaries, lazy loading and actual
  network payloads. Distinguish simulated camera evidence from physical devices.
- Preserve one branch. Record accepted rulings in the decision record and evidence,
  limitations and delivery status in the PR. Retire this plan only when the outcomes
  have shipped. No Phase 3 application changes are part of this planning revision.
