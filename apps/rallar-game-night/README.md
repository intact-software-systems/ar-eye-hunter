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

The organizer can pair a separate read-only display. It shows court
occupancy, round and result status. Transferring the evening ends this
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
