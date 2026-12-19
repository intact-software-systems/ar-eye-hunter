# ALM tab signal and upgrade rehearsal (C1, G5)

Status: evidence phase. Branched from `main` `c3bc711240` on 2026-12-19. The pull request is the delivery record.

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
3. **The tab-to-tab case: a newer tab reclaims the database under an open session.** Evidence test
   `packages/tests/shared-web/al-runtime/browser-al-reclaim-under-open-session.test.ts` (happy-dom, fake IndexedDB, a
   connected WS owner of this build; another document reclaims with a newer schema id). Recorded on `main`
   `c3bc711240`:
   - before the reclaim a durable send answers `{ kind: 'admitted', durable: true }`;
   - after it the next durable send's promise rejects with `ALStorageSchemaMismatchError` instead of answering a
     verdict; the inbound store's readiness rejects with the same error;
   - the work loop logs `ALM work batch failed ALStorageSchemaMismatchError` on each batch;
   - the `storage` port states nothing after the reclaim (no `health`, no `reset`), and nothing tells the page to
     reload. The cause: `toALStorageUnavailable` does not map `ALStorageSchemaMismatchError`
     (`al-storage-unavailable.ts:44-52`), so `ALStorageReadiness.recordStorageFailure` rethrows it
     (`al-storage-readiness.ts:111-118`).
4. **G5, the rehearsal.** Not run (`docs/rallar-alm-upgrade-rule.md`, "The rehearsal", empty table). The signal can be
   seen in a rehearsal only when the _previous_ build already has C1-b, so the rehearsal follows C1-b on `main`.

## Questions for the maintainer (sent 2026-12-19, not answered)

C1-Q2 and C1-Q3, named in #1144's follow-up, have no record of wording or answer, so they are asked fresh:

- Q1. Which server build counts as a change: later-committed and different (recommended), any difference, or a change
  since the page's first sample.
- Q2. What the page does: a public signal the app acts on (recommended), a platform reload, or a signal plus refused
  sends.
- Q3. How a page knows its own build: a build-time define of `RALLAR_BUILD_ID` and
  `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS` (recommended), a fetched `build.json`, or none.
- Q4. A database reclaimed under an open page: a storage failure `superseded` plus the reload signal (recommended), the
  failure value only, or keep it thrown.
- Q5. The rehearsal: local and scripted after C1-b is on `main`, plus a hosted row at the next real deploy
  (recommended); hosted only; or local in this pull request from two cuts of this branch.

Not asked: how long a blocked upgrade waits. The runtime closes its connection on `versionchange`
(`open-indexed-db.ts:151`), and a blocked reclaim is refused at once and retried (C2, ruled).
