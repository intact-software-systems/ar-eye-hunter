# ALM tab signal and upgrade rehearsal (C1, G5)

Status: rulings in (D1116); slices 1 to 4 built, slice 5 next. Branched from `main` `c3bc711240` on 2026-12-19. The pull request is the delivery record.

## What the readiness plan asks

From `plans/active/alm-v1-production-readiness.md`, section 5.5, row C1 (Blocker): "A 1.0 needs the rule written
down for an application developer, a signal that tells an open tab to reload, and one rehearsal against the previous
build (G5)." Decision 5, ruled 2026-11-27: "no freeze, and a written upgrade rule: web and API deploy together, an
open tab is told to reload, the limits page lists what a skew costs, an unreadable browser store is reclaimed, and the
rule is rehearsed once (C1, C2, G5)." Section 5.4, row G5 (Should): "No upgrade window was run against a previous
build" (D733: "the upgrade windows of `copyCarriers` and `al.control.nack.v5` against a running previous build" were
not shown). Exit criterion 7: "There is an upgrade rule. Written, signalled to an open tab, and rehearsed once against
the previous build." Queue item 8 holds the work.

`docs/rallar-alm-upgrade-rule.md` states rule 3 ("An open tab is told to reload ... Not built") and rule 6 ("The rule
is rehearsed once ... Not run").

## What is already met (not rebuilt)

- The written rule (#1001) and the skew costs on the limits page.
- The reclaim (C2, #1146, #1197): a page's first open of a database of another schema empties it; a document that
  opened it before refuses it with `ALStorageSchemaMismatchError` and keeps it.
- The browser fact under the signal: in a real browser a reclaim by a second page delivers one `versionchange` to the
  page holding the database open, which closes its connection, and that page's next open refuses
  (`browser-al-schema-reclaim-two-tabs.spec.ts`, "a second page reclaims a database the first page holds open under
  the old schema").

- The server half of the signal (slice C1-a, #1144, ruled C1-Q1 2026-12-09, "Build on the clock answer
  (Recommended)"): `GET /api/time` and the socket clock reply state `build: { id, committedAtEpochMs } | null`
  (`ServerTimeResponse` in `packages/shared/api/api-config.ts:36-41`; `config-route.ts:77`, `ws-routes.ts:238`); each
  Hetzner API replica unit is started with `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`.
  `docs/rallar-alm-upgrade-rule.md`, "Telling an open tab to reload", still says "The API states no build id or
  version" and cites `/api/config`: stale since #1144.

## What remains (evidence, 2026-12-19)

1. **C1-b, the page reads the server's build.** The browser's clock decoder reads only `serverPeerId` and
   `serverNowEpochMs` (`readServerClockEpoch`, `api-config.ts:43-53`, called by `read-server-clock-sample.ts:51` and
   `read-socket-clock-sample.ts:37`), so a page never sees `build`. #1144's follow-up: "C1-b: the browser reads `build`
   and reloads a page whose build is older (C1-Q2)."
2. **C1-c, the page knows its own build.** No browser code carries a build id: no `vite.config.ts` of the six apps
   defines one, nothing under `packages/shared-web/browser` reads one, and neither `rallar-public-spa-env.sh` nor
   `deploy.yml` passes one. Without it a page cannot compare. #1144's follow-up: "C1-c: the Cloudflare SPA build
   (`deploy.yml`, `rallar-public-spa-env.sh`) states the page's own build."
3. **The tab-to-tab case: a newer tab reclaims the database under an open session.** Built in slice 3 (Q4). Evidence
   test `packages/tests/shared-web/al-runtime/browser-al-reclaim-under-open-session.test.ts` (happy-dom, fake
   IndexedDB, a connected WS owner of this build; another document reclaims with a newer schema id):
   - before the reclaim a durable send answers `{ kind: 'admitted', durable: true }`;
   - after it the next durable send answers `storage-unavailable` with cause `superseded`, and both stores state
     `health` `failing` with that cause; no work batch fails;
   - `ALStorageSchemaMismatchError` is an `ALStorageUnavailableError` with cause `superseded`
     (`open-indexed-db-admission-database.ts`), and the document refuses every later open with it, a reclaim back by
     a page of its own build included;
   - `pageReload` signals `storage-reclaimed` once per page build in a tab (`browser-page-reload.ts`), from the
     storage port of each connect and of each ended session's purge (`toPageDiagnosticsPorts` in
     `browser-transport-runtime.ts`);
   - a store already failing for another cause states `superseded` too: health states a change of cause while
     failing (`al-storage-health.ts`);
   - an idle page is signalled only at its next use of storage: nothing reopens the database after `versionchange`
     (stated in `docs/rallar-alm-upgrade-rule.md`).
4. **G5, the rehearsal.** Not run (`docs/rallar-alm-upgrade-rule.md`, "The rehearsal", empty table). The signal can be
   seen in a rehearsal only when the _previous_ build already has C1-b, so the rehearsal follows C1-b on `main`.

## Rulings (D1116, 2026-12-19)

C1-Q2 and C1-Q3, named in #1144's follow-up, have no record of wording or answer, so they were asked fresh. Each
question was asked on its own; the full drafted options and costs are in D1116.

- Q1, which server build counts: "Server build is newer (Recommended)". A server build different from the page's and
  committed later; `null` on either side never signals.
- Q2, what happens: "Signal the app (Recommended)". A signal on a public port, once per server build; the app decides
  when to reload; messaging keeps running; the platform's own apps reload on it at a safe point.
- Q3, the page's own build: "Baked in at build time (Recommended)". A Vite define of `RALLAR_BUILD_ID` and
  `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS` in all six apps and both deploy paths; a local build bakes in nothing.
- Q4, a database reclaimed under an open page: "Storage failure plus reload signal (Recommended)". Storage failure
  cause `superseded` on the `storage` port, and the same reload signal with reason `storage-reclaimed`.
- Q5, the rehearsal: "Local script after merge, then hosted row (Recommended)". Not built in #1205.
- Q6, when the platform's own apps reload: "Reload at the next safe point; agents never (Recommended)". Each game and
  the operator page reload at their next safe point; black-box agent pages and headless agents never reload by
  themselves and record the signal in their run evidence.

Not asked: how long a blocked upgrade waits. The runtime closes its connection on `versionchange`
(`open-indexed-db.ts:151`), and a blocked reclaim is refused at once and retried (C2, ruled).

## Slices

1. **C1-c, the page's own build.** Each of the six apps' Vite builds defines the build from the two variables;
   `deploy.yml` and the Hetzner SPA build pass them from the checkout; absent, the page states none.
2. **C1-b, read and compare; the signal port.** The browser's clock samples read `build`; the page compares it with its
   own (Q1) and states the signal once per server build on a public port (Q2). The platform's own apps reload on it at a
   safe point. Public API snapshots and bundle-boundary checks.
3. **The storage case.** `ALStorageSchemaMismatchError` at a document that opened the database before is a storage
   failure `superseded` (Q4), stated on the `storage` port, and raises the reload signal with reason
   `storage-reclaimed`. The two evidence tests flip.
4. **The apps' safe-point reload (Q6).** Each game and the black-box operator page subscribe to `rallar.pageReload` and
   reload at their next safe point; black-box agent pages and headless agents record the signal and never reload. One
   safe-point check and one test per app. Built: one shared owner,
   `packages/shared-web/browser/page-reload/page-reload-at-safe-point.ts` (`startPageReloadAtSafePoint`: latches the
   first signal of either reason, reloads once at the first `reloadIfSafe(true)`), started before connect by each app;
   checks `isArenaReloadSafePoint`, `isRelicReloadSafePoint`, `isTownMatchReloadSafePoint`,
   `isWorkshopReloadSafePoint` (Dropworks has no lobby: finished only), `isOperatorReloadSafePoint`; agents record
   `rallar.browser.page_reload.signal` through the runtime's diagnostics (`startBlackBoxRallarPageReloadRecording`).
   Hetzner distributed runs restart their headless workers before each run; external agents and operator-opened agent
   pages have no restarter. Review fixes: a tab whose `sessionStorage` cannot remember a signal is never signalled
   (`browser-page-reload.ts`), so a safe-on-start app does not reload forever onto an old bundle; an agent runtime
   installed after its page was signalled records `state().stale` once; the operator page also waits for no held
   command connection and no finished run on screen; Dropworks reloads where it tells its player to, and starts one
   page reload per page (`workshop-page-reload.ts`); React apps share `usePageReloadAtSafePoint`
   (`packages/shared-react`). Open maintainer questions kept as built: AR Eye's director rule and the finished-screen
   timing.
5. **Documents.** The upgrade rule's rule 3 and "What an application developer does", the API reference, the limits
   page's "Removed by" lines; this plan entry is removed or reduced to the G5 follow-up before the candidate is
   reported.

## Follow-up: G5, the rehearsal (ruled Q5; its own pull request after #1205 merges)

A script runs two local builds against one database: previous = `main` with C1-b, new = a later commit that also bumps
`AL_ADMISSION_SCHEMA_ID`, both started with their own `RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`. It
starts the previous API and SPA, opens pages in Chromium and WebKit (Firefox noted), stops them, starts the new build on
the same ports and database, and records: the open page's reload signal (server build newer), the reclaim when a new
page opens and the old page's `superseded` with `storage-reclaimed`, and what the limits page lists under "Upgrade
skew". The result is a row in the upgrade rule's rehearsal table. Then the maintainer records one row from the next real
Hetzner deploy.
