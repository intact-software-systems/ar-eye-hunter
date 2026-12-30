# Rallar Arena — find apps, discover games and follow tournaments

Arena is the entry point for finding Rallar apps, playing games and following competitions. A visitor can explore games without an account. A signed-in visitor
can follow a published competition in an authorized game and workspace. The
game handles admission and gameplay. Game Night organizes the evening.

## First release exercise

On a phone, browse Checkers and Relic Hunters. Open Checkers in Table and use
Back to return to the same filter and scroll position. Sign in to see the
published Relic Hunters tournaments for one supported workspace. Find an active
bracket, check which match is actually playing and open its preview in the game.
Choosing Watch there should use a spectator place only. Return to Arena and see
the accepted result. A private Game Night running alongside it stays invisible.

The first two phases deliver discovery and tournament previews. Phase 3 adds
the spectator journey. Relic Hunters is the proposed first competition because
it already uses the [tournament panel](../../apps/relic-hunters-v1/src/game/hud/relic-side-panel.tsx)
and [Watch controls](../../apps/relic-hunters-v1/src/game/hud/relic-lobby.tsx).
Checkers demonstrates why visitors need to distinguish a game from its parent app.

## Boundaries with Game Night and the games

The [shared Game Night proposal](https://github.com/intact-software-systems/ar-eye-hunter/pull/1508)
defines the audience choices and mixed-visibility exercise for live discovery.
The [Cards proposal](https://github.com/intact-software-systems/ar-eye-hunter/pull/1520)
owns Hearts and its private views. [Rallar Party](https://github.com/intact-software-systems/ar-eye-hunter/pull/1521)
owns Trivia and its reveal. Label the game **Trivia** under **Rallar Party**.
Reserve **Parties** for approved group offers. Keep the account roster in the existing
[party feature](../../packages/shared-web/browser/parties/rallar-party.ts).
The showcase and Relic Hunters pilot can proceed independently.

| Arena surface              | Source of truth                                                                                                           | What Arena does                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Game showcase              | Each game owns its description and supported entry points. Game Night phase 3 uses the same application and activity key. | Present safe descriptions, filter and navigate. Keep live status out of static metadata.              |
| Party and evening listings | Rallar enforces the audience selected through Game Night or the owning game.                                              | Show approved opportunities and link to the owner. Never claim an offer or acquire a host credential. |
| Live matches               | The owning game verifies spectators and produces safe views.                                                              | Link to the game's Watch flow. A preview never opens a socket as a participant.                       |
| Tournaments                | Rallar tournaments own publication, bracket changes and accepted results.                                                 | Display permitted progress. Never derive a bracket from game scores or evening points.                |
| TV                         | Games authorize exhibitions. Game Night owns private paired displays.                                                     | Compose only approved exhibitions. Never accept a paired screen grant as permission to broadcast.     |

Arena owns two views in one build. **Apps** lists approved landing pages,
including non-game apps. **Games** adds game keys and supported actions.
Both read the same owner-approved destinations. The public directory
provides no viewer credentials, invitations or live data.
Keep even opted-in aliases and public brackets out of crawlable pages,
social previews and build outputs.

Arena phase 1 can use game descriptions without live sessions. Cards and
Party each prove standalone play in phases 1–3. Their respective phase 5
listings can enter Arena phase 4 independently. Apply Arena phase 3 for
Watch and phase 5 for exhibitions. Neither game's phase 4 event launch
grants Arena access. Arena never relays player credentials.

## What appears in Discover

Show **Games** for published descriptions such as Checkers. Keep live sessions
under **Parties**, **Games in progress** and **Tournaments**. A game description
remains available when every session is private. Offer a **Players** filter
only for people who choose to be found for the selected activity. No global
people index or presence search is needed.

| Source choice              | What an eligible signed-in visitor sees                                        | Action                                                                 |
| -------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Private                    | No entry, count, suggestion or preview.                                        | Open the invitation in the owning app.                                 |
| Unlisted                   | No discovery entry. A supported direct link retains the source's access rules. | Hand the link to the source without adding it to discovery.            |
| Public party or Game Night | An approved activity label and availability, without the roster.               | Ask to join through the host's supported admission flow.               |
| Public game session        | Approved game, status and seat availability.                                   | Open the game. Offer Watch only with separate spectator authorization. |
| Public tournament          | Approved title, progress, schedule and permitted results.                      | Open a safe preview. The game handles registration.                    |

Public here means eligible viewers in the published game and workspace.
Show that audience in the UI. A signed-out visitor still sees the game
showcase. An account's access to a private party, personal history or nearby
advertisement never makes it eligible for Discover.

**Player choice.** A player who chooses **Show me in Discover** can appear
under an approved public alias for this listing only. Turning it off removes
the alias, player search result and activity association. Others may remain
visible. Show anonymous positions where the source permits them. Never infer
a name from a title, organizer ID, friend presence, roster, result or URL.
Do not expose an undiscoverable participant through small-group filters,
counts, notifications, analytics or cached previews.

**Source requirement.** Apply audience and identity decisions before delivery,
including search suggestions, aggregate counts and live updates. Do not load
a private record and hide fields in React. If the source cannot provide safe
fields, omit the listing or link to the game's general landing page. The
owning Rallar feature closes that gap once for all consumers. Arena does not
maintain a parallel permissions service, roster, directory or results store.

Follow [AGENTS.md](../../AGENTS.md), the [repository standard](../../.agents/skills/rallar-code-writing/references/repo-code-style.md)
and [product boundaries](../../docs/product.md). Trace each requirement through
the current owner and tests before implementing it. Drop work already covered.
For a gap, identify the missing behavior and consumer, then extend the narrowest
existing owner. Keep calculations pure, effects explicit and dependencies visible.
Apps consume packages directly. Avoid app-to-app imports, duplicate SDKs, new
registries, pass-through facades and copied renderers.

No code, data or protocol migration is in scope. Delete verified unused private
paths, imports and redundant tests in each affected change while preserving
independent behavior coverage. Check consumers first. Raise incompatible public
contract changes separately. Review every touched file, including support files
changed during cleanup, without expanding into unrelated code.

## Implementation order and parallel work

Follow the [shared foundation order](./rallar-game-foundation.md#phase-3--integrate-independent-consumers).
The foundation (#1560) lands first and owns reusable UI, middleware,
discovery contracts, API startup and deployment checks. Keep physical-device
validation deferred.

Consume the foundation’s catalogue readers, tournament projections and
party offer resource. Keep the directory, presentation, withdrawal controls
and spectator handoff in Arena. Party offers remain development-only.

Arena lands fifth, after Party (#1521). Static browsing can proceed in
parallel with Game Night (#1508), Cards (#1520) and Party. Verify each
approved projection against its owning game before listing it.

- **Waves 1–3.** Build Apps and Games in parallel in phase 1. Agree on Table and Relic
  Hunters metadata once at the apps. Build browsing independently. Use
  Relic Hunters for phase 2 scoped previews, then phase 3 Watch. Neither
  needs Cards, Party or the independent Game Night host.
- **Wave 4.** Start phase 4 with AR Eye Hunter. Add Hearts and Trivia
  separately as Cards 5 and Party 5 deliver approved views after standalone
  play. Each game supplies its projection while Arena builds its presentation.
  Run the Game Night mixed-visibility exercise once together, checking each
  available source before enabling it. Event integration grants no Watch access.
- **Waves 5–6.** Start phase 5 with one source that has spectator support
  and separate exhibition approval. Phase 6 needs authorized history and
  revocation. Phase 7 can start with local favorites once game identities
  are stable, independently of TV or replay.

## Phase 1 — Browse applications and games

Build the static app directory at `/apps/` alongside Games at `/`. Use the
existing deployment matrix to check each approved destination. Exclude
Arena itself, operator tools and deployments pending navigation approval.
Report unclassified targets without publishing them. Generate script-free
links and `/catalog.json` from the same inventory. Add local text search,
Play and Create filters, reset, Back, copy and QR sharing. Never forward
query strings, room invitations or a visitor's current URL.

Deploy both views in the Arena Worker. A launch suspension removes the
app link and sharing options while keeping game descriptions. Withdrawal
removes the listing, game and artwork from the next build. Check restoration
after owner approval and keep exclusions in force during rollback.

1. Build a separately deployable React and Vite SPA under `apps/rallar-arena`
   using the repository's [browser startup example](../../examples/browser-startup-room/README.md).
   Keep routes, filters and focus restoration local. Render the static
   showcase independently of API availability. For live features use
   `rallar.setup` once at runtime boot and `rallar.start` after login.
2. Start with Table and Relic Hunters. Inspect [Table's catalogue](../../apps/rallar-table/src/catalogue.ts)
   for the published fields. It also imports game code. Consume an existing
   public description if available. Otherwise have the game expose a small
   build output derived from its own catalogue, with only the stable game key,
   title, description, approved artwork and supported launch destination.
   Use the game landing page for single-title apps. Never maintain a second
   handwritten game list or load game bundles to render cards.
3. Resolve destinations against trusted deployment configuration. Offer a
   game-specific link only when the destination supports it. Otherwise label
   the action **Open Table** and let the visitor choose Checkers there.
   Keep filters in the Arena URL. Never pass credentials or accept arbitrary
   redirect targets. Show unavailable games honestly and omit unsupported actions.
4. Check that keyboard and touch users can browse, filter, open and return.
   Show a useful empty state when no games match. When nothing is live, keep
   the game catalogue visible without fabricated counts or live badges.

**Acceptance**

Build Arena and affected game workspaces independently. Use Playwright with
visible controls on phone and desktop. Confirm the destination, restored focus,
blocked untrusted links, missing artwork and unavailable-source behavior.
Inspect requests to prove anonymous browsing makes no private directory reads,
joins no room and downloads no gameplay bundle. Follow Apps with scripts off, open each approved root and return.
Compare HTML and JSON. Check filtered results, clipboard text and decoded QR
contents. Verify one entry per app even when an app offers multiple games.
Test an unavailable game and an owner withdrawal on both routes. Keep
physical camera and device qualification deferred.

## Phase 2 — Follow a published tournament

1. Begin with one approved Relic Hunters scope. Verify the signed-in session
   may read that exact application and workspace through the existing SDK.
   If access is unavailable, offer the game's tournament page. Never switch
   the active application behind the visitor's back or substitute an admin read.
2. Start from [RallarTournamentCatalog](../../packages/shared-web/browser/tournaments/rallar-tournament-catalog.ts)
   and its [catalogue contract](../../packages/shared/api/tournaments/tournament-catalog.ts).
   The signed-in public view carries an organizer principal ID. The
   [bracket](../../packages/shared/api/tournaments/tournament-types.ts) includes
   entrant and match identities. Neither response is safe to forward unchanged.
   Verify that the existing tournament owner's publication read returns
   only permitted fields before enabling this source. Use its pagination,
   invalidations, stale state and cancellation. Keep the personal view and
   [account controls](../../packages/shared-react/tournament-catalog-panel.tsx)
   in their authorized context.
3. Use the [tournament owner](../../packages/shared-web/browser/tournaments/rallar-tournament.ts)
   for an approved preview. Show registration, active, complete and cancelled
   states. Label a match **Live** only while its current status is playing.
   An active tournament can be between rounds. Show scheduled times in the
   viewer's time zone and accepted results without recalculation.
4. Use [tournament links](../../packages/shared-web/browser/tournaments/tournament-link.ts)
   only for destinations that enforce the chosen audience. Keep registration,
   check-in and entry explicit. Clear withdrawn listings and identities from
   every surface on invalidation. On logout, lost access, stale authorization
   or account change, clear affected views and ignore late responses. Recheck
   before restoring content on reconnect or browser Back.

**Acceptance**

Exercise [catalogue recovery](../../packages/tests/shared-web/tournaments/rallar-tournament-catalog.test.ts),
[link scope](../../packages/tests/shared-web/tournaments/tournament-link.test.ts)
and [publication filtering](../../packages/tests/shared-server/rallar-system/tournaments/tournament-catalog-reader.test.ts).
Drive a real published bracket from registration through a scheduled match,
play and completion in a second browser. Verify Arena updates after reconnect.
Test public, unlisted and private brackets with an outsider and an invitee.
Inspect response bodies as well as rendered names. Withdraw one alias, unlist
mid-view and switch accounts during a pending read. No stale details or actions
survive. A saved URL cannot bypass private access. Opening a preview creates
no entrant or room membership.

## Phase 3 — Watch through the owning game

Use [RallarRoomDirectory](../../packages/shared-web/browser/rooms/directory/rallar-room-directory.ts)
only for approved room listings. Use the existing
[spectator capacity and role rules](../../packages/shared/api/group-spectating.ts)
at the game boundary. Arena must not infer access by counting players or
treat a spare player seat as a spectator place. An ordinary directory entry is
insufficient for Arena publication. A listed room, an active tournament and
permission to broadcast are three separate facts. Require an explicitly
permitted spectator destination before offering Watch. For room spectators, open the game's own
view through [room entry](../../packages/shared-web/browser/rooms/entry/rallar-room-entry.ts).
If direct Watch is unavailable, offer an authorized tournament preview or
the game landing page. Do not invent a match URL.
Keep previews free of spectator presence. Never auto-join on hover or refresh.

**Acceptance**

A full player roster with spare spectator capacity can still admit a watcher.
Refusal preserves the current role. A revoked watcher loses the view. Watching
cannot issue gameplay commands or occupy a player seat. Test expiry, bans and
a room closing between discovery and entry. Private and unlisted rooms never
appear in discovery, including after navigating Back.

## Phase 4 — Add independent game sources

Validate a second tournament source with AR Eye Hunter. Add Cards, Party
and Game Night only for capabilities they explicitly publish. For a party or event,
use only the host-approved offer from the owning feature. Never enumerate
private parties or treat matchmaking and Nearby as publication. Preserve full application,
workspace and resource references. Keep each source's cursor, authorization
and freshness separate. Use existing scoped reads where supported. If one
session cannot read multiple scopes, offer explicit source selection or link
to the destination. Treat any broader publication requirement as a distinct
platform decision. Never enumerate workspaces or aggregate private room views.

**Acceptance**

For each ready source use the outsider browser in Game Night's mixed-visibility exercise. The
public party and Relic Hunters bracket can appear alongside the static
Hearts description. The private Hearts session, roster and hidden player
must be absent from payloads, suggestions and results. Withdraw the party
alias and then the listing. Verify search and previews clear while the
bracket remains. Identical tournament IDs in two scopes remain distinct.
One offline source cannot hide another source's results.

In the local pilot, Watch and Arena TV are independently authorized
broadcasts of the owning game's redacted view. Neither grants room
membership or uses private spectator capacity. A private invitation
cannot authorize a broadcast. Each player needs a distinct authenticated
account with an active scoped principal and must consent for this match.
Only the host may publish after everyone agrees. Aliases are optional.
Private play remains anonymous and Game Night courts stay private.

For a separate public Hearts session, test listing with Watch disabled,
then explicitly authorize read-only viewing through Cards. Check that discovery
creates no seat or membership. Repeat when Trivia is available. A public group
offer must reveal no private quiz, even through counts or previews.
Keep four-player Hearts and six-player Trivia out of tournament registration.
The existing [tournament binding](../../packages/shared/api/tournaments/tournament-types.ts)
uses two entrants. Returning to an evening remains a Game Night action.

## Phase 5 — Present Arena TV

Begin with one separately approved exhibition. Add multiple views only after proving
that each game supports safe embedding and bounded rendering cost. Use the
game-owned presentation or a link to it. Keep private paired displays in
Game Night and standalone spectator sessions in their games. Clear each tile on loss of permission, rotation or expiry.

**Acceptance**

If Hearts is included, use only the separately approved trick and scores.
Inspect the network for hands, pass selections and private result identities.
For Trivia, reconnect before and after reveal. Only the game can publish
the correct option after scoring. No individual answers or future prompts
reach the exhibition. Revoke one source while another is playing on a TV. Its tile clears, the other
continues and no hidden fields reach the screen client. Verify remote or keyboard
navigation, reconnect and bounded subscriptions when rotating views.

## Phase 6 — Offer authorized replays

Start with one game that already retains enough approved public history.
The game owns reconstruction and redaction. Require separate replay consent
and recheck publication and player choices before every playback. Keep
Hearts and Trivia replays disabled without a safe source. A checkpoint or transport log
alone does not establish replay availability. Defer recording until retention,
consent, deletion and revocation have an approved owner.

**Acceptance**

A replay reproduces the accepted outcome without private information. Missing
history disables replay. Withdrawing publication invalidates previously shared
links and removes the item from discovery.

## Phase 7 — Personalize discovery

Begin with saved games on this browser using existing Rallar Data capabilities.
Keep anonymous and signed-in choices separate. Evaluate existing friends and
notification features before offering opt-in follows or reminders. A favorite
never grants access or publishes someone else's activity.

**Acceptance**

Switch accounts and revoke notification consent. Saved choices remain isolated,
alerts stop and old links recheck current access. Discovery still works without
a profile. Following someone cannot override their withdrawal or a block.

## Delivery and rollback

Keep only the first two increments concrete. Reassess later phases against
the working SPAs and Game Night before starting them. Run focused package
tests, affected workspace typechecks and builds, visible browser journeys and
repository checks for each change. Route any future durable mutations through
AppInbox and test the relevant API boundaries.

Enable sources individually. If a listing leaks private data, disable that
source, revoke access and clear affected views. On a launch failure, suppress
the action and retain the safe catalogue. Verify both games and Game Night
remain usable with Arena offline. Record accepted architectural decisions in
the [decision record](../../docs/decisions/README.md). Remove this plan when
the work is complete.
