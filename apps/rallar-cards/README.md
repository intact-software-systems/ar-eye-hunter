# Rallar Cards

Hearts uses temporary accounts for private tables. No registration is required. Reopen the game in the same browser to recover an active seat.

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

The match starts when all four players are present. Any seat chooses **Deal cards**.
Review your three
cards and confirm the pass. Choose a card and confirm each play. Open
**Last trick** to review the previous plays. Scores show the current hand
and match total. After the match, or once all players of an unfinished match
have left, anyone but the spectator chooses **Play again** while four players are present.

Reload in the same browser profile to reconnect while your seat is valid.
The others play on while somebody is away, until it is that player's turn.

The local API is the one of [Game Night](../rallar-game-night/README.md). It keeps its data in memory and makes new
credentials on each start, so a restart ends every room. Cards has no server of its own: another Rallar Server needs only a
temporary room policy for `rallar-cards` with four players and `spectatorCapacity` set to 1, and strict read
authorization. Serve the SPA with a same-origin proxy for `/api` and WebSocket upgrades.

A temporary room lasts at most four hours, also while a match goes on. The page says so when it ends.

## Let people watch

**Let people watch** on the table's page shows the match to anybody with a link, without an account and without a seat. It
starts once all four players have agreed, and each match needs a new agreement. Any player can stop it at once. Viewers see
the cards on the table, the last trick, whose turn it is and the scores. They never see a hand, a card that somebody passed, or
a name. [The public view](src/hearts/public-hearts.ts) names every field that leaves the room. The viewer's page is `/watch`, a
page of its own that the same Worker serves. The watch link above is something else: it lets one invited
person into the room.

## Game Night

Accept an assigned Hearts offer in [Game Night](../rallar-game-night/README.md) or in a
[Table evening](../rallar-table/README.md#checkers-and-hearts-together). Cards exchanges the handoff for
one destination guest seat. Reloading Cards recovers that seat. Once four
players are connected, any assigned player can deal. Use **Return to Game
Night** to go back to the registered host. The host collects the result once all
four pages confirmed it. Another match requires a new offer.

## Solo practice

Open **Solo practice** to practise an opening lead or review a three-card
pass with a fixed example hand. Select cards by touch, mouse or keyboard.
Open **How to play** for the pilot rules.

Practice uses one synthetic hand and three scripted replies. It never creates
a room, submits a pass, contacts an opponent or stores a hand. Refreshing
starts the exercise again.

## Rules

Hearts plays on the room's [move list](../../docs/product.md). The server
shuffles the deck as plain texts, keeps each seat's share and tells a seat only
its own. It knows no rule of Hearts.

[The replay](src/hearts/replay-hearts-match.ts) makes the match from the public
list, so all four pages get the same one. Each card comes with a proof: the
cards that the seat holds and lacks, which the server checks against its share.
A page skips a card whose proof does not show that the rules allow it. Only the
first valid deal of a hand counts. Only its holder knows who has the 2 of clubs
until it is played. Each page reports the ranks at the end.

[Hearts rules](src/hearts/hearts-rules.ts) owns legal plays, trick winners
and penalties. [Scoring](src/hearts/hearts-scores.ts) takes the penalties
after thirteen tricks and the previous totals in seat order.

## Verification

- `npm --workspace rallar-cards test` exercises the rules and privacy boundaries.
- `npm --workspace rallar-cards run build` type-checks and builds the app.
- `npm --workspace rallar-cards run test:browser` runs desktop keyboard and phone touch controls, and four players with a
  watcher in Chromium. They play a match to its end and start another one. On the way the API restarts, an answer gets
  lost, a phone is locked for 90 seconds and every page reloads. Another four let somebody without an account watch. Set `CHROMIUM_PATH` to use a local executable. Stop the
  Cards dev server and its API first, because the suite uses their ports.
- Game Night's `test:mixed` plays Hearts as a court beside Checkers.

## Production Worker

Follow the [game deployment runbook](../../docs/production-deployment.md#game-workers).
Allow both [public addresses](../../docs/production-deployment.md#public-addresses) of the Worker on the game API.
Use `CARDS_API_TARGET` for an alternate HTTPS API origin.
