# Rallar Table

Play Checkers, Nine Men’s Morris, Reversi, Four in a Row, Chess or Copenhagen Hnefatafl.
All six support a computer opponent at three levels and a friend over Rallar.

From the repository root with workspace dependencies installed, run
`npm --workspace rallar-table run dev` and open http://127.0.0.1:5181.
Choose a game, a level and a side. Computer play works without
a Rallar account or server. Open **How to play** for the rules.

In Morris, select an empty point to place a stone. After placement, select your stone
and its destination. A mill prompts for a removal before the turn is sent. For example,
`d6×a7` places at d6 and removes a7. `d2–d3` slides or flies from d2 to d3.

For a local friend match, start `npm --workspace rallar-table run dev:api` in another
terminal first. This uses Bun and the real API with ephemeral in-memory accounts and rooms.
Use two browser profiles, such as a normal and a private window. Choose any game → Friend,
create an account and a table, then send the invitation link and code separately. Open the link
with the other profile, create a different account, enter the code and select Ready on both sides.
The creator must keep the page open. For a configured API, set TABLE_API_TARGET on the Vite
process instead. Serve the SPA and proxy /api including WebSockets on the same secure origin
for play across devices. Loopback links work only on the same machine.

## Add a game

Define a stable ID and rules version in `src/games.ts`. Register lazy setup, rules and friend match views in `src/catalogue.ts`. Keep the game ID
stable across the catalogue and rules. Implement TableRules in the feature with its position,
complete action, decoders, notation, computer strategy and board. GameSetup passes the
rules, board, colours and worker factory to ComputerMatch. Use runComputer in the worker and useBoardScene for WebGL lifecycle. GameTable renders the common
controls. Give OnlineMatch the board, colours, rules and decoders. It connects the controls
to OnlineTable for seat checks, retries and snapshots.
See `tests/placement.ts` and `tests/online` for a single-location game using the same lifecycle.
See the [decisions](../../docs/decisions/rallar-table.md) for the limits of casual play.

Run `npm --workspace rallar-table test`, `npm --workspace rallar-table run build` and
`npm --workspace rallar-table run test:browser`. The last command needs Playwright Chromium and
Bun and starts its own API and Vite servers on ports 18281 and 5281.
