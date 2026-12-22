# Rallar Table — playable Checkers first

Ship one TypeScript SPA where a player can finish a game of Checkers against the computer
without signing in, or invite another person to a live Rallar table. Both modes must agree on
every legal move and result. A second game should reuse the library, table controls and room
lifecycle without changing Checkers.

## What the player sees

Carry forward the ivory library, forest-green felt, maple board, grooved red and ivory pieces
and orange turn indicator from the mockups. Use the mockups for appearance only. Derive the
position, highlights and history from the rules.

- **Library** shows one playable Checkers card with a large board close-up. Add **Join with
  code** when rooms work. Only display games and actions that are available.
- **Setup** offers Computer with difficulty and colour, or Friend with create and join.
  Show the rules before starting. Keep a failed sign-in or join from blocking Computer.
- **Table** keeps the player's pieces nearest them. Show opponent, turn, last move, history,
  connection or thinking state and resign beside the board. On phones put status above it
  and actions below. Support tap, mouse and keyboard through the same named squares, announce
  changes in text and respect reduced motion. Keep camera rotation independent of move coordinates.
- **Result** gives the reason, a rematch and a route back to the library. A rematch creates a
  fresh match ID and swaps colours after both people agree.

## Task 1: finish a computer game

1. Start with position examples in Vitest. Proposed house rules use 8×8 English-style Checkers,
   12 pieces per side, red first. Men move and jump forward, kings one diagonal step or jump
   in either direction. A capture anywhere makes quiet moves illegal. Allow any complete capture
   path, require the same piece to continue and end the turn on crowning. No legal move loses.
   Declare a draw on the third occurrence of a position with the same side to move, or after
   80 consecutive turns without a capture or a man moving. Explain these choices in **How to play**.
2. Put pure TypeScript rules in the app's Checkers feature. Enumerate complete legal paths,
   accept a chosen path or return a reason, and produce the next position and result. During
   a multi-jump, filter paths by the chosen prefix for previews. Commit once at the end.
   For example, with red moving toward rank 8, a red man on c3 and ivory men on d4 and f6,
   c3 → e5 must continue to g7. Both removals produce one history entry and one revision.
3. Create the Vite/React workspace at `apps/rallar-table` with app-local Three.js, strict
   TypeScript, matching Vite and TypeScript aliases, an unused port and HTTP/WebSocket API proxy.
   Wire library → setup → match → result. Build the board from simple meshes, share geometry
   and materials, and render on changes and during animations. Lazy-load the scene. Provide a
   labelled HTML board for keyboard access and WebGL failure. Restore the scene from the
   current position after context loss.
4. Have a browser worker propose one complete legal turn. Start Easy with seeded legal choice
   in tests, then use bounded minimax with alpha-beta pruning for Medium and Hard. Give Hard a
   larger node budget. Keep the last completed depth and a legal fallback. Validate the reply
   against the current match ID, revision and side before applying it through the human move
   path. Cancel stale searches on restart or exit. Offer retry on worker failure.

**Exit test.** Cover forced captures, branching jumps, promotion, kings, blocked positions,
draw counters, replay, illegal moves and stale worker replies. Test each difficulty against
fixed tactical positions. In Playwright, start from the library without a session, play both
colours, observe a legal reply, complete a game, rematch and leave while the worker is busy.
Verify no stale move, duplicate canvas or blocked input after returning. Test desktop and touch
sizes, keyboard play and context recovery. Run the app tests, typecheck and production build.
No existing game needs to change.

## Task 2: finish a game with a friend

Use **casual, room-trusted play**. The host browser runs the rules as Rallar Game director.
This avoids a new game server and database, but a modified host can cheat and losing the
host's in-memory state ends the game. Communicate this before joining. Keep rated play out of
this trust model.

1. On first online use, call `rallar.setup(...)` once with application and workspace scope,
   session restoration and required lane configuration. After login call `rallar.start(...)`
   with the same start options. Use `rooms.createAndSwitch(...)` with two members and code
   admission, then `rooms.session(created.group)` and `rooms.rotateJoinCode(roomRef)`.
   Give the guest a room reference link and
   a separately entered join code. Use `rooms.enter(...)` with the scoped reference and
   credential. Never assume a code alone locates a room. Keep credentials out of links,
   logs and saved history. Explain invalid, expired and full rooms and allow retry.
2. Bind one `createRallarGameMatch` to the full `roomRef`. Use owner/admin appointment policy,
   with only the creator eligible to host. Bind colours to two distinct authenticated principals
   and one current session each. Start when both have confirmed readiness and the director
   is current. Presence alone grants no seat. Keep the same seats across reconnects and
   reject a second active tab claiming the same seat.
3. Submit a complete turn through `sendIntent` with game and rules version, match ID, command
   ID and expected revision. Route host input through the same decision locally. Check scope,
   current director generation, membership, sender identity, seat, phase, revision and legality.
   Derive identity from authenticated delivery. Refuse malformed, wrong-turn and stale commands
   without mutation. A duplicate returns the previous decision without advancing the game.
   Use the same checks for resignation and rematch, with their own phase and seat rules.
4. Publish a reliable full snapshot after each accepted action. Include game and rules version,
   match ID, director generation, revision, seats, phase, board, side to move, draw state,
   history, result and command acknowledgement. Use explicit alternatives for active and
   finished states. Validate the sender and scope before applying newer state. Keep the board
   pending until the director confirms or rejects the command. Transport admission alone
   cannot confirm a move. For extra room messages use typed commands or notifications and
   validate raw targets with `isSameGroupRef`. Never conflate turns as live values.
5. On timeout, revision gap or reconnect, pause input and use `requestSync`. Reconcile with
   the current director's snapshot before retrying an unresolved command with its original ID.
   Allow equal-revision confirmation to clear pending state. Ignore late packets from previous
   tables, sessions and matches. If the host cannot restore authority and state, offer a new
   game or leave without awarding a win. On exit, switch, logout or unmount, cancel pending
   work, stop the match, unsubscribe, leave the room and release rendering resources safely
   even after partial startup.

**Exit test.** Use injected runtime dependencies for duplicate delivery, failed sends, stale
directors, wrong scope, invalid moves, reconnect and teardown. Then run two independently
authenticated Playwright contexts against the real Rallar API. Create and join via visible
controls, reject a bad code and third player, complete a multi-jump, disconnect the guest
during a turn and rejoin. Compare board, turn, history and result on both screens. Rematch,
verify old commands have no effect, then exercise host loss. Run the app tests, typecheck
and build plus focused Rallar room and match suites. Keep changes app-local. If shared game
or realtime changes become necessary, reassess scope and build both existing game consumers.

## Adding a game

| Owner | Responsibilities |
| --- | --- |
| Library and table UI | Catalogue, navigation, opponent selection, seats, status, accessible announcements and result actions |
| Table runtime | Local or Rallar session, command identity, pending state, revisions, resync and cleanup |
| Game feature | Stable game ID and rules version, setup choices, rules, position and action validation, bot, notation, input and board presentation |
| Three.js renderer | Canvas, camera, picking, resources and animation of accepted positions |

Use one explicit catalogue entry to load each game. Keep its typed position, actions and
decoder together behind its entry point. Let the shell ask for a game view and display its
status and history. It must never inspect a king, a square, a jump or a search depth. Keep
per-frame state out of React and all Three.js and Rallar objects out of the rules. Share
rules between the worker and match runtime. Extract to a reusable package when another
consumer such as a server needs them.

**Extension check.** Before declaring the second game easy to add, exercise the table in tests
with a tiny placement game whose action is a single location. It should start, accept a move,
sync, finish and rematch with the same table runtime. A real second game should need one
catalogue entry and its own feature and tests. Revisit the boundary if this requires editing
Checkers or teaching room code about board geometry. Hidden hands and simultaneous turns need
a separate authority review.

## Evidence and delivery

- [Startup](../../examples/browser-startup-room/README.md), [room API](../../packages/shared-web/browser/rooms/browser-rallar-rooms.ts)
  and [room tests](../../packages/tests/shared-web/rooms/create-and-join-room.test.ts) cover room ownership.
- [Director relay](../../examples/director-relay/README.md), [match contracts](../../packages/shared-web/game/match/rallar-game-match-contracts.ts)
  and [match tests](../../packages/tests/shared-web/rallar-game-match.test.ts) cover intents, snapshots and appointment.
- [AR Eye adapter](../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts) and
  [Relic runtime](../../apps/relic-hunters-v1/src/game/relic-hunters-runtime.ts) show existing integration boundaries.

Start each slice with its behavior tests. Make app tests reachable from CI. Review each changed
file in full, including support files touched recursively, and leave independent code alone.
There is no prior Rallar Table implementation to migrate. Check each slice for duplicated rules
or transport paths and remove superseded code. Review both end-to-end paths before release.
Roll back the online entry independently if room recovery fails, preserving computer play.

After these two slices, reassess public matchmaking, timed games, chat, saved tables and a
second title against playtest evidence. The first release needs neither placeholder games
nor inactive controls.
