# Rallar Arena

Run `npm --workspace rallar-arena run dev` on port 5384. Run
`npm --workspace rallar-arena run build` and serve the contents of
`apps/rallar-arena/dist` at the root of a static host. The production
catalogue works without an API. Game search uses `?q=…` and the selected tournament source uses `?source=…`.

**Games** at `/` and **Apps** at `/apps/` share the Arena Worker. Apps
lists approved roots once, even with scripts disabled. Filters run locally.
Copy and QR share only the public root. The same list feeds `/catalog.json`.
Reconcile [deployment targets](../../scripts/public-apps/read-web-targets.ts)
with [directory exclusions](read-app-catalog.ts) before approving new apps.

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

Set `ARENA_WITHDRAWN_APPS` to comma-separated app keys to remove them
from both views and the JSON catalogue on rebuild. To suspend launches
and sharing while retaining game descriptions, set
`ARENA_UNAVAILABLE_APPS` to a comma-separated list of deployment keys
(`rallar-table`, `relic-hunters-v1`, `ar-eye-hunter-v1`) before rebuilding. Unset it and rebuild
to restore the links. Arena does not probe the destination while browsing.

Run `npm --workspace rallar-arena run test:browser` with Playwright Chromium
or set `CHROMIUM_EXECUTABLE_PATH` to a local Chromium binary. The tests
serve independent production builds on ports 5384 and 5484 and intercept
external navigation at the approved destinations.

## Favorite games

Use a game's star to move it to the top of matching results. Press it again
to remove the favorite. The label above the cards identifies the active list.
With no account active, everyone using this browser profile shares the guest
list. Each signed-in list belongs to one API, application, workspace and
principal. The latest active sign-in takes precedence when multiple game
accounts are open. Signing out restores the previous active list, or the
guest list if none remain. Search never changes the active account.

Rallar Data stores a flag for each favorite catalogue game key in this
browser's IndexedDB. A reload picks up changes from another tab. Clearing
site data removes all lists. This separation prevents mixing preferences in
the UI. Anyone with access to browser storage can still inspect them.
Discovery works even when storage is unavailable.

Only the current catalogue supplies game descriptions and destinations.
A favorite saves no match, invitation, player activity or watch link.
The game verifies access each time a viewer opens an old link. Rallar
Friends covers mutual friendships and invitations. Court alerts require
consent for a specific event. Neither grants permission to follow a player.
Arena requests no notification permission and sends no reminders.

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
Tournament discovery supplies neither private links nor player aliases.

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

## Test party discovery locally

Run `RALLAR_TEST_PARTY_OFFERS=true RELIC_HUNTERS_FULL_STACK=1 npm --workspace rallar-arena run test:browser`
on the same ports. This opts the development server into strict state reads
and enables party controls in the local Relic Hunters and Arena clients.
The production profiles reject this setting.

The leader can publish availability to signed-in players in the same
workspace. A member can then choose a public alias or stay anonymous.
Arena filters the first page of up to 24 published candidates by eligible
aliases. It receives no roster, join link or game details. Changing the roster
or leader clears the offer and its aliases. Publishing again starts with
everyone anonymous. Game invitations and tournament publication are separate.

With Cards, Party and Game Night present in the same checkout, run
`RALLAR_ARENA_PRIVATE_GAMES=1 RALLAR_TEST_PARTY_OFFERS=true RELIC_HUNTERS_FULL_STACK=1 npm --workspace rallar-arena run test:browser`
with ports 5381, 18381, 5282 and 18282 also free. This starts the Game Night
test server with the Cards endgame deal and the local Trivia server.
The same party members use private invitations in separate game tabs.
An independent Arena account checks discovery and retries saved game
addresses without a seat. Invited players finish both games while an
invited screen observes. Keep traces, videos and screenshots disabled
because invitations grant access.

## Check public matches locally

With Cards and Party in the same checkout, run
`RALLAR_ARENA_PUBLIC_GAMES=1 npm --workspace rallar-arena run test:browser`.
The suite starts the game servers and previews on loopback ports 18381,
5381, 18282 and 5282, and Arena on 5384. It registers disposable accounts.
Keep traces, screenshots and video off to protect credentials and invitations.

For a manual preview, use `RALLAR_GAME_PUBLICATION=true` on each game's
local API and `VITE_GAME_PUBLICATION=true` when building its preview.
Set `ARENA_LOCAL_MATCHES=true` for both the Arena build and Vite preview
on 127.0.0.1. Only that preview proxies the two local game APIs. Rebuild
and restart without the flags to disable the pilot. Static deployments
continue to show descriptions.

Sign in separately for each source using an account registered with its
server. A verified account has an authenticated session and an active
principal in the game's workspace. No identity or age check is implied.
Each game lists up to 24 authorized matches. Alias search filters those
results locally. Game search never forwards an alias. Opening Watch or
Arena TV requires the game to verify access again. Both are read-only
broadcasts and take no room seats. Removing an invited watcher revokes
the private invitation. To end public viewing, disable the corresponding
broadcast, hide the listing or withdraw consent.

Before hosting, establish a budget for scanning retained matches and
rechecking authorization under concurrent load. A page of eligible
matches can require several database batches.

## Arena TV

In the local public pilot, choose **Arena TV** on a match whose players
and host have approved an exhibition. Use **Previous** and **Next** or
the left and right arrow keys to move between exhibitions in the current
search. Press Enter on the focused link to open the game in a separate
tab. Sign in there and select **View exhibition**. Close that tab to
return to the selector. Escape closes the selector.

The selector shows one link at a time from the current verified listings.
It opens no background viewers, embeds no games and forwards no credentials.
A hidden, offline or withdrawn listing loses its link. After reconnect,
the game must confirm access again. Another game's approval stays independent.
Each open game tab controls its own read-only presentation and sign-out.
Close it when finished. Moving between links does not close other tabs.

The public matches browser suite checks keyboard rotation, revocation,
the Hearts trick and scores, and Trivia reconnects before and after reveal.

## Replay eligibility

Arena has no replay source yet. Table's private game records and results
do not grant playback. Relic Hunters and AR Eye Hunter publish tournament
decisions, which lack the game history needed to reconstruct play. The
[publication contract](../../packages/shared/api/game-publication.ts)
for Hearts and Trivia grants live Watch and exhibition access separately.
Neither grants replay rights. Arena stores no viewer recordings.

The public matches test requests playback with a working exhibition session
for each game. Both must return 404 and show no replay action. Keep this
boundary until a game can supply redacted history, reproduce the accepted
outcome and check separate replay consent on every read. Missing history
or withdrawal must remove discovery and invalidate saved links. A recording
feature would first need approved retention, deletion and revocation rules.

## Production Worker

The gated web deployment publishes the catalogue at
`https://rallar-arena.intact-software-systems.workers.dev`.
The static build has no API target, local match proxies or live feeds.
It serves Games, Apps and the public JSON catalogue. Missing assets return 404.
Roll back this Worker independently to restore a prior catalogue.
