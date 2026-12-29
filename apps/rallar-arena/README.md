# Rallar Arena

Run `npm --workspace rallar-arena run dev` on port 5384. Run
`npm --workspace rallar-arena run build` and serve the contents of
`apps/rallar-arena/dist` at the root of a static host. The production
build needs neither Hub nor an API. Search uses `?q=…` and the selected tournament source uses `?source=…`.

The build reads [public app destinations](../../scripts/public-apps/read-public-apps.ts)
and [game descriptions](../../scripts/public-apps/read-public-games.ts).
Checkers opens Table's library because the game query is part of a room
invitation. Relic Hunters and AR Eye Hunter open their landing pages. No link forwards
the search or the referring URL.

Hearts and Trivia are searchable by game or app name. Each shows the game objective
and maximum player count. The build reads only
the [Cards](../rallar-cards/public-description.ts) and
[Party](../rallar-party/public-description.ts) descriptions. Neither app has
an approved launch destination. These entries offer no links or live status
and never identify a private game.

To suspend launches while keeping descriptions visible, set
`ARENA_UNAVAILABLE_APPS` to a comma-separated list of deployment keys
(`rallar-table`, `relic-hunters-v1`, `ar-eye-hunter-v1`) before rebuilding. Unset it and rebuild
to restore the links. Arena does not probe the destination while browsing.

Run `npm --workspace rallar-arena run test:browser` with Playwright Chromium
or set `CHROMIUM_EXECUTABLE_PATH` to a local Chromium binary. The tests
serve independent production builds on ports 5384 and 5484 and intercept
external navigation at the approved destinations.

## Follow tournaments

The default build links to the games. Enable `ARENA_RELIC_TOURNAMENTS=true`
or `ARENA_EYE_TOURNAMENTS=true` independently
at build time only after the game server supports the signed-in showcase
view and permits Arena's HTTP and WebSocket origin. Rebuild without the
flag to disable reads. Disabling a game destination also removes its
tournament section. Credentials go directly to the configured game API.
Opening the catalogue never registers the viewer.

Only explicitly listed tournaments qualify. The showcase includes the
title, bracket slots, schedules, match status and accepted decision reasons.
It excludes player identities and room details. Unlisted links remain
shareable under the game's rules. They do not make a tournament private.
There is no private-link or public player-alias source in this integration.

Run `RELIC_HUNTERS_FULL_STACK=1 npm --workspace rallar-arena run test:browser`
with Bun, Chromium and ports 5175, 5384 and 8090 free for the local
cross-origin exercise. The game server owns registration, scheduling,
play and results. The Arena browser only observes the published view.

Switching games opens a new document so the browser client and catalogue
have one API origin, workspace and cursor at a time. Arena keeps Relic's
account in local storage and AR Eye Hunter's in tab session storage.
Sign out separately in each section. A bracket link opens a preview in
the game, which controls its own session and admission.

Run `RALLAR_ARENA_FULL_STACK=1 RELIC_HUNTERS_FULL_STACK=1 npm --workspace rallar-arena run test:browser`
with port 8080 also free to exercise both game APIs. This test verifies
independent accounts, same-ID brackets, outage recovery and withdrawal.
