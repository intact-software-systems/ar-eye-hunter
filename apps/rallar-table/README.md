# Rallar Table

Choose a game from the library. Every game offers five computer levels and Rallar friend play.

From the repository root with workspace dependencies installed, run
`npm --workspace rallar-table run dev` and open http://127.0.0.1:5181.
Choose a game, a level and a side. Computer play works without
a Rallar account or server. Open **How to play** for the rules.

Choose Beginner, Easy, Medium, Hard or Expert. The library remembers the level
you last played. Dice stay fair. When there is only one legal move, all levels
play it. In Stigespill Classic every move is forced.

## Six games for two to four players

These six games support five computer levels, Same Screen and Friend. Game Night
and Tournament Night use two seats. Each paragraph pair also gives the two
games that alternate in a mixed league, starting with the host's choice.

**Festival Faces** gives everyone the same mask for each of three rounds.
Memorize the five features and choose **Hide mask**. Place them in separate
squares by touch or keyboard. An exact match earns two points and an adjacent
square in the same row or column earns one. Everyone can compare their guesses
once the round ends. Reconnecting after Hide resumes placement with the same deadline.

**Ridge Lines** gives you two supply for one order. Use the map or **Site list**
to reinforce your camp, hold a connected post or challenge a neighbour. Equal
forces clear the post. Review the projected points before **Send order**. At
the end of each of eight rounds, each ridge linked to your camp scores one.
The opener rotates, so the same person may act twice in a row.

**Night Market** lasts six days. Check the forecast before selling a crate.
Only the first seller at a stall each day gets the sale. Invest for three
extra coins on each later sale there, or restock three crates for free.
The first seller rotates daily. Most coins wins.

**Waypoints** gives each traveller eight choices. Learn skills, rest for three
hours or spend two hours on a project. The first contribution earns five
points and later contributions earn three. Your private goal adds six if you
reach both targets. Compare routes and goals after the last choice.

**Lantern Case** asks who returned the lantern, where and with which relic.
Inspect a private lead or seal a conclusion. After six inspections you must
seal. Everyone sees the solution once the last investigator finishes. Fewest
leads among correct answers wins. No correct answers or tied leaders draw.

**Word Ferries** gives you eight letters for each of six ports. Include the
marked vowel and use at least three letters, four on the last three crossings.
Tap tiles or type a word. Each tile can be used once. Earn a point per letter
or pass for zero. Deliveries are public. Open **Word list** offline for the
145 English words in [rules version 1](src/word-ferries/ports.ts). The list
was written for Table and uses no third-party dictionary or licence. Surrounding
whitespace is ignored. Only A–Z in either case is accepted.

## Other games

**Black Hole** is a two-player game on a triangle of 21 cells. Red circles start.
Take turns placing your next number, from 1 through 10, in any empty cell.
The last empty cell becomes the black hole. Add up only your highlighted
neighbours. The lower total wins and equal totals draw. For example, Red’s
3 and 8 beat Blue’s 6 and 7 by 11 to 13.

**Stigespill Classic** and **Stigespill Tactical** each support two to four players.
Roll once, starting from 0. Follow the numbers and take one ladder up or slide down
when you land on its start. Pawns may share any square. Land exactly on 100 to finish.
If every pawn would overshoot, you stay put and pass automatically.

Classic moves your only pawn for you. All five levels use the same fair die, with identical
odds. Tactical lets you choose one of two pawns after each roll. Bring both home to win.
Beginner favours smaller gains and Expert estimates which move takes fewer turns to finish.
The referee keeps the roll while you choose, including when a friend reconnects.
Each variant has its own invitations, favorites and recent setup.

**Sugoroku** is a two- to four-player picture journey from Port 0 to Summit 24.
After each roll, choose River to advance by the die or Ridge to go two steps farther.
Ridge stops at gates 8 and 16 even if steps remain. Landing on a Ridge detour (−3)
sends you back three stops. Landing at an inn costs your next turn. River ignores
all signs. Share any stop. Reach or pass 24 to win. Beginner takes slower routes
and Expert compares expected turns, including rests. Every level uses the same die.

Game Night and Tournament Night use two seats. The Game Night clock covers both
the roll and the choice. Reconnect to finish the same roll before time runs out.

**Mist Patrol** is a two-player contest for two beacons in a foggy valley.
Red starts on row 1 and Blue on row 5. Choose **Change formation** to cycle
through the six arrangements of Lark, Reed and Tide. **Deploy patrol** locks
your choice. Your opponent sees question marks until a unit is revealed.
An open circle marks a unit known only to you. A filled circle means everyone
knows its identity.

Tap a unit or press Space or Enter. Step one square up, down, left or right,
or choose **Scout** and reveal one hidden rival within two such steps. Scouting
works through other units and uses the entire turn. Step onto a rival to reveal
both units and contest the square. Lark beats Reed, Reed beats Tide and Tide
beats Lark. The winner occupies the square and the loser leaves. Equal units
both leave, except on a beacon where the defender stays.

Occupy both gold stars at A3 and C3 until your next turn to win. If neither
patrol has two units left, draw. Otherwise eliminating the last rival also
wins. Dusk ends the game in a draw after 20 rounds if nobody has won.
Computer opponents see only their own patrol and public markers. Beginner
picks any legal move. Expert weighs possible rival formations and replies.

On Game Night the optional 30-second clock includes each deployment.
Previewing formations or choosing a unit leaves the deadline unchanged.
Spectators and paired TVs see only markers, public reveals and public moves.
For a shared Tournament Night station, hand it over before **Ready for turn**.
The station receives the active seat’s view and covers it between turns.
After a restart, the persistent Node referee replays private orders and
checks the entire position before resuming.

**Signal Runs** is a private tile game for two to four players. Each colour, marked
A–D, has one signal of each number 1–7. Take five apiece and leave the rest
face down. Red starts. Make a run of three or more consecutive numbers of
one colour, or a group of three or four colours showing the same number.

Tap or use Space to select signals from your rack or the table. Choose
**New route** or **Add to** a row. Undo steps until the preview works.
Commit all routes together, keeping every public tile and adding at least
one of your own. You can draw one tile instead, discarding the preview.
When the supply is empty you may pass.

Each tile added scores two. Each of three public goals pays five once to
the first builder. Express needs a run of four or more, Junction needs a
group and Hub needs a group of four. One build can earn several bonuses.
Going out earns six extra points and ends the game. A full circuit of passes
also ends play. Highest score wins and tied leaders draw. Beginner makes
small independent routes, Easy samples single routes, Medium favours length,
Hard scores goals and Expert also considers splitting into two routes.

**Harbor Tiles** is a public strategy game for two to four players. Each player
has one Pier, Hook, Wake, Bend and Raft. Build from the dock in your corner.
A ring on either end of the new shape must share an edge with your dock or
one of your existing rings. Touching other tiles is fine, overlapping is illegal.
Select a shape, rotate or flip it and click a dashed square to preview the full
placement. The solid dot in the shape marks the starting square. Keyboard players
can use Tab and Enter or Space. Use Zoom in and scroll for a closer look.

Each covered square scores one point. Add the printed bonuses on lighthouses
(two near the centre, three along each shore and five at the centre). Start with
Pier at B1 for six points. Red builds first, so in two-player matches Blue starts
with six points, the value of the central lighthouse square. Blocked seats pass
automatically. Once nobody can build, the highest score wins. Tied leaders draw.

Beginner prefers small gains. Easy chooses a random placement. Medium builds
large shapes, Hard favours lighthouse bonuses and Expert also compares the next
player’s opportunities with its own. Both event formats use two seats. Only
Place submits a move and renews a timed turn, even after a forced pass.

Star a game to pin it. **Play again** remembers up to three games after a move and opens
setup for confirmation. Favorites, recent choices and saved opponents stay on this browser.
Anonymous and signed-in libraries are separate. Clearing recent games keeps your favorites.

In Xiangqi, Red starts. Choose Latin labels or Chinese characters and select a piece to
see the moves allowed by the river, palace and cannon screens. Stalemate is a loss.
The game follows [Club Xiangqi](https://www.clubxiangqi.com/rules/) for ongoing checks,
chases and automatic draws. See **How to play** for the move limits.

In Shogi, play Sente or Gote. Switch between Latin and Japanese labels with **Kanji**.
Select a captured piece from your hand to see legal drops. A promotion choice stays local
until you decide. The game uses [FESA rules](https://fesashogi.eu/rules/) with automatic
repetition adjudication and validated entering-king declarations.

In Hex, Red connects top to bottom and Blue connects left to right. On the second move,
Blue can swap the opening stone across the diagonal. Zoom in to inspect a cell or use
the arrow keys to move and Space to place a stone.

In Morris, select an empty point to place a stone. After placement, select your stone
and its destination. A mill prompts for a removal before the turn is sent. For example,
`d6×a7` places at d6 and removes a7. `d2–d3` slides or flies from d2 to d3.

For a local friend match, start `npm --workspace rallar-table run dev:api` in another
terminal first. This uses Bun and the real API with ephemeral in-memory accounts and rooms.
Use a separate browser profile or device per player. Choose **Friend**, select
the table size where offered and choose **Host private table**. Hosting and
joining use temporary accounts scoped to one unlisted room. Open **Invite
players** to share the private link or QR code. Guests choose **Join private
table**. Everyone chooses **Ready**. Reload in the same browser to recover an
active seat. Keep the invitation private. Camera frames are decoded locally.

For account play, choose **Use a Rallar account**, sign in and create a table.
Share its link and join code separately. The recipient signs in and enters the code.

After a result, use **Remember opponent on this device** and give the person a local name.
Both players can open **Play with friends**. Select a title and invite a saved player.
Keep that page open while the recipient accepts or declines. The offer lasts up to five
minutes and lapses after ten seconds without sender contact. Both people choose **Ready**.
If delivery is unavailable, create a QR table and share the code separately.

For the same group, use **Choose another game** after a result. Everyone must agree.
Decline to return to the result. Six players can rematch Chinese Checkers or leave.
For 9×9, 13×13 or 19×19 Go, pass twice to review the score. Mark whole dead groups and agree twice,
or resume play to settle a disagreement on the board. Zoom in and drag the larger boards
for precise placement. Each board size has its own invitation and saved setup.

Set TABLE_API_TARGET on Vite to use a configured API. For phones, open the same trusted
HTTPS origin on every device before creating the table. A loopback link stays on one device.
Route /api (including WebSockets) to Rallar and both /table-play and /table-offers to the Table server.
The Vite dev and preview configurations attach that server automatically. A static build by
itself cannot referee a game. Use one process for a room's lifetime. Restarting loses matches.

Every Friend game can use the Table server as referee. Checkers, Nine Men’s Morris,
Reversi, Four in a Row, Chess, Hnefatafl, Backgammon, Mancala, Hex, Shogi and Xiangqi
also support **Host**. These games start with **Host** selected. Choose **Server**
before creating a table or sending a challenge if you want either player to recover
without the creator’s browser checkpoint. Check the referee before choosing **Ready**.

A rematch keeps the referee and rotates the seats when everyone agrees. To choose
a different referee, create a new table or agree on a different game after a result.
Everyone must support the server option before the group can vote to use it.
Leaving ends the table. A disconnected player has one minute to return. For **Host**,
keep the creator’s tab open and reload in that same tab. For **Server**, the Table
process holds the game in memory. A player can reload while the other is away.
Play resumes when everyone is back. There are no ranked games, durable Friend
saves or mixed computer and human Friend rooms.

Deploy the Table server first. Keep it running for active rooms during a client
rollback. An earlier client cannot take a seat in a server-refereed classic.

## Install on a phone

Open the trusted HTTPS site and choose **Save as an app**, in the library or after a match, also
after a Game Night match. On iPhone use the browser's Share menu and **Add to Home Screen**. Open the installed app before
joining an evening. Choose **Scan QR code** to scan the host's code or paste the
invitation there. An installed app may have separate storage from the browser.
If you already joined elsewhere, return there to avoid taking a second place.

Serve the production build at the origin root with the manifest and icons.
Serve `/table-worker.js` as JavaScript. Once the worker has cached the library,
you can launch it offline for local games. If the cache is missing, reconnect
and choose **Retry**. Friend and event play need a connection. Close all Table
windows after play to let a waiting worker update take effect.

## Table-ready alerts

In the lobby choose **Notify me when my table is ready** on each device where
you want alerts. Allow notifications, wait for confirmation, then choose **Play next**.
An alert lets you check a seat offer. Tap **Take seat** to accept before time runs out.
If the offer has expired you can queue again. **Turn off alerts** withdraws consent
for this evening on this device. You can always use the lobby without notifications.

For deployment, follow the [Rallar Web Push setup](../../examples/pickup-event/README.md).
Supply the same VAPID credentials to each API replica through secret storage and
keep them stable across restarts. The browser uses the public capability endpoint.
Delivery needs internet access even on home Wi-Fi. The browser tests use temporary
keys and a simulated push service. Use the [phone checklist](field-test.md) for delivery.

## Deploy Game Night

Build with `VITE_GAME_NIGHT=true` and configure the guest event API. Hosts see all supported games.
Each game determines whether it offers timed turns, a different game at Table 2 or a tournament.
Computer opponents at Table 2 require a single title. TV viewing requires a free spectator,
and alerts still require a compatible device, a configured service and player consent.

Keep the same HTTPS origin and serve the replacement worker at `/table-worker.js` with root scope.
Keep previous assets available to open games. Close all Table windows after play to activate the update.
Leave guest storage and subscriptions intact. Reopen from the Home Screen and confirm
**Resume Game Night** restores the same guest. Check an outstanding alert and verify
**Turn off alerts** still works.

## Gather two parties

Enable `VITE_GAME_NIGHT=true` and `VITE_TABLE_PARTIES=true` for parties. The default API policy allows private tables in the `rallar-table` default workspace.
If overriding `RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON`, keep that entry
with capacity six and the four-hour return window. Party invitations also need
`TABLE_PARTIES=true` locally. Enable guest events
and `RALLAR_EVENT_INVITATION_SCOPES_JSON` for the `rallar-table` / `default` scope.
The local API uses six places per room and a four-hour lifetime and return window for parties.

For **Find nearby**, also enable `VITE_TABLE_NEARBY=true` and configure
[trusted API ingress](../../apps/api-v1/src/configuration/README.md) for this scope. A
shared network exit is a hint. Anyone on that exit might see your public label. Use a
temporary label and check each applicant's code before approval. Private links work
independently. For one gathering, simply advertise an existing Game Night.

1. At each house, choose **Host party**. Share a party link privately or select **Show nearby**.
   Members at that house use **Find nearby** and request approval.
2. One host chooses **Host Game Night** inside the party, creates the game and selects
   **Invite another party**. Send the pairing link privately to the second host.
3. Open it on the second host's phone, check the party and select **Offer party**.
   Compare the displayed code with the first host. The first host confirms the invitation
   and the second host accepts. This reserves no seats.
4. Each member chooses **Join Game Night** or **Stay in party**. Return through **Back to
   library** and **Resume party**. A change of roster or organizer requires fresh consent.

The organizers retain independent control of their own parties. The Game Night organizer
manages its lobby and tables. A game still uses the Table referee. For the pre-rollout
check see [two households](field-test.md#connect-two-households).

### Find an opponent

To enable public matching for parties, also set `VITE_TABLE_MATCHMAKING=true` and start
the local API with `TABLE_MATCHMAKING=true` alongside the party settings above.
Keep `RALLAR_STATE_STRICT_READ_AUTH=true` throughout the lifetime of matched rooms.
On each API replica merge this entry into `RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON`
with the [platform settings](../api-v1/src/configuration/README.md) above.

```json
{
  "rallar-table": {
    "players": 2,
    "searchTimeoutMs": 120000,
    "confirmationTimeoutMs": 90000,
    "maxSearching": 256,
    "eventFormats": [
      { "activity": "checkers", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "four-in-a-row", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "hex", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "reversi", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "battleship", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "nine-mens-morris", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "mancala", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "hnefatafl", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "ludo", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "chinese-checkers", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "backgammon", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "dominoes", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "chess", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "shogi", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "xiangqi", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "go", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "go-13", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "go-19", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "black-hole", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "stigespill", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "mist-patrol", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "signal-runs", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "harbor-tiles", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "sugoroku", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "festival-faces", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "ridge-lines", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "night-market", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "waypoints", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "lantern-case", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "word-ferries", "capacity": 6, "courtCapacities": [2, 2] },
      { "activity": "stigespill-tactical", "capacity": 6, "courtCapacities": [2, 2] }
    ]
  }
}
```

The local API uses the same formats from `src/game-night/table-layout.ts`.
To pause new searches, rebuild with `VITE_TABLE_MATCHMAKING=false` and omit
`eventFormats` on the API. Keep guest events and invitations enabled for existing
visits and private invitations.

Both hosts pick the same **Match game** for two untimed human tables.
All Table Game Night games are available. Checkers is the default.
Both hosts choose **Find another party**.
The game stays fixed during search and retry. Use **Cancel search** to start over.
The earlier host selects **Host matched Game Night**
and **Create**. The second host can decline or accept. Each guest chooses whether to play.
Select **Play next** to face a player from the other party. To move an offer, open the
**Transfer link** on a new device and enter the separate code before the seat expires.
Keep both private. No invitation link is needed between the two parties.

Exercise the browser flow with discovery disabled using
`TABLE_NEARBY=false npm --workspace rallar-table run test:browser -- game-night/evening.spec.ts`.
The Playwright fixtures enable matching by default. Set `TABLE_MATCHMAKING=false` to verify
the private route independently.

## Game Night pilot

Use the [home Wi-Fi field test](field-test.md) to check a full evening on phones.

Start the local API as above and launch the browser with
`VITE_GAME_NIGHT=true npm --workspace rallar-table run dev`. Choose **Host Game Night**,
then choose a game. Checkers is selected by default.
Enter a name and optionally select **Two tables** for four simultaneous players.
By default, both tables play the same game. To offer a different game at Table 2,
see [Mixed two-seat tables](#mixed-two-seat-tables). Guests can check the games
before joining, then accept or decline a seat separately. The short code by
each guest's name helps the host distinguish guests who chose the same name.
Share the participant QR or copied link. Visitors choose a name
and tap **Join**. The link admits anyone who has it, so share it privately.
Use **Back to library** to keep your place. On the same device and browser profile,
choose **Resume Game Night** even after closing the window. Reopen the invitation
if the browser could not save your visit. The host can remove a participant after
releasing any claimed seat, or close the evening.

Use **Offer hosting** in Participants before leaving. The other guest must choose
**Accept hosting**. This preserves the boards, queue and invitation. If the host disappears,
wait for **Claim hosting**. The local API allows recovery after two minutes without the host
when no successors have been nominated. The first claim the server accepts wins.

Choose **Play next**, then **Take seat** before the offer expires. **Watch** leaves
your place in the queue intact. Use **Resume seat** after a reload. **Leave round**
interrupts play without a winner. The host can release even a partially filled table.
Each release starts a fresh round for the next pair. In Signal Runs, spectators see only
committed routes, scores, counts and public moves. In Battleship only the player can see
their fleet. Watchers can switch between Navy and Gold shots. A seated host sees the other
table's turn and result without leaving their own board.

Route WebSocket upgrades for `/table-round` to the same Table instance throughout the
evening. The referee keeps positions in memory. If it restarts, release affected tables
before resuming play. Reopen the lobby after a restart. Already occupied tables are
interrupted even if they were still waiting for the second player.

The development API allows six people and up to two tables. Set `TABLE_GAME_NIGHT_API=false`
when launching that API to exercise disabled hosting. Other deployments must explicitly include
`"rallar-table":{"workspaceId":"default","defaultCapacity":6,"maximumCapacity":6,"maximumCourts":2}` in their
complete `RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON` object.
For mixed games, add the `courtActivities` list from
[Mixed two-seat tables](#mixed-two-seat-tables) to this entry.
Restart the API after updating the policy.
This policy restricts creation to the default workspace. The front-end switch controls visibility, while
the API controls guest creation. Use trusted HTTPS on a shared network for camera access.

## Add a game

Define a stable ID and rules version in `src/games.ts` for a host-run game.
For a server-only game, add the title and player counts to `serverGames` in
`public-description.ts`. Include either kind in `tableGames`. Register lazy setup, rules
and friend match views in `src/catalogue.ts`. Keep the game ID
stable across the catalogue and rules. Implement TableRules in the feature with its position,
complete action, decoders, notation, computer strategy and board. GameSetup passes the
rules, board, colours and worker factory to ComputerMatch. Use runComputer in the worker and useBoardScene for WebGL lifecycle. GameTable renders the common
controls. For titles that support player hosting, give OnlineMatch the board,
colours, rules and decoders. It uses OnlineTable for the browser director and
PartyMatch for server play. Register the same rules and action decoder for
Friend and event rounds in `server/classic-rules.ts`.

For server-run games, including two-seat games such as Black Hole, implement PartyGame with supported counts,
a rules factory, public move descriptions and a view for each seat. Use PartySetup and
PartyMatch. Only the acting seat's view goes to the computer worker. Register the game in
server/create-referee.ts as well as the catalogue. Keep server rules independent of browser
modules. Test private views on initial deal, turns and reconnect, including the move list.

Implement all five computer levels for every new game. Setup and recent games share
[`computerLevels`](src/library/computer-levels.ts). Compare fixed tactical positions and
games from both seats. Measure reply times on representative boards with the workers
shipped in the production build. See [RT71](../../docs/decisions/rallar-table/rt71.md)
for a seeded comparison.

The shared pan surface and carved-piece renderer live in `src/board/`. The browser
journeys under `browser/recovery/` interrupt a submitted turn, compare both players’
views and continue the match. They cover Hex, Shogi, Xiangqi and both larger Go sizes.

See `tests/placement.ts` and `tests/online` for a single-location game using the same lifecycle.
See the [decisions](../../docs/decisions/rallar-table.md) for the limits of casual play.

Run `npm --workspace rallar-table test`, `npm --workspace rallar-table run build` and
`npm --workspace rallar-table run test:browser`. The last command needs Playwright Chromium and
Bun and starts its own API and Vite servers on ports 18281 and 5281.
`npx playwright test --config apps/rallar-table/built-page.config.ts` tests the built page with the
[headers](../../docs/production-deployment.md#page-headers) it is deployed with, on the same ports.
`apps/rallar-table/iphone.config.ts` plays that test in WebKit on the screen of an iPhone, without the camera scan.

## Rallar diagnostics for field tests

Set `VITE_TABLE_DIAGNOSTICS=true` when building a field client. Add
`VITE_GAME_NIGHT=true` to include Game Night. Ordinary builds omit the drawer.
Open **Diagnostics** in the header. The preview updates every second while open.
**Copy diagnostics** copies the visible report for manual sharing. It never uploads a report.

Compare the lobby connection with the round connection. A working lobby can still
have an interrupted board. Check the offer result separately. An expired offer
can follow a successful return. A device subscription alone cannot confirm consent
for an evening. A missing observation reads **unknown**. Measurements more than
30 seconds old are marked **stale**. The panel sends no test messages. An event
refresh includes server processing time and cannot measure socket latency.

## Move a waiting guest

When waiting or holding an offer, select **Get transfer code**. On the destination
device open the original invitation and choose **Transfer my place** with the code
before joining. This works at capacity. An offer keeps its deadline. A host must
hand over hosting first, and a seated player must finish the round and queue again.

Keep the code private. **Cancel transfer** revokes an unused code. If a reply is
lost, retry on the same device with the same code. After a successful move the old
device loses the place. Choose notifications again on the receiving device.

## Mixed two-seat tables

Before deploying the Table client, update the `rallar-table` entry in
`RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON` on every API replica.
Include these IDs in `courtActivities` for mixed two-seat games. The local
API reads the same choices from [courtGames](src/game-night/table-layout.ts).

```json
[
  "checkers",
  "hex",
  "festival-faces",
  "ridge-lines",
  "night-market",
  "waypoints",
  "lantern-case",
  "word-ferries",
  "black-hole",
  "stigespill",
  "stigespill-tactical",
  "sugoroku",
  "harbor-tiles",
  "mist-patrol",
  "signal-runs",
  "four-in-a-row",
  "reversi",
  "battleship",
  "nine-mens-morris",
  "mancala",
  "hnefatafl",
  "ludo",
  "chinese-checkers",
  "backgammon",
  "dominoes",
  "chess",
  "shogi",
  "xiangqi",
  "go",
  "go-13",
  "go-19"
]
```

Keep `hearts` and its destination where Table and Hearts play together.
Mixed two-seat games use two human tables without a turn clock.
Ludo and Chinese Checkers use two seats in events. Larger groups can still play
Same Screen or Friend with up to four in Ludo and six in Chinese Checkers.

Choose one of those games, then **Two tables** and a different **Game at Table 2**.
Each player chooses a game to queue for. Only a matching table
can offer the player a seat. The host may select **Next game** from the original pair on release.
If both tables now play the same game, waiting players keep their original
choice until it returns or they leave the queue. Use **Same as Table 1** when
hosting to keep the ordinary queue, computer and tournament options.

## Table and Hearts together

For the first switch to `hearts.v2`, follow the
[coordinated release instructions](../../docs/production-deployment.md#game-workers)
while no evening or Hearts match is active. Deploy the Table referee that
recognizes all 31 pairings before serving the updated picker. Keep that
referee running for open evenings during a Table-only client rollback.

For local play, run these three commands in separate terminals at the repository root.
The Table API serves both apps on the port used by Cards.

```sh
TABLE_API_PORT=18381 npm --workspace rallar-table run dev:api
TABLE_API_TARGET=http://127.0.0.1:18381 VITE_GAME_NIGHT=true npm --workspace rallar-table run dev -- --host 127.0.0.1
npm --workspace rallar-cards run dev -- --host 127.0.0.1
```

Open Table at `http://127.0.0.1:5181` and leave Cards running on port 5381.

Use the same API for both origins with an explicit
Table guest-event policy for workspace `default`. Allow `hearts` in
`courtActivities` and register its four-seat `courtDestinations` entry with
the trusted Cards launch URL, Table return URL, Cards scope, the rules id of
Hearts as `protocol` and `player-agreement` as the source of the result.
Give `rallar-cards` a temporary room policy for four players. Configure each proxy to serve its own
HTTP and WebSocket origin. Allow both origins on the API.

Choose any of the 31 Table games, **Two tables**, then Hearts.
The first table keeps its two seats and original game. Hearts uses all four
seats at the second table. Neither table rotates to another game.
Each player chooses **Play Hearts**, **Take seat**
and **Open Hearts**. A launch code lasts 90 seconds. If navigation fails,
reopen the event on the original device and choose **Open Hearts** again.
The return link selects an existing local visit. It cannot transfer a seat.

After the game, choose **Collect Hearts result**. Each player receives
four minus their rank in evening points, including equal points for
tied ranks. The host can then **Release Hearts**. To end an interrupted hand
without points, choose **Abandon Hearts** and confirm. The next hand needs
fresh seat claims. Cards keeps hands private on Table and on public displays.

The event server records each player’s award once all four players’ pages
report the same Hearts result. The Table referee continues to count wins,
draws and losses at the first table in Evening standings. This release
shows Hearts points separately and has no combined ranking.

## A computer at the second table

Select **Two tables** and **Computer at Table 2** when hosting. Rallar offers
the two human places at Table 1 first. A third player can choose **Play against
computer** or decline before play begins. The computer uses Easy difficulty.
It sees only its own Mist Patrol, Battleship or Signal Runs view. Later guests can watch or wait for a
place. Releasing either table leaves the other game alone.

## Standings and TV view

In the lobby choose **Evening standings** for wins, draws and losses by participant
code. Human and computer games have separate tables. Only completed rounds count.
The referee keeps these scores in memory. Restarting it clears the scores.

For a shared screen, join the invitation as a guest and choose **TV view** before
queueing. This uses one of the six lobby places and no playing seat. Both boards
follow the current pair through releases. The screen uses spectator views and
omits guest names, invitations and hosting controls. Select **Exit TV view** to
return to the lobby.

## Timed turns

In a single-game night, the host can select **30 seconds per turn**.
The default is untimed. The clock starts when both sides are ready.
In Battleship, choose **30 seconds per shot**. Take as long as you need to
place your ships. The first clock starts once both fleets are deployed.

The clock resets only after a completed turn. A roll that still needs a pawn or route
choice leaves the deadline unchanged. So does previewing a tile placement.
In Checkers, finish the entire capture sequence before the deadline.
In Chess and Shogi, complete any promotion choice before the clock expires.
Picking up a piece to drop in Shogi also leaves the clock running.
In all three Go sizes the clock times moves and passes. After two passes,
take as long as needed to mark dead groups and agree on the score. Resuming
play starts a fresh clock for the player who resumes.
In Hex, swapping the opening stone completes the second turn.
In Reversi, if your opponent has to pass, you get a fresh 30 seconds for your next move.
In Nine Men’s Morris, finish a mill by removing a piece within the same turn.
In Mancala, landing in your store earns a fresh clock for the bonus turn if the game continues.
In Ludo, a bonus roll starts a fresh clock. In Chinese Checkers, choose the
destination of the entire jump sequence within the turn. In Backgammon,
play all required dice before the deadline. Resetting a preview keeps the same roll and clock.
In Dominoes, draw until you can play or the stock runs out. Drawing keeps the
same deadline. A placement or a pass ends the turn. Viewers can see the chain
and tile counts. Only the player can see their hand on a personal device.
The same rule applies at a computer table.

If your opponent disconnects, you can still move on your turn while the clock
is running. The deadline stays the same. Both players must be connected for
untimed play, including Battleship setup and Go scoring review.
Rejoin using **Resume seat**. If everyone disconnects, the referee settles
an elapsed turn once someone reopens the same round.

The server decides whether the move arrived in time when it processes the
verified turn. At the deadline the opponent wins. The display can briefly
show **Checking result…** while waiting for the referee. Seat offers have
their own deadlines. Releasing an unfinished table awards no points.

## Finding the Game Night code

- [Lobby lifecycle](src/game-night/lobby.tsx) calls [openGameNight](src/game-night/event.ts)
  to restore a visit or inspect an invitation. Leaving aborts the subscription and
  stops the guest session. [ActiveLobby](src/game-night/active-lobby.tsx) owns table
  selection and passes event actions to [seating](src/game-night/seating.tsx).
- [TableAlerts](src/game-night/alerts/table-alerts.tsx) manages consent.
  The [worker](src/install/table-worker.ts) forwards clicks to
  [TableAlertsOpened](src/game-night/alerts/table-alerts-opened.tsx). Seating
  refreshes the private offer before presenting a claim. [SendPlace](src/game-night/transfer/send-place.tsx)
  and [ReceiveTransfer](src/game-night/transfer/receive-transfer.tsx) move a visit.
- [useRound](src/game-night/use-round.ts) connects a player or watcher and closes
  that socket on exit. [EventCourts](server/event-courts.ts) checks
  [access](server/verify-round.ts) and retires old rounds on rotation.
  [TableRound](server/table-round.ts) serializes turns and deadlines, projects
  each view and records finished games in [EveningScores](server/evening-scores.ts).
  [TV and standings](src/game-night/standings/scoreboard.tsx) read spectator views
  and public totals. Ending the lobby discards its in-memory tables and scores.

## Same Screen

Open a game and choose **Same Screen**. Every game starts with two seats.
Black Hole and Mist Patrol keep two seats. The six games above, Signal Runs, Harbor Tiles, Sugoroku,
Stigespill Classic, Stigespill Tactical and Ludo also support three or four players.
Chinese Checkers supports three, four or six.
Keep the suggested names or enter a different name for each
player, then choose **Start game**. No account is needed. Once the board
has loaded, play can continue offline.

**Tabletop** keeps the board fixed for players on opposite sides. Choose
**Couch** when both players face the display. In **Pass and play**, hand the
device to the named player and wait for them to press **Ready**.
With two players, check **Face the active player** to turn the board after
Ready. Leave it unchecked for a fixed view. The last move stays facing the
player who made it until the handoff.

Four in a Row shows the other side of the upright rack. Columns keep their
numbers and discs fall down. In Dominoes, left and right follow the visible
ends. History uses the original ends. Night Market, Waypoints, Lantern Case,
Word Ferries and Signal Runs show the active player’s information first
while the route, words and timeline keep their reading order.

In Festival Faces, Waypoints, Lantern Case, Word Ferries, Mist Patrol, Signal Runs, Battleship and Dominoes, every layout requires **Ready** before revealing
a player’s private board. Ask everyone else to look away. A shared TV cannot
prevent someone from watching. For more privacy, pass a handheld device.

**Rematch** moves everyone one seat forward. Choose **Stay** to cancel an
exit. Leaving or reloading discards the round.

## Tournament Night

Host a single-game night with any Table Game Night title.
Open **Tournament Night** in the lobby. Each match has two seats.
Open registration and add people by name. Only give a name permission to appear in public
after the player agrees. People who join later by phone can request an entry using its
number. Compare the code on the phone before approving.

Use a fresh browser profile on shared equipment. From the library, choose **Show on TV**
on the big screen and **Shared station** on the tablet. Enter the TV code from the Game
Night lobby and the station code from the tournament. The codes expire in 45 seconds.
Choose **Show join QR** only when everyone in sight may join. Hide it again before
leaving the room. Locking the draw hides it automatically.

Players using a tablet should check both names and seat numbers before confirming.
For Festival Faces, Waypoints, Lantern Case, Word Ferries, Mist Patrol, Signal Runs and Battleship,
pass the device before revealing each private turn. In Battleship, this includes
fleet setup. Spectators see only public waters, including after the last shot.
The referee checks which seat may move, but cannot tell whose
finger touched the screen. Confirming station exit clears the assignment for replay.
A dropped connection pauses play without awarding a point.

### Run a tournament

Choose **Knockout** for four or eight players, **Winner stays** for two to eight players
who want to face the winner in turn, or **Round robin** for two to eight players who
want to play everyone. In a league a win earns three points and a draw earns one each.
Equal totals share a rank. With three or more players you can alternate games each round
and see results for each game alongside the overall standings. Draws in knockout and
winner stays require a replay with starting seats swapped.

Check attendance and review the pairings and estimated duration before locking the draw.
Allow five minutes for Four in a Row, twenty for Stigespill Tactical, Nine Men’s Morris
and Backgammon, thirty for Hnefatafl, Ludo, Chinese Checkers, Chess and Xiangqi,
and forty-five for Shogi. Allow fifteen minutes for 9×9 Go, thirty for
13×13 and sixty for 19×19.
Black Hole, Stigespill Classic, Sugoroku, Harbor Tiles and Festival Faces allow ten minutes.
The other games, including Hex, Reversi, Battleship and Dominoes, allow fifteen minutes.
These are planning assumptions. Players can wait for a station without losing on time.
Call each pair to phones, a free station or a physical board. Rescheduling an unfinished
match discards its moves and reports and requires a fresh start.

Once both seats confirm, a trusted shared station receives the current player's
view, including any private preview, goal, evidence, cargo, rack, formation, fleet or hand.
**Ready for turn** uncovers it locally. Hiding the page or submitting a move
covers it again. Use separate phones when players need stronger privacy.
The persistent Node referee stores the initial deal or deployment orders
with the active assignment so it can check the position on restart.

For a physical board, each phone user reports their own result. Ask each player without
a phone for their answer and record it separately. Correct any disagreement before
choosing **Witness agreement**. Two matching phone reports advance immediately.

Set **TV view** to **Auto**, **Bracket**, **Both tables** or a featured table. The final
takes priority. When no match is active, Auto shows the public final board for
twelve seconds before returning to the draw. Reusing the table clears the
board and keeps the score. Restarting the persistent Node referee does the same.

On a phone, **Enable match calls** opts the current entrant into local
notifications while Tournament Night stays open. A tap focuses the table. Confirm your
seat there. Browsers can suspend background tabs, so keep the TV visible for calls.

After the last result, choose **Keep manual names for next Game Night** if the group
wants to play again. Close the old event and choose **Host next Game Night**. Confirm
attendance individually. Invitations, phone entries, screen permissions and public name
choices stay with the old event. The name list lasts only in this tab until discarded,
reloaded or closed. Follow the [eight-person field exercise](field-test.md#run-an-eight-person-tournament-night)
to check the setup with friends.

### Referee operations

Deploy the Table referee before publishing the new browser build. Both the bracket and
paired TV require the referee to send `cup.finishes`, even when no games have finished.
If you roll back the browser build, keep the current referee running. Open tabs and
installed apps may still run the newer client.

For tournament recovery after a restart, use the persistent Node referee.
The Cloudflare Worker keeps tournament state only in memory. Restarting its
referee loses the bracket, active assignments and accepted results.

One Node referee process owns the private database in `~/.rallar/table/referee-<port>`.
The referee opens it on demand. Keep the same server account and port for recovery.
The Rallar guest event must still be active. A restart of the in-memory guest API
ends those sessions. A referee restart alone requires pairing screens again.
Accepted results survive. The referee recalls interrupted shared assignments for
replay and checks saved phone positions against the rules before resuming them.
Protect the server home directory. Expiration of guest access does not erase the
database or its backups.

To pause a pilot while keeping the referee running, create an empty file under
`~/.rallar/table/` using the server account. Remove that file to resume.

| File                 | Startup alternative        | Pauses                                      |
| -------------------- | -------------------------- | ------------------------------------------- |
| `pause-registration` | `TABLE_REGISTRATION=false` | New competitions, entrants and phone claims |
| `pause-pairing`      | `TABLE_PAIRING=false`      | New TV and tablet codes and approvals       |
| `pause-assignments`  | `TABLE_ASSIGNMENTS=false`  | New calls to tables                         |

Active play, recorded scores and revocation remain available. For a privacy incident,
disconnect the TV and each station immediately and turn off new pairing.
