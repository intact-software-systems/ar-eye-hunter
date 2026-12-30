# Shared Rallar game foundation

Give independently deployed games one implementation of common behavior.
Use the existing Rallar packages, API-v1 replicas and deployment pipeline.
There is no new site, service, identity system or data migration.

## Phase 1 — Prove reuse in Table

Use a room-scoped temporary account by default for private games. Table keeps
account invitations available separately. Reuse temporary game entry, guest
grants and the signed-in account restoration path. A private seat cannot
publish a match or save an opponent for later invitations.

Keep participation, court admission, private display grants, scoring and
publication checks with the existing server owners. Share reusable room
controls, recovery and launch helpers through the existing web and React
packages. Replace the corresponding Table implementations in the same
change. Table keeps its rules, referee and game-specific presentation.

Run Table and shared tests. Check that a returning participant keeps their
seat, wrong recipients cannot read a private game and withdrawal revokes
access even when someone has saved a link.

## Phase 2 — Start with no games installed

Use the existing controller and API configuration checks. Only reviewed,
installed adapters can register handlers. With none present, the ordinary
API must still start. Reject explicit missing names. Preserve access checks
and store reservations when a handler is switched off. Keep Worker release
switches independent and disabled until their API checks pass.

Exercise empty, explicit and disabled selections. Repeat after each adapter
lands. Roll back a game by disabling its release and handler before reverting
its integration. Remove consumers before reverting shared interfaces.

## Discovery contracts before app integration

Extend the existing parties, friends, matchmaking and tournament owners.
Use Rallar's authenticated resources, view invalidations and shared React
controls. Keep party offers disabled by default. Allow the opt-in only in
development with strict reads. Recheck membership, blocks and publication
on reads. Verify that a roster change clears the offer and voluntary aliases.
Exercise the controls in Relic and test private tournament filtering before
Arena consumes either projection.

Build the public catalogue from reviewed application metadata and the Web
deployment inventory. Keep one description with each game. Hearts and
Trivia supply static descriptions here so the readers work without any
game runtime. A description grants no launch or discovery rights. Verify
that suspended launches, withdrawn apps and private links stay excluded
from the appropriate views. Static Workers must build without an API target.

## Phase 3 — Integrate independent consumers

Review app changes in parallel against this foundation. Squash into main in
the following order once approved. Before the first squash, retarget all four
app drafts to main. Refresh comparisons after GitHub deletes the shared
branch. Never merge an app into the foundation branch.

1. Shared foundation supplies common UI, middleware and deployment support.
2. Game Night (#1508) owns the evening, Table integration and Checkers adapter.
3. Cards (#1520) owns Hearts, private hands and its adapter. Verify launch and
   return with Game Night.
4. Party (#1521) owns Trivia, private answers, its display and adapter.
   Standalone development can proceed alongside Cards.
5. Arena (#1517) owns discovery and Watch links. Develop static browsing
   independently. Verify approved projections against the integrated games.

Game Night coordinates the mixed-visibility exercise. Games decide access
on every read. Discovery grants no admission. Keep validation on physical
phones, cameras, installed apps and shared displays deferred and separate
from browser evidence.
