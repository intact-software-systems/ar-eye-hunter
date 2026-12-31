# Rallar Cards

Hearts and Crazy Eights use temporary accounts for private tables. No registration is required. Reopen the game in the same browser to recover an active seat. Arena publication requires separate consent.

## Play with four people

From the repository root, run these commands in separate terminals with the
workspace dependencies, Node and Bun installed.

```sh
npm --workspace rallar-cards run dev:api
npm --workspace rallar-cards run dev
```

Open `http://127.0.0.1:5381` and choose **Host Hearts**. Share the private
player link with three guests in separate browser profiles. The separate
watch link admits one spectator. Anyone with the corresponding link can use
an available place during the 15-minute invitation window. Keep both links
private. Opening the landing page alone never joins a table.

Choose **Deal cards** when all four players are present. Review your three
cards and confirm the pass. Choose a card and confirm each play. Open
**Last trick** to review the previous plays. Scores show the current hand
and match total. At the end, all four players must agree to a rematch.

Reload in the same browser profile to reconnect while your seat is valid.
Play pauses for absent players. The saved deal records a no-winner deadline
at the earliest required guest or room expiry. Completing a match cancels
that deadline in the same write as the result.

The local API uses in-memory storage and fresh credentials on each start.
For a standalone persistent API, run `bun apps/rallar-cards/server/api.ts` with the
standard API configuration, a persistent database and stable credential
secrets. Configure a temporary room policy for `rallar-cards` with four
players and `spectatorCapacity` set to 1. Register its room-owned app data
binding with workspace `default`, namespace `rallar-cards` and store `hearts`.
For Crazy Eights, add the same room policy for `rallar-cards-eights` and
a binding in the same workspace and namespace with store `crazy-eights`.
Set `RALLAR_CARDS_EIGHTS=true` on that server and `VITE_CARDS_EIGHTS=true`
when building its web app. Leave both unset for a Hearts-only deployment.
The local dev pair enables both games. Set `VITE_CARDS_EIGHTS=false` when
using the dev web app with a Hearts-only server.
Serve the SPA at both paths with a same-origin proxy for `/api` and WebSocket upgrades.

## Crazy Eights

Choose **Crazy Eights** or open `/eights` directly. Choose **Host Crazy Eights**,
share the same kinds of private links and deal when all four players arrive.
After scoring, **Exit game** returns to the title screen. Start a new room for
another game. Game Night, public listings and solo practice remain Hearts-only.

[The rules](src/eights/eights-rules.ts) deal five cards each. South opens.
Play a matching rank or suit, or choose a new suit with an eight. An opening
eight keeps its suit. When blocked, draw once and end your turn, or pass if
the stock is empty. An empty hand or four consecutive passes ends the game.
Lowest penalty wins, with shared first place on ties. Eights cost 50, face
cards 10, aces 1 and other cards their number.

[The server](server/eights-game.ts) replays only accepted moves on the
private deal. The [shared table](server/card-table.ts) owns secure shuffling,
seat continuity, expiry and server-validated standings for both titles.
[Entry](src/main.tsx) loads just the selected title.

## Game Night

The local Cards API on port 18381 also serves Table's guest events for the
cross-origin exercise. Run Table at `http://127.0.0.1:5281` and point its
API proxy at that server. Keep Cards at `http://127.0.0.1:5381`.

Accept an assigned Hearts offer in Table. Cards exchanges the handoff for
one destination guest seat. Reloading Cards recovers that seat. Once four
players are connected, any assigned player can deal. Use **Return to Game
Night** to go back to the registered host. The host reads the committed
native result from the assigned room. Another match requires a new offer.

## Solo practice

Open **Solo practice** to practise an opening lead or review a three-card
pass with a fixed example hand. Select cards by touch, mouse or keyboard.
Open **How to play** for the pilot rules.

Practice uses one synthetic hand and three scripted replies. It never creates
a room, submits a pass, contacts an opponent or stores a hand. Refreshing
starts the exercise again.

## Rules

[Hearts hand](src/hearts/hearts-hand.ts) takes a complete deck order and a
one-based hand number. Seats run clockwise from 0 to 3. Keep this state
private. Only the table is common. A seat's cards and confirmed pass are in
its private view. [Hearts game](server/hearts-game.ts) validates the seat,
uses the server random source and saves the deal and moves through AppInbox.
The client reads its view over authenticated HTTP with caching disabled.

[Hearts rules](src/hearts/hearts-rules.ts) owns legal plays, trick winners
and penalties. [Scoring](src/hearts/hearts-scores.ts) takes the penalties
after thirteen tricks and the previous totals in seat order.

## Verification

- `npm --workspace rallar-cards test` exercises the rules and privacy boundaries.
- `npm --workspace rallar-cards run build` type-checks and builds the app.
- `npm --workspace rallar-cards run test:browser` exercises desktop keyboard
  and phone touch controls and a four-player table with a spectator in Chromium. Set `CHROMIUM_PATH` to use a local
  executable. Stop the Cards dev server first so the suite can use its port.
- `CARDS_RECOVERY=1 npm --workspace rallar-cards run test:browser -- match.spec.ts landing.spec.ts`
  runs the longer recovery exercise. It launches its own file-backed PGlite
  API with a fixed first deal and preloaded scores near 100. It restarts
  after the host passes, plays all 13 tricks, drops the final acknowledgement,
  restarts again and retries the same request before agreeing to a rematch.
  This test fixture is separate from both playable API entry points.
- With the Game Night version of Table running on port 5281 and
  `TABLE_API_TARGET=http://127.0.0.1:18381`, use
  `CARDS_NIGHT=1 npm --workspace rallar-cards run test:browser`.
  Leave ports 18381 and 5381 free. This exercise runs two Checkers players
  alongside four Hearts players, drops Table's confirmation after collection
  and retries after a restart. It checks that release closes access.

## Local public Hearts pilot

Set `RALLAR_GAME_PUBLICATION=true` for the standalone API and
`VITE_GAME_PUBLICATION=true` for the web app. Leave both unset for
anonymous private play. Game Night courts remain private.

After dealing, all four players must separately sign in under
**Arena audience** with distinct accounts registered on this server
and agree to publish this match. Each can opt into alias search.
The host can then publish and choose Watch and Arena TV independently.
Neither broadcast uses the private spectator seat. Viewers receive only
the public trick and hand and match scores. Hands, passes and seat
identities stay private. Withdraw consent to end publication while play
continues. Signing out leaves consent unchanged. A rematch starts private.

## Production Worker

Follow the [game deployment runbook](../../docs/production-deployment.md#game-workers).
Allow `https://rallar-cards.intact-software-systems.workers.dev` on the game API.
Use `CARDS_API_TARGET` for an alternate HTTPS API origin and
`RALLAR_CARDS_DEPLOY=true` to publish this Worker after validation.

Hetzner runs `hearts` on the shared API-v1 replicas. The controller selects
installed games by default. Include `hearts` if pinning `RALLAR_HOSTED_GAMES`.
