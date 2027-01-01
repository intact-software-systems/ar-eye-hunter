# Rallar ALM Upgrade Rule

This rule covers the ALM wire and stored shapes that a browser page, the API instances and their
stores exchange: envelopes, controls, receipts, the cluster notices between API instances, the
server's queue rows and the browser's IndexedDB rows. It says what may change in a release, how a
release reaches a page that is already open, and what is not built yet. It is written for an
application developer who ships a page on Rallar and for an operator who deploys the platform.

The maintainer ruled on 2026-11-27: "no freeze, and a written upgrade rule: web and API deploy
together, an open tab is told to reload, the limits page lists what a skew costs, an unreadable
browser store is reclaimed, and the rule is rehearsed once". It keeps the standing ruling of
2026-09-08 that ALM migrates nothing and keeps no compatibility window ("no data migration, no
compatibility window"; "no legacy is retained").

## The rule

1. **No wire freeze, no compatibility window.** A change to the wire or to a stored shape may land
   in any release. A release keeps no decoder for a shape it changed, and no row is migrated. What a database
   migration may do is another question: [a migration keeps the build before it working](#a-migration-keeps-the-build-before-it-working). Two
   exceptions stand: the `admittedConnections` field (below), and a stored plan may still name the
   dedup option that [D1388](decisions/alm/d962-onwards.md#d1388) removed. Every page and server writes a message in the
   slim form of its [text on the wire](rallar-api-reference.md#the-text-of-a-message-on-the-wire) (RW31). Builds read it since
   59d6e29a14 (#1611), so no page, API server or game server goes back behind that one; what a page from before it loses is a
   [stated limit](rallar-alm-limits.md#upgrade-skew). The reader of JSON text stays, because heartbeats and some application data are JSON. A
   decoder refuses what it does not know: a stored envelope of another version is refused
   `unsupported`
   ([`al-message-persistence-validation.ts`](../packages/shared/al-contracts/al-message-persistence-validation.ts),
   the `id.v !== AL_MESSAGE_ENVELOPE_VERSION` check), and a cluster notice with a key the receiver
   does not know is dropped
   ([`decodeQueueBoxPubSubMessage`](../packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts),
   its `hasExactKeys` check).
2. **The web app and the API deploy together, as one release.** Both are built from one commit and
   reach users in one step. Today this holds for part of the platform only:
   - The API and the `rallar-black-box` SPA ship together. A push to `main` that changes the
     API's code, or that selects the supported manifests, rolls them out
     ([`hetzner-supported-distributed-manifests.yml`](../.github/workflows/hetzner-supported-distributed-manifests.yml));
     **Deploy Hetzner Controller** does it by hand with a ref. On the api server the rollout builds the SPA, stops every API
     replica, starts every replica from the folder of the new build, and publishes the SPA while they start
     ([`08-rollout-controller.sh`](../scripts/hosted-rallar/controller/08-rollout-controller.sh),
     "Stopping services for publish/start"; steps 4, 8, 9 and 11 of "Controlled Rollout" in the
     [controller README](../scripts/hosted-rallar/controller/README.md#controlled-rollout)). So
     the hosted API has no window in which two API builds run side by side.
   - The Cloudflare web apps (`ar-eye-hunter`, `relic-hunters-v1`, `grumpy-town`, `dropworks`)
     do not ship with the API. **Deploy Web + API** publishes them when the `main` Release Gate
     passes ([`production-deployment.md`](./production-deployment.md), "Repository workflow"),
     while the API rolls out in a workflow and a queue of its own, which does not wait for that
     gate. Between the two, a new page can meet the old API, or an open page the new one.
3. **An open tab is told to reload.** A page that stays open across a deploy runs the old build
   against the new API until it reloads. The platform must tell it to. Built: the signal
   (`rallar.pageReload`), on which the platform's own apps reload at their next safe point, while
   black-box agents record it in their run's evidence and never reload. See
   [Telling an open tab to reload](#telling-an-open-tab-to-reload).
4. **What a skew costs is listed.** Each cost of a page, an API instance or a stored row on another
   build is listed in the limits page under
   [Upgrade skew](./rallar-alm-limits.md#upgrade-skew). This rule does not repeat it.
5. **An unreadable browser store is reclaimed.** A browser store a new build cannot read must not
   stay unusable. Built: a page's first open of a database of another schema empties it and states
   how many records it deleted; see
   [Reclaiming an unreadable browser store](#reclaiming-an-unreadable-browser-store).
6. **The rule is rehearsed once.** Before 1.0, one deploy is run against the previous build and
   its record kept. Done, in two parts (D1116 Q5): a local script, run on 2026-12-21, and a hosted
   row at a real deploy, passed on 2026-12-24; see [The rehearsal](#the-rehearsal). With that row the
   rehearsal is complete and exit criterion 7 closes, as ruled on 2026-12-21 (D1133); D733's `copyCarriers` and `al.control.nack.v5` windows are not rehearsed and
   stay stated limits.

## A migration keeps the build before it working

The maintainer ruled on 2027-01-01 that every database change keeps the version before it working, so that the undo button has a
way back: "Yes, for the database" ([D1519](decisions/alm/d1519.md)). It is about tables and columns. The form of stored messages stays as
rule 1 says, so an undo can still lose messages under way.

- **One release may** add a table, an index, or a column that may be empty or has a default, fill a column it adds, and let text be longer. A new table
  that refers to an existing one is refused, because its rows would stop the build before from deleting there.
- **It may not** remove, rename, make required or rewrite anything, or add a rule, such as a unique index, that rows of the build before can break.
- **A required column** needs a default.
- **To take something away**, first release the code that no longer needs it. When that runs on the server, a later migration may remove it, with the line
  `-- Works with every build since #1234: <why>`, where #1234 is the merged pull request that stopped needing it.
- **If the change is harmless to every older build**, use the same line and name the oldest pull request you can vouch for.

`npm run check:migrations`, a phase of the Governance Gate, judges each migration that is not on `main` yet. Its name must sort after the newest one there. One on `main` is neither
changed nor renamed; a revert may remove it. `undo` uses the same judge: it goes back over
a migration with that line only to a build that holds the named pull request.

## What an application developer does

- **Handle the reload signal.** Start `startDefaultPageReloadAtSafePoint(rallar.pageReload)`
  before `rallar.connect()`, and state the app's safe point with `reloadIfSafe(safe)` at each
  change of the state it reads: the page reloads once, at the first safe point after a signal of
  either reason. A moment the check does not hold, such as a player's step from a result into the
  next match, reloads a signalled page with `reloadIfSignalled()`. Messaging keeps running until then. Reload on the signal, not on `state()`, which
  stays set after a reload onto the same bundle
  ([API reference, Page Reload](./rallar-api-reference.md#page-reload)).
- **Make every handler idempotent.** A reload, a reconnect to a new API build, or a resend after
  a refused frame can deliver a message again. Delivery is at-least-once; see
  [Delivery is at-least-once](./rallar-alm-guide.md#delivery-is-at-least-once).
- **Do not rely on a durable message or a reply surviving a version change.**
  - A durable message waits in the browser's ALM database. A build with another schema id empties
    the whole database at its first open of it, so those rows are deleted unsent; see
    [Reclaiming an unreadable browser store](#reclaiming-an-unreadable-browser-store). A row of
    another envelope version is refused `unsupported` (rule 1).
  - A reply travels over WS only, and its slot lives in the page's memory: "A request that resumes
    after a reload has no handle and no slot"
    ([API reference, Replies](./rallar-api-reference.md#replies), "One reply"). A reply is lost
    by any reload, a version change or not.
  - Keep what must outlive a release in application state that the server owns, and resend the
    intent after the reload.

## What an operator does

- **Deploy the web app and the API from one commit, close together.** On the hosted fleet, a
  `main` push publishes the Cloudflare apps once its Release Gate passes, and rolls the API out by
  itself in another workflow when the API's code changed
  ([`production-deployment.md`](./production-deployment.md), "Human verification", step 3). The
  time between the two is a skew window.
- **Check the rollout.** The rollout runs the role's local and public health checks after the
  start. A failed database check or migration leaves every API replica stopped and writes
  `/etc/rallar/api-v1.store-failure`, which `07-status-controller.sh` shows
  ([controller README](../scripts/hosted-rallar/controller/README.md#controlled-rollout)). Then
  read the ALM counters as the runbook says:
  [Where to read](./rallar-alm-operations-runbook.md#where-to-read).
- **Do not run two API builds side by side for long.** API instances exchange cluster notices
  over PostgreSQL NOTIFY, and an instance drops a notice that carries a key it does not know
  (rule 1). Its sessions then miss the live delivery of those rows until every instance runs the
  same build. The first such change added `droppedSessionIds` to the notice (ruled 2026-11-21; the
  field is in
  [`queue-box-pub-sub-contracts.ts`](../packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts)).
  The hosted rollout stops and starts every replica together, so it has no such window. A
  deployment that replaces instances one at a time does; keep it short. Open: #984 adds one more,
  in its own words: "a process on `main` ignores `live-notice-fragment` parts, so large server
  replies to sessions on it are lost until it is replaced".

## Telling an open tab to reload

Today a page is told when the platform changed under it, and the app decides when to reload
(D1116 Q2):

- The API states its build on every clock answer, since #1144: `GET /api/time` and the socket
  clock reply carry `build`, `{ id, committedAtEpochMs }` or `null` (`ServerTimeResponse` and
  `PlatformBuild` in [`api-config.ts`](../packages/shared/api/api-config.ts), served by
  [`config-route.ts`](../apps/api-v1/src/routes/config-route.ts) and
  [`ws-routes.ts`](../apps/api-v1/src/routes/ws-routes.ts); `ServerTimeResponse` in
  [`api-v1-openapi.yaml`](../apps/api-v1/resources/api-v1-openapi.yaml)). A process states it when
  it is started with `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`, as each Hetzner API
  replica and game server is, and `null` otherwise. `GET /api/config` does not carry it.
- The browser reads it: its clock decoder refuses a clock answer without `build`
  (`decodeServerTimeResponse` in [`api-config.ts`](../packages/shared/api/api-config.ts)), and each
  connect's server clock passes every build it adopts to the page's reload state
  ([`browser-server-clock.ts`](../packages/shared-web/browser/connection/server-clock/browser-server-clock.ts)).
- Each app's Vite build states the same two values in its page's HTML (`getPageBuild` in
  [`page-build.ts`](../packages/shared-web/browser/page-reload/page-build.ts) reads them there), and
  both deploy paths pass them from the checkout. The page's reload state compares the two
  (`computeIsNewerPlatformBuild` in [`api-config.ts`](../packages/shared/api/api-config.ts), D1116
  Q1) and signals `{ reason: 'server-build-newer', pageBuild, serverBuild }` on `rallar.pageReload`
  once per server build in a tab
  ([`browser-page-reload.ts`](../packages/shared-web/browser/page-reload/browser-page-reload.ts);
  [API reference, Page Reload](./rallar-api-reference.md#page-reload)). A client instance record's nullable `appVersion` field
  ([`client-types.ts`](../packages/shared/api/client-types.ts)) is set by no code under
  `packages/shared-web/browser` and read by no ALM path.
- A tab of another build that reclaims the ALM database under an open page closes that page's
  connection (`versionchange`), and the page's next store open refuses with
  `ALStorageSchemaMismatchError`, which is the storage failure `superseded` (D1116 Q4, ruled
  2026-12-19: "Storage failure plus reload signal (Recommended)"). The next durable send answers it
  as any storage failure (`failed` with `storage-unavailable`, or one volatile send where the
  channel asks for it), each store states `health` `failing` with cause `superseded` on the
  `storage` port
  ([`browser-al-reclaim-under-open-session.test.ts`](../packages/tests/shared-web/al-runtime/browser-al-reclaim-under-open-session.test.ts)),
  and `pageReload` signals `{ reason: 'storage-reclaimed', pageBuild }` once per page build in a
  tab, a reload onto the same bundle included, since two builds that keep loading pages reclaim in
  turn at each load (below)
  ([`browser-page-reload.test.ts`](../packages/tests/shared-web/page-reload/browser-page-reload.test.ts),
  [`browser-page-reload-connect.test.ts`](../packages/tests/shared-web/page-reload/browser-page-reload-connect.test.ts)).
- An idle page is not told of a reclaim at once. The reclaim closes its connection
  (`versionchange`), but nothing opens the database again until the page next uses its storage,
  such as for a send or an inbound message; only that open meets the refusal and signals.
- A page learns of any other skew only from what fails, such as a refused frame or a missed
  delivery; the limits page lists those under [Upgrade skew](./rallar-alm-limits.md#upgrade-skew).
- The platform's own apps reload on the signal at their next safe point, through the one shared
  owner ([`page-reload-at-safe-point.ts`](../packages/shared-web/browser/page-reload/page-reload-at-safe-point.ts))
  and one safe-point check each (D1116 Q6, ruled 2026-12-19: "Reload at the next safe point; agents
  never (Recommended)"); the API reference lists each app's check. A room's director reloads too
  between matches (D1116 Q7: "Director reloads too between matches (Recommended)"), and a match's
  result stays on screen until its player leaves it (D1116 Q8: "Reload once the player leaves the
  result (Recommended)"). An AR Eye director holds the room's finished match, so it hands the room
  to a player page that shows it holds that match before it reloads (D1116 Q9: "Hand over first,
  then reload (Recommended)"), by room director succession (D1116 Q10: "Use room director
  succession (Recommended)"); a director alone in its room reloads at once. A director that no
  player answers, or whose successor does not hold the match within 20 s, a series occurrence's
  director (which the server refuses succession), and a director that is not the room's owner or
  admin keep the room and stay on their build. A tournament match has no browser director to hand
  over. The director offers the room again each second until a player answers. Other pages
  replace a director whose session has left the room's presence (its socket closed or its
  presence lease expired), or one still present whose heartbeat has been stale for one heartbeat
  TTL more, counted while their own socket is open, not one whose heartbeat is merely late;
  automatic attempts that fail, on the network too, back off. A player page holding a completed
  match refuses a director snapshot that would take it away, and a page that becomes the director
  asks its players for the room's arena first, for up to 5 s, takes the one at the highest arena
  revision when it is ahead of its own before it publishes, and judges the rematch commands, hits,
  pickups and match starts that reach it meanwhile against that arena once it has published it.
  Black-box agent pages and
  headless agents never reload by themselves: each records the signal in its run's evidence as
  `rallar.browser.page_reload.signal`
  ([runtime diagnostic contract](../packages/shared-test/rallar-bb-test/docs/runtime-diagnostic-contract.md#page-reload-diagnostics))
  and stays on its build until the run ends. A Hetzner distributed run with Hetzner or mixed
  agents restarts its headless workers before its recipe, so each run's headless agents load the
  web build served then: `hetzner-distributed-recipe-runner.yml`, at its agent-readiness stage,
  first stops the worker service with `10-stop-headless-workers.sh` (`systemctl stop`) for
  Hetzner agents, then for both runs `09-start-headless-workers.sh`, which restarts it
  (`systemctl restart`), and only then `14-run-distributed-recipe.sh`. A run with external agents
  restarts none. A worker started with `hetzner-headless-browsers.yml` runs until that workflow is
  dispatched to stop or restart it. Nothing restarts an external agent or a black-box agent page
  an operator opened: its operator reopens it between runs.

**State: built.** The signal and the apps' reload at a safe point.

## Reclaiming an unreadable browser store

Today the browser keeps one ALM IndexedDB database per scope, named
`rallar-al-runtime:<applicationId>:<workspaceId>` with each part URI-encoded
([`toBrowserALRuntimeDbName`](../packages/shared-web/browser/al-runtime/browser-al-runtime-identity.ts)).
The database records its schema identity as the row `AL_ADMISSION_SCHEMA_KEY`
(`__rallar_al_schema__`) holding `AL_ADMISSION_SCHEMA_ID`, today
`rallar-alm-2026-12-lease-order`. From 2026-12-03 the id is bumped only for an index or store
change
([`open-indexed-db-admission-database.ts`](../packages/shared/alm/open-indexed-db-admission-database.ts));
until then this rule named any change of a stored row's shape. A field-level change of a row is
refused per row, not per database: the database opens, and each row of the other shape is refused
by its decoder as a corrupt record. Ruled 2026-12-03: "No bump; amend the rule (Recommended)". The
limits page states the per-row effect under [Upgrade skew](./rallar-alm-limits.md#upgrade-skew).

When a page opens the database (`openIndexedDbAdmissionStorage`):

- An absent database is created with the current schema.
- A database of another schema is reclaimed at this document's first open of it: its stores or
  indexes differ, its schema id differs or is missing, or its identity row does not decode. The
  open empties it and recreates the current stores and identity row in one IndexedDB upgrade
  transaction, at the next version, in place; it does not delete the database and open it again.
  IndexedDB orders that upgrade across every tab of the origin, so two opens that both found the
  mismatch reclaim it once: the second asks for the version the first reached, runs no upgrade and
  opens what it finds. The schema id is a label compared with `!==`, so an older build that meets a
  newer schema id reclaims it as well; a rollback deletes what the newer build stored. Ruled
  2026-12-09: "Empty it, state the count (Recommended)" and "Same rule both ways (Recommended)".
- The reclaim deletes every record of every store in that database, for every session of that
  scope in this browser: durable messages not yet sent, receipts in flight, inbound copies not yet
  released, ordering state and queue rows. It reads none of them: it counts them and deletes them.
  How many of them were unsent messages is not known without decoding them, which the other build's
  rows cannot be.
- A document that has opened the database before refuses it with `ALStorageSchemaMismatchError`
  and keeps it. This is a tab of the other build after the new build reclaimed the database under
  it: its connection closed on `versionchange`, and its next open finds a schema it cannot read. It
  must reload: its stores state the storage failure `superseded`, and `pageReload` signals
  `storage-reclaimed`. Only a first open reclaims, so two builds open side by side cannot empty the database
  in turn on every reopen.
- That guarantee holds per document only. Every newly loaded document of either build reclaims
  again at its first open, a reload that is served the old build included, so two builds that keep
  loading pages empty the database in turn at each load.
- A page's cleanup sweep opens the database of every scope in that browser, so the first sweep
  empties every scope's database of another schema, not only the page's own. The document keeps
  that reclaim for the next connect that opens the database, whose stores report it (below).
- A schema that cannot be read keeps the database: nothing is deleted on a storage failure. An
  identity row whose read failed, and a store schema that cannot be read, fail with
  `ALStorageUnavailableError` carrying the original error as its cause. A connection that has not
  closed when `versionchange` reaches it blocks the upgrade: one that stays open, and, in Chromium
  and WebKit, one that is closing but still finishing a transaction. Firefox reports no `blocked`
  for a closing connection and runs the upgrade once its transaction ends. The open is then
  refused at once as `open-failed`, the abandoned upgrade is aborted when the blocker closes, and
  the next open tries again. A failure inside the upgrade, of a count or of a store's creation,
  aborts it: `open-failed`, and the database as it was.
- The opener's own first handle does not block its reclaim. Its reads of the store schema and of
  the identity row each wait for their transaction to complete, so that handle has none in flight
  when the opener closes it to open the next version; before, WebKit refused every reclaim of an
  only page as `open-failed`. On a database with the current store names, a write that another
  page's closing connection still finishes, on either store, delays the reclaim instead of
  refusing it, since those reads queue behind it. On a database with other store names the opener
  reads no store schema (`readIndexedDbDatabaseMetadata` in
  [`open-indexed-db.ts`](../packages/shared/persistence/open-indexed-db.ts)), and reads the identity
  row only when the admission store is there (`readFoundAdmissionSchemaOrClose`), so only a
  closing write on the admission store delays the reclaim there; a closing write on any other store
  still refuses it as `open-failed` in Chromium and WebKit. The two-page spec
  [`browser-al-schema-reclaim-two-tabs.spec.ts`](../tests/playwright/rallar-black-box/browser-al-schema-reclaim-two-tabs.spec.ts)
  runs in Chromium in CI. Run by hand, WebKit passes every case, and Firefox every case but the
  one that pins Chromium's own `blocked` for a closing connection.
- An open whose reclaim finds that another build's open reclaimed the database first, to the same
  version, is `open-failed` as well. This document has not opened the database yet, so the store's
  readiness tries again at its next call, and that open reclaims it.
- Tests:
  [`browser-al-schema-reclaim.test.ts`](../packages/tests/shared-web/al-runtime/browser-al-schema-reclaim.test.ts)
  ("reclaims a database another build wrote by $reclaimedBy, states the count, reports the reset to
  the connect, and admits a durable send at once": by the connect, by a sweep of its scope before
  it, and by a sweep from another scope before it),
  [`browser-al-runtime-schema-preservation.test.ts`](../packages/tests/shared-web/al-runtime/browser-al-runtime-schema-preservation.test.ts)
  and
  [`browser-al-storage-reset.test.ts`](../packages/tests/shared-web/al-runtime/browser-al-storage-reset.test.ts).
  The [API reference](./rallar-api-reference.md) states the same under "The canonical ALM opener".
- The database of earlier releases, under the older name, is left for the browser to evict (API
  reference, the same section).

What the page sees:

- The reclaiming open reports `reset` on the `storage` diagnostics port, with the event
  `{ dbName, schemaId, reason: 'schema-mismatch', foundSchemaId, deletedRecords }`. `foundSchemaId`
  is the schema id the database held, `null` when none decoded; `deletedRecords` counts the old
  identity row as well. A sweep's reset names the database instead of a store. Each store of the
  connect that ran the reclaim, or of the next connect to open the database after a sweep ran it,
  reports the recovery outcome `storage-reset` with the reason `schema-mismatch`. When the
  connect's own open ran it, that store's reset also reaches the owners that keep memory of its
  rows, and they forget it. A connect after a sweep's reclaim receives no reset: its owners start
  with no memory of the rows, and the recovery outcome is all it states.
- Durable sends are admitted as durable at once, and the inbound runtime starts.
- Before this, the refusal rejected each store's readiness for good. Run on `main` before the
  reclaim was built, the first test above recorded: the durable send's promise rejected with
  `ALStorageSchemaMismatchError` instead of answering a verdict, the inbound store's readiness
  rejected with the same error (also raised as an unhandled rejection), no `storage` event was
  stated, and closing the session raised the error again.

## The `admittedConnections` field: readers first

Rule 1 says a decoder refuses what it does not know, and that a release keeps no compatibility
window. One field is a ruled exception to the second half: it is added across two releases (ruled
2026-12-22 for this field, D1140: "Readers first, two steps (Recommended)"):

1. One release ships the decoders that accept `admittedConnections` as optional, and carries a
   field it reads from the proof into the policy it stores, each entry unchanged for a session its
   dequeue re-check keeps. Nothing produces the field and nothing acts on it.
2. A later release starts producing it, in proofs only and never in an enqueue plan, once every
   running API process is of the first release or later.

Two stored shapes carry the field, each behind a decoder that takes an exact key list: the WS
outbox producer proof
([`decodeWsOutboxProvenance`](../packages/shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts))
and the captured outbound policy
([`decodeALOutboundCapturedPolicy`](../packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts)),
which the sent-message row and the pending admission row both embed and which an API process reads
to send a row another process dequeued. A record with one more key, read by a process whose decoder
does not list it, fails as corrupt (`Persisted AL section has unknown fields`); that is what the
two-step order avoids. Client-state and personal CRDT rows carry it (D1154), so an API process without
the first release's decoders never delivers such a row: it is marked non-retryable. So the producers must
not ship in the release that first carries the readers (#1230), and a rollback past that release loses
the named rows still stored.

Where the order matters: wherever two API builds run against one database. The hosted rollout stops
every replica before it starts the new build (rule 2), so there a process without the decoders
reads a row carrying the field only after a rollback past the first release. A rolling deploy,
which the rehearsal does not run, meets it on the release that starts producing the field.

State: the readers, the client-state and personal CRDT producers and the send-time check are built.
Room rows do not carry the field: the number must first be stored in group presence, which takes the
same two releases (D1154).

## The rehearsal

Ruled 2026-12-19 (D1116 Q5): "Local script after merge, then hosted row (Recommended)", a local
script in its own pull request after #1205, then a hosted observation at the maintainer's next real
deploy. Before 1.0, the rule is rehearsed once: a deploy of the new build over a running previous
build, with a page of the previous build open, checking what the limits page lists under
[Upgrade skew](./rallar-alm-limits.md#upgrade-skew), that the open tab is told to reload, and that
an unreadable browser store is reclaimed. ALM 1.0 requires it: "There is an upgrade rule. Written,
signalled to an open tab, and rehearsed once against the previous build."

The local script is
[`run-alm-upgrade-rehearsal.mts`](../tests/playwright/alm-upgrade-rehearsal/run-alm-upgrade-rehearsal.mts)
(`DATABASE_URL=<a PostgreSQL server> npm run rehearse:alm-upgrade -- --previous=<checkout> --new=<checkout>`,
Chromium, WebKit and Firefox by default). It takes two checkouts: the previous build, a `main` commit whose
SPA states its page build in its HTML (`createPageBuildPlugin`), and the new build, a later commit on top of it that changes `AL_ADMISSION_SCHEMA_ID`,
made for the rehearsal and never merged. It runs them against one fresh PostgreSQL database on the
same two loopback ports:

1. It builds each checkout's `rallar-black-box` SPA with `vite build` and that build's
   `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`, and starts the previous API with the
   same two values and its SPA with `vite preview`.
2. In each browser engine it opens two tabs of the previous SPA, each in its own browser context and
   logged in as its own new user. Each tab runs the build's browser runtime, bundled from that
   build's checkout, because the SPA's bundle exposes no handle to its facade, and reads the page
   build from the SPA's own HTML. The SPA's own app stays mounted in the tab with its own facade, which no one logs
   in, so its reload at a safe point is not exercised. Each tab creates a room and makes one
   `local-outbox` room send.
3. The deploy: it stops the SPA and the API (`SIGTERM`, the API's ordered stop), then runs the new
   build's migrations (none differs in either pair run) and starts the new
   API and SPA on the same ports and database, as the hosted rollout stops every replica and starts
   them on one checkout.
4. It waits for each open tab's `server-build-newer` signal, and makes one more durable send from it.
5. In each tab's context it opens a new tab of the new SPA, which joins the old tab's room: in one
   context as another new user, in the other on the session the origin already stores, the old
   tab's own. Each new tab makes one durable send.
6. Each old tab makes one more durable send, and the script waits for its `storage-reclaimed`
   signal.

It writes the record as JSON and holds it to eight checks
([`compute-alm-upgrade-rehearsal-checks.ts`](../tests/playwright/alm-upgrade-rehearsal/compute-alm-upgrade-rehearsal-checks.ts)),
and prints one line per check. Seven restate this rule or #1070; `tabs-present` checks that the record
holds one tab per engine and variant.

Run four times on 2026-12-21 in Playwright's builds of Chromium, WebKit and Firefox; each run holds
six tabs open across the deploy (three engines, two contexts) and opens six new ones:

- Twice with the script at `47fd6abd51`, a minute apart, on the one-constant pair: `595cec6b41`
  and `2fe3e30b96`, that commit with `AL_ADMISSION_SCHEMA_ID` changed. All seven checks that script
  had passed in each run.
- Once with the final script (#1221's head) on the same pair, and once on the real pair: `84b353ee88`
  (#1205's merge) and `bc0aab0bae`, `main` `7463ca0023` with `AL_ADMISSION_SCHEMA_ID` changed. The
  real pair also carries #1195's, #1217's and #1218's changes (379 files), ordered conversation rows
  among them, with no migration. All eight checks passed in each run.

The new builds were made for the rehearsal, local and never merged. Measured, on one local machine:

- The deploy, from the stop until the new SPA answered, took 778 ms in each of the first two runs,
  and 2,018 ms and 1,672 ms in the final runs, which also run the new build's migrations.
- Every open tab signalled `server-build-newer` once, naming the previous build as its own and the
  new one as the server's, without a reload: 7.4 s to 13.9 s after the new build answered in the
  first runs, 6.1 s to 12.7 s and 8.1 s to 13.0 s in the final runs. Its next durable send was
  acknowledged (39 ms to 82 ms in the final runs).
- Every new tab's first open reclaimed the database: `reset` with reason `schema-mismatch`, the
  previous schema id found and 17 records deleted. Its durable send was acknowledged.
- An old tab whose new tab logged in as another user: its next durable send failed
  `storage-unavailable` with cause `superseded`, a store stated `health` `failing` with cause
  `superseded`, and it signalled `storage-reclaimed` once. After the new tab's login the old tab's
  facade named the new tab's session as its own, in every run: a platform session behaviour older
  than #1205 and not caused by the upgrade, in which an open tab follows the login another tab of
  its origin stores without being told. It is taken up in #1222.
- An old tab whose new tab connected on its own session was replaced (#1070): its send was refused
  at the call ("Rallar is not connected"), and it heard no `storage-reclaimed`. It had been signalled
  `server-build-newer` before.
- No tab loaded again after the deploy started. In WebKit each old tab reported one page error (two
  in the final runs) while the API was down, the browser's own refusal of the WS ticket request
  ("Fetch API cannot load ... due to access control checks"); no promise rejection went unhandled
  in any page. Each old tab logged 8 to 97 console errors: refused connections while the API was
  down, and the SPA's own polls of the black-box control server, which the rehearsal does not
  start.

Of the entries under [Upgrade skew](./rallar-alm-limits.md#upgrade-skew), the rehearsal exercises
the signal to an open tab and the reclaim of a browser store of another schema. Every other entry
names a wire or stored-shape change from before the previous build, which neither pair differs in,
so none of those windows ran (D733's `copyCarriers` and `al.control.nack.v5` among them; ruled
2026-12-21 to stay stated limits, D1133). The
one-constant pair isolates the schema change; the real pair shows the same outcome between #1205's
merge and today's `main`. Because the new build changes `AL_ADMISSION_SCHEMA_ID`, the new tab empties
the store first, so a row-field change between the builds never meets a row of the previous shape:
#1195's buffered slot, whose stored `delivery` now also needs `untilMs`, is one, refused per row by
its decoder as this rule states and not exercised here.

A fifth run, on the real pair with no schema change (`--same-schema`: `main` as it deploys today),
shows what the new build does with the previous build's rows, in all three engines. The new tab read
the previous database with no reclaim and no failing health. Every open tab was told
`server-build-newer`, 7.8 s to 13.0 s after the new build answered, and every durable send after the
deploy was acknowledged (47 ms to 76 ms). An old tab whose new tab logged in as another user then
sent as that user: acknowledged in Chromium and WebKit, refused `membership-fenced` in Firefox. That
is #1222's session behaviour, with no reclaim in its way.

Found, and shown at unit level in #1223 (not in a browser): #1195 changed a stored row's shape, an
owned buffered slot's `delivery`, without a schema change. On a page that holds such a slot, every
later copy on that ordered track is refused with no notice until the expiry sweep deletes the slot
after its end, up to the slot's end plus 60 s; then, when a later copy on the track arrives, the app
is told the dropped copies as `gave-up` and the slot's own, delivered message falsely as
`held-message-expired`. The WS carrier answers the server nothing for a refused copy (shown in
#1223). By reading, a Relic round's `round-resolved` copy held behind such a slot is lost, and a
client state-sync event is delayed until the track's next event after the sweep draws a gap NACK.
"Drop it and tell the app" does not cover it. The script writes no buffered slot. Ruled 2026-12-21
(D1134): a review-time check is to catch the next such change, and nothing is done for this one.
The entry is under [Upgrade skew](./rallar-alm-limits.md#upgrade-skew).

What it does not show: the platform's own apps reloading at their safe points (the rehearsal tab
only records the signal); a page of the new build against the API of the previous build, the
window between the Cloudflare publish and the Hetzner rollout; more than one API process, or a
rolling deploy; a rollback; a real network, a CDN, Safari or a phone.

### The hosted row: a checklist

Any real API deploy serves, an automatic one after a merge included. It takes about 15 minutes, most of it waiting.

What the page must be doing was run on 2026-12-23, with two local production builds of `be993c781`, in Chromium on PostgreSQL. A page that
is only signed in reads no server clock and never reloads (0 of 3 runs). A connected page in a visible tab reloads once (3 of 3,
after 9.3 s to 9.4 s; up to about 15 s by reading, since the clock renews every 15 s), and does not when the
new server states the same build (1 run). A hidden tab ends its connection and hears nothing (0 of 6). After an outage of 10 s and of 13 s the page reloaded
by itself 0.8 s and 1.9 s after the API answered (3 of 3 each), after 20 s it still
reloaded (1 run), after 60 s it had given up (0 of 3). The three hosted deploys read that day kept the API away for about 10 s to 13 s.

Run again on 2026-12-24 on `c4a82a6ea` with the live shape: three API processes on PostgreSQL behind Caddy 2.6.2 with the hosted proxy settings, Chromium on
Linux with separate windows, 13 minutes connected, then 11 to 12 s without an API, three runs. The two pages kept visible reloaded by themselves 1.0 to 2.1 s
after the API was back (6 of 6), after 4 or 5 refused attempts. The two pages that another window fully covered lost their connection as they were covered and did
not reload in the 2 minutes watched, uncovered about 7 minutes before the outage or 1 minute after it (0 of 6); one click then reloaded each within 0.5 s (6 of 6).
A covered page said "Connected true" all that time.

**Before**

1. Open `https://api.rallar.intactss.com/api/time` and note `build.id`: the previous build.
2. See that a deploy of a later commit is coming: a waiting or running
   [Run Hetzner Supported Distributed Manifests](https://github.com/intact-software-systems/ar-eye-hunter/actions/workflows/hetzner-supported-distributed-manifests.yml)
   whose "Prepare Hetzner controller" job has not finished. If there is none, dispatch **Deploy Hetzner Controller** with a later `main` commit.
3. Open `https://blackbox.rallar.intactss.com` in a browser window of its own and sign in. Load it fresh, so that it runs the previous build.
   A page opened before the API stops runs the previous build: the rollout stops the API first and publishes the page after.
4. When the "Prepare Hetzner controller" job has started, and not earlier, click **Advanced**, then **RTC Diagnostics**, then **Check Direct Rallar** under
   "Direct Rallar Operations". Wait for "Connected true". In the rollout of 2026-12-24 the API stopped 2 min 45 s after that job's start. "Connected true" is the last
   check's answer: it stays there after the connection has ended, so an earlier check says nothing about now.
5. On a computer, note the page's build. Paste this in the browser's console, with "Disable cache" off:

   ```js
   for (const e of performance.getEntriesByType('resource')) {
       if (e.name.endsWith('.js')) {
           const m = (await (await fetch(e.name, { cache: 'force-cache' })).text()).match(
               /{id:.(\w+).,committedAtEpochMs:([\de.]+)/
           );
           if (m) {
               console.log(m[1], new Date(+m[2]).toISOString());
           }
       }
   }
   ```

   A phone has no console. The previous `build.id` of step 1 then stands for the page's build, because a rollout publishes both from one commit.

6. Stay on the page until it reloads. On a computer, leave its window visible and uncovered, and follow the deploy in another window, not in another tab of the
   same one. On a phone, set the auto-lock to 5 minutes or more beforehand, and open no other app, tab or chat: someone else follows the deploy.
   A page that was hidden once has lost its connection, and looking at it again does not bring it back.

**During.** The API stops at "Stopping services for publish/start" in the job's log. The page should reload by itself within about 15 s of the API's
return: "Connected true" disappears, and the page is still signed in.

**After**

1. Note the time of the reload, `build.id` from `/api/time`, and the page's build, read as in step 5. All three belong in the row below, with the run's link.
2. If the page did not reload within a minute, click **Check Direct Rallar** once. A reload then shows the signal but not that it came by itself:
   write down which of the two happened.

A release that does not change `AL_ADMISSION_SCHEMA_ID` shows the signal and the reload only, not the reclaim.
Not run: an outage between 20 s and 60 s, other browsers than Chromium, a phone under observation, a page that holds a recipe's connection.

| Date       | Previous build                    | New build                                                                      | What was checked                                                                                                              | Result                                                                                                                                                                                                                                                                                                                                                     | Link                                                                                                 |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 2026-12-21 | `main` `595cec6b41` (holds #1205) | `2fe3e30b96`: `595cec6b41` with `AL_ADMISSION_SCHEMA_ID` changed, local        | Local script, one PostgreSQL, Chromium, WebKit and Firefox: the signal, sends across the deploy, the reclaim and `superseded` | 7 of 7 checks passed in each of two runs (script at `47fd6abd51`)                                                                                                                                                                                                                                                                                          | [#1221](https://github.com/intact-software-systems/ar-eye-hunter/pull/1221)                          |
| 2026-12-21 | `main` `595cec6b41` (holds #1205) | `2fe3e30b96`, as above                                                         | The same, with the final script                                                                                               | 8 of 8 checks passed                                                                                                                                                                                                                                                                                                                                       | [#1221](https://github.com/intact-software-systems/ar-eye-hunter/pull/1221)                          |
| 2026-12-21 | `84b353ee88` (#1205's merge)      | `bc0aab0bae`: `main` `7463ca0023` with `AL_ADMISSION_SCHEMA_ID` changed, local | The same, with the final script, across #1195, #1217 and #1218                                                                | 8 of 8 checks passed                                                                                                                                                                                                                                                                                                                                       | [#1221](https://github.com/intact-software-systems/ar-eye-hunter/pull/1221)                          |
| 2026-12-21 | `84b353ee88` (#1205's merge)      | `main` `7463ca0023` as it is, no schema change (`--same-schema`)               | What a deploy of `main` does today: stored rows, sends, health                                                                | 6 of 8; the two reclaim checks fail by design: no reclaim, no failing health, every send after the deploy acknowledged                                                                                                                                                                                                                                     | [#1221](https://github.com/intact-software-systems/ar-eye-hunter/pull/1221)                          |
| 2026-12-24 | `29efe8329b`                      | `c4a82a6eaf` (#1282)                                                           | Hosted, a real deploy with the maintainer's page on a phone: does a connected page reload by itself?                          | Not passed. Connected before 07:34 UTC; API away 07:47:00 to 07:47:10; no reload by about 07:54, then one click on Check Direct Rallar reloaded the page. So the signal and the reload at a connect work live. Very likely, not measured: the page went to the background when the maintainer wrote in a chat on the same phone, which ends its connection | [run 51537037442](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/51537037442) |
| 2026-12-24 | `c4a82a6eaf`                      | `20e0f57c7`                                                                    | The same, the page connected just before the deploy and kept in view                                                          | Passed. API away 08:13:33 to 08:13:42 UTC; the maintainer: "Yes, it reloaded by itself". The moment of the reload was not noted                                                                                                                                                                                                                            | [run 51541869422](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/51541869422) |

## State

| Part                                   | State                                                                                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The rule                               | Written (this document)                                                                             |
| The signal to an open tab              | Built (#1144, #1205); the platform's apps reload                                                    |
| The reclaim of a browser store         | Built; checked across two pages of one real browser                                                 |
| The `admittedConnections` field        | Built for client-state and personal CRDT rows; room rows not built (D1154)                          |
| The rehearsal against a previous build | Complete (D1133): local script run (2026-12-21); a hosted row passed at the second try (2026-12-24) |
