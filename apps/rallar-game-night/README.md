# Rallar Game Night

## Host a private Checkers evening

Use Node 26, Bun and the repository workspace dependencies. Run each
command from the repository root in a separate terminal.

```sh
bun run --no-env-file apps/rallar-table/server/local-checkers-api.ts
TABLE_API_TARGET=http://127.0.0.1:18481 npm run dev -w rallar-table -- --host 127.0.0.1 --port 5281
npm run dev -w rallar-game-night -- --host 127.0.0.1 --port 5481
```

Open http://127.0.0.1:5481 and create an evening. Share the private
invitation with a second browser profile. Both players choose Checkers.
Additional guests can queue. Table owns the board and result. Return to
Game Night to collect the result and release the court for another round.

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
Playwright starts the Checkers API, Table and Game Night.

For a checkout that also contains Cards, run
`VITE_GAME_NIGHT_HEARTS=true npm run test:mixed -w rallar-game-night`.
This exercise uses ports 5481, 5281 and 5381 with one test API on 18381.
The Cards fixture starts near the scoring threshold so one complete deal
can finish a match. The fixture is confined to this exercise.

## Bring all six players to Trivia

For a checkout containing both Cards and Party, run the mixed exercise with
both games enabled. This adds Party on port 5581.

```sh
VITE_GAME_NIGHT_HEARTS=true VITE_GAME_NIGHT_TRIVIA=true npm run test:mixed -w rallar-game-night
```

The host requests three courts when creating an evening. The API must
allow three courts and six guests, with a six-seat Trivia destination
that requires a full court (`requireFullCourt: true`). Neither flag changes
an existing evening. After collecting and releasing the two smaller
games, have each person choose **Play Trivia** and **Take seat**. An
outstanding offer still needs a claim. After a decline or expiry, that
guest can choose Trivia again. **Open Trivia** becomes available when
all six have claimed the same round. The paired TV stays in Game Night
and shows only court occupancy, round and result status.

For any evening without a six-seat Trivia table, set
`VITE_GAME_NIGHT_PARTY_URL` to the standalone Party origin to offer
a separate game without passing any lobby credentials or points.
Without a configured URL, the lobby suggests opening Party separately.

## Production Worker

Follow the [game deployment runbook](../../docs/production-deployment.md#game-workers).
Allow `https://rallar-game-night.intact-software-systems.workers.dev` on the game API.
Use `GAME_NIGHT_API_TARGET` for an alternate HTTPS API origin and
`RALLAR_GAME_NIGHT_DEPLOY=true` to publish this Worker after validation.

Hetzner runs `checkers` on the shared API-v1 replicas. The controller selects
installed games by default. Include `checkers` if pinning `RALLAR_HOSTED_GAMES`.
Keep Table and Game Night on the same API origin. If overriding the target,
set `TABLE_API_TARGET` and `GAME_NIGHT_API_TARGET` together and verify the
Table launch and Game Night return links before enabling the Worker.

The initial release offers Checkers only. The display Worker keeps pairing
state in memory. Pair again after a restart. Check pairing and organizer
handover before enabling the release.

## Artwork and type

The café and portrait illustrations are original generated artwork.
Fraunces Black (Latin, Fontsource) is served locally under the
[SIL Open Font License](public/fraunces-OFL.txt).
