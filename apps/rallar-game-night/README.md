# Rallar Game Night

## Host a private Game Night

Use Node 26, Bun and the repository workspace dependencies. Run each
command from the repository root in a separate terminal.

```sh
bun run --no-env-file apps/rallar-game-night/mixed/serve-night.ts
TABLE_API_TARGET=http://127.0.0.1:18381 npm run dev -w rallar-table -- --host 127.0.0.1 --port 5281
npm run dev -w rallar-cards -- --host 127.0.0.1 --port 5381
PARTY_API_TARGET=http://127.0.0.1:18381 npm run dev -w rallar-party -- --host 127.0.0.1 --port 5581
npm run dev -w rallar-game-night -- --host 127.0.0.1 --port 5481
```

Open http://127.0.0.1:5481 and create an evening. Share the private
invitation with up to five guests in separate browser profiles. Two people
can play Checkers in Table while four play Hearts in Cards. Return to
Game Night to collect the results and release the courts.

Checkers and Hearts have no host and no game server: their moves are in the room's move list on Rallar Server, and the
players' pages apply the same rules to it. In Hearts the server also deals, and tells each player only their own cards.
Every player may lock the phone, reload or close the page, also all at once, and finds the whole game on return. The limit is the evening's own: when nobody has any page of the evening connected for 15 minutes, the
evening closes, and its games with it. When the game is over, each page confirms the result by itself. A result counts
once the pages of all its players confirmed it. Trivia is judged by its game server. Game Night says for each result who
vouches for it.

The players of a Checkers or Hearts court can let people outside the evening watch. Open **Let people watch** on the court's
page. It starts once every player of that court has agreed, and any of them can stop it at once. Anybody with the link then sees
the Checkers board, or the cards on the Hearts table and the scores, without an account. They never see a hand or a name.

Hosting and joining use temporary accounts scoped to this evening. No registration is required. Use the same browser profile to reconnect.
Choose **Show on TV** on the shared screen, then **Pair TV** on the
host’s device and enter the code. The read-only display shows court
occupancy, round and result status. Portraits on the TV represent occupied
seats. They do not identify players.

Players can send applause, hearts, laughter or confetti in the lobby.
The TV receives only the latest short-lived symbol or an anonymous
arrival cue. Reactions are best effort and expire after three seconds.
Reduced motion keeps the cues still. Transferring the evening ends this
pairing. Pair again as the new organizer. Table's own tournament stations
retain their existing handover behavior.

These loopback origins are for local use. Keep invitation and pairing
details private. A paired display grants no discovery or broadcast rights.

## Verify the host and games

Stop the manual servers before running the browser checks. Run
`npm run test:browser -w rallar-game-night` with Chromium installed.
Playwright starts the shared API, Table and Game Night.

Run `npm run test:mixed -w rallar-game-night` for the complete six-player
exercise with all four apps, and a Trivia round that two people play.
It uses the same ports as the manual setup. The first Hearts match plays to its end. The pages deal, pass and play a
first trick, and the test plays the other cards for the seats, with the functions of the pages.

## Choose a Beacon Dash race

Before hosting, choose one course for the evening.
The fourth table seats two to six people. Anyone who has opened Party can start, once two have.
The evening still admits six friends. An existing evening keeps its original
tables. Start a new evening to change the course.

Choose **Play Beacon Dash** and **Take seat** on each device. After your
claim, open the race in Party. Wait for everyone who wants to race, because
whoever opens Party after the start only watches. Return to the lobby after
five heats, once the page says that every racer's page confirmed the result.
Whoever left before that opens Party again from their seat, and that confirms it.
Then collect it and release the table. Evening points follow ranks, including
ties. An abandoned race earns no points. Reopening Party during a race keeps
the seat and the schedule of the heats.

The players' pages count the words and agree on the result. The API checks
neither.

## Play Trivia with two to six people

After collecting and releasing the two smaller
games, have everyone who wants to play choose **Play Trivia** and **Take seat**. An
outstanding offer still needs a claim. After a decline or expiry, that
guest can choose Trivia again. Each player opens Trivia from their own
seat. The quiz can start once two have opened it, and others can join
until then. Only the people who played get evening points. Someone who
chooses Trivia after the result is accepted waits for the next round,
which starts when the host releases the table. Someone who was offered a
seat but had not taken it by then is first in line for that round. The paired TV stays in
Game Night and shows only court occupancy, round and result status.

## Production Worker

Follow the [game deployment runbook](../../docs/production-deployment.md#game-workers).
Allow both [public addresses](../../docs/production-deployment.md#public-addresses) of the Worker on the game API.
Use `GAME_NIGHT_API_TARGET` for an alternate HTTPS API origin.

Game Night, Table, Cards and Party use the same Hetzner API-v1 replicas.
When overriding the API, set `GAME_NIGHT_API_TARGET`, `TABLE_API_TARGET`,
`CARDS_API_TARGET` and `PARTY_API_TARGET` together. Verify each game launch
and return link. The display Worker keeps pairing state in memory. Pair
again after a restart and check organizer handover.

## Artwork and type

The tabletop photos and portrait illustrations are original generated artwork.
