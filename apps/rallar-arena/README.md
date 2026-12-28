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
