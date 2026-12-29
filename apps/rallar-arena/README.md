# Rallar Arena

Run `npm --workspace rallar-arena run dev` on port 5384. Run
`npm --workspace rallar-arena run build` and serve the contents of
`apps/rallar-arena/dist` at the root of a static host. The production
build needs neither Hub nor an API. The only route is `/?q=…`.

The build reads [public app destinations](../../scripts/public-apps/read-public-apps.ts)
and [game descriptions](../../scripts/public-apps/read-public-games.ts).
Checkers opens Table's library because the game query is part of a room
invitation. Relic Hunters opens its own landing page. Neither link forwards
the search or the referring URL.

To suspend launches while keeping descriptions visible, set
`ARENA_UNAVAILABLE_APPS` to a comma-separated list of deployment keys
(`rallar-table`, `relic-hunters-v1`) before rebuilding. Unset it and rebuild
to restore the links. Arena does not probe the destination while browsing.

Run `npm --workspace rallar-arena run test:browser` with Playwright Chromium
or set `CHROMIUM_EXECUTABLE_PATH` to a local Chromium binary. The tests
serve independent production builds on ports 5384 and 5484 and intercept
external navigation at the approved destinations.

## Follow Relic Hunters tournaments

The default build links to Relic Hunters. Enable `ARENA_RELIC_TOURNAMENTS=true`
at build time only after the game server supports the signed-in showcase
view and permits Arena's HTTP and WebSocket origin. Rebuild without the
flag to disable reads. Disabling the Relic destination also removes the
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
