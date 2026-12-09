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
   in any release. A release keeps no decoder for a shape it changed, and no row is migrated. A
   decoder refuses what it does not know: a stored envelope of another version is refused
   `unsupported`
   ([`al-message-persistence-validation.ts`](../packages/shared/al-contracts/al-message-persistence-validation.ts),
   the `id.v !== AL_MESSAGE_ENVELOPE_VERSION` check), and a cluster notice with a key the receiver
   does not know is dropped
   ([`decodeQueueBoxPubSubMessage`](../packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts),
   its `hasExactKeys` check).
2. **The web app and the API deploy together, as one release.** Both are built from one commit and
   reach users in one step. Today this holds for part of the platform only:
   - The API and the `rallar-black-box` SPA ship together. The **Deploy Hetzner Controller**
     workflow is dispatched by hand with a ref
     ([`deploy-hetzner-controller.yml`](../.github/workflows/deploy-hetzner-controller.yml),
     `on: workflow_dispatch`). On the api server its rollout builds the SPA, stops every API
     replica, publishes the SPA, and starts every replica on the one checkout
     ([`08-rollout-controller.sh`](../scripts/hosted-rallar/controller/08-rollout-controller.sh),
     "Stopping services for publish/start"; steps 4, 6, 7 and 11 of "Controlled Rollout" in the
     [controller README](../scripts/hosted-rallar/controller/README.md#controlled-rollout)). So
     the hosted API has no window in which two API builds run side by side.
   - The Cloudflare web apps (`ar-eye-hunter`, `relic-hunters-v1`, `grumpy-town`, `dropworks`)
     do not ship with the API. **Deploy Web + API** publishes them when the `main` Release Gate
     passes, while the servers roll out only when the Hetzner workflow is dispatched
     ([`production-deployment.md`](./production-deployment.md), "Repository workflow"). Between
     the two, a new page meets the old API.
3. **An open tab is told to reload.** A page that stays open across a deploy runs the old build
   against the new API until it reloads. The platform must tell it to. Not built; see
   [Telling an open tab to reload](#telling-an-open-tab-to-reload).
4. **What a skew costs is listed.** Each cost of a page, an API instance or a stored row on another
   build is listed in the limits page under
   [Upgrade skew](./rallar-alm-limits.md#upgrade-skew). This rule does not repeat it.
5. **An unreadable browser store is reclaimed.** A browser store a new build cannot read must not
   stay unusable. Not built; see
   [Reclaiming an unreadable browser store](#reclaiming-an-unreadable-browser-store).
6. **The rule is rehearsed once.** Before 1.0, one deploy is run against the previous build and
   its record kept. Not run; see [The rehearsal](#the-rehearsal).

## What an application developer does

- **Handle the reload signal once it exists.** Its shape is not designed yet. Until it exists, a
  page has no way to learn that the platform moved under it.
- **Make every handler idempotent.** A reload, a reconnect to a new API build, or a resend after
  a refused frame can deliver a message again. Delivery is at-least-once; see
  [Delivery is at-least-once](./rallar-alm-guide.md#delivery-is-at-least-once).
- **Do not rely on a durable message or a reply surviving a version change.**
  - A durable message waits in the browser's ALM database. A build with a new schema id refuses
    the whole database and keeps it as it is, so its rows are never sent; see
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
  `main` push publishes the Cloudflare apps once its Release Gate passes; dispatch **Deploy Hetzner Controller** with
  that exact commit SHA right after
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

Today nothing tells a page that the platform changed under it:

- The API states no build id or version. `GET /api/config` returns `apiBaseUrl`, `wsBaseUrl`,
  `endpoints`, `serverPeerId`, `clockPeerId` and `rtcReplacedLayoutOverlapMs`, and nothing that
  names a build (`ApiConfigResponse` in [`api-config.ts`](../packages/shared/api/api-config.ts),
  served as is by [`config-route.ts`](../apps/api-v1/src/routes/config-route.ts); `ApiConfig` in
  [`api-v1-openapi.yaml`](../apps/api-v1/resources/api-v1-openapi.yaml)).
- The browser carries no build id. A client instance record has a nullable `appVersion` field
  ([`client-types.ts`](../packages/shared/api/client-types.ts)), but no code under
  `packages/shared-web/browser` sets it, and no ALM path reads it.
- A page learns of a skew only from what fails, such as a refused frame or a missed delivery; the
  limits page lists those under [Upgrade skew](./rallar-alm-limits.md#upgrade-skew).

**State: not built.** The ruling requires that an open tab is told to reload once the platform
under it has changed. How the signal is carried, what it names and what the page does with it are
decided by its own slice.

## Reclaiming an unreadable browser store

Today the browser keeps one ALM IndexedDB database per scope, named
`rallar-al-runtime:<applicationId>:<workspaceId>` with each part URI-encoded
([`toBrowserALRuntimeDbName`](../packages/shared-web/browser/al-runtime/browser-al-runtime-identity.ts)).
The database records its schema identity as the row `AL_ADMISSION_SCHEMA_KEY`
(`__rallar_al_schema__`) holding `AL_ADMISSION_SCHEMA_ID`, today
`rallar-alm-2026-10-roster-fence`. From 2026-12-03 the id is bumped only for an index or store
change
([`open-indexed-db-admission-database.ts`](../packages/shared/alm/open-indexed-db-admission-database.ts));
until then this rule named any change of a stored row's shape. A field-level change of a row is
refused per row, not per database: the database opens, and each row of the other shape is refused
by its decoder as a corrupt record. Ruled 2026-12-03: "No bump; amend the rule (Recommended)". The
limits page states the per-row effect under [Upgrade skew](./rallar-alm-limits.md#upgrade-skew).

When a page opens the database (`openIndexedDbAdmissionStorage`):

- An absent database is created with the current schema.
- A database whose stores, indexes or schema id differ, or whose schema id is missing, is refused
  with `ALStorageSchemaMismatchError`. A schema id that cannot be read or decoded is refused with
  `ALStorageSchemaIdentityError`; one that cannot be read carries the original error as its cause.
  A store schema that cannot be read fails with `ALStorageUnavailableError`, a storage failure.
- A refused database is kept as it is: no row is deleted, the schema is not rewritten, and the
  opener never deletes and recreates it. Tests:
  [`browser-al-runtime-schema-preservation.test.ts`](../packages/tests/shared-web/al-runtime/browser-al-runtime-schema-preservation.test.ts)
  ("refuses %s without deleting live rows or rewriting the database") and
  [`browser-al-storage-reset.test.ts`](../packages/tests/shared-web/al-runtime/browser-al-storage-reset.test.ts)
  ("refuses both concurrent incompatible opens while preserving the existing schema identity").
  The [API reference](./rallar-api-reference.md) states the same under "The canonical ALM opener".
- The database of earlier releases, under the older name, is left for the browser to evict (API
  reference, the same section).

What the page sees:

- The refusal is not a storage failure. `toALStorageUnavailable` maps neither error to a cause,
  so the store's readiness rethrows it without recording it on the store's `health`
  (`recordStorageFailure` in
  [`al-storage-readiness.ts`](../packages/shared/alm/storage/al-storage-readiness.ts)). The
  `storage` diagnostics port receives no event for it; the first test above asserts no event when
  the expiry cleanup meets the refused database.
- The inbound runtime logs `Inbound QueueBox startup failed` with the error to the console
  ([`al-inbound-message-runtime.ts`](../packages/shared/alm/inbound/al-inbound-message-runtime.ts)).
  A durable admission awaits the same readiness, so it rejects with the error
  (`enqueueIfAbsent` in
  [`al-outbound-message-runtime.ts`](../packages/shared/alm/outbound/al-outbound-message-runtime.ts)).
  What the send's handle then reads is not verified.
- Every schema id bump therefore leaves each browser that holds the older database without a
  usable durable store in that scope, until the browser evicts the database.

**State: not built.** The ruling requires that an unreadable browser store is reclaimed. Its code
is its own slice.

## The rehearsal

Not run. Before 1.0, the rule is rehearsed once: a deploy of the new build over a running
previous build, with a page of the previous build open, checking what the limits page lists under
[Upgrade skew](./rallar-alm-limits.md#upgrade-skew), that the open tab is told to reload, and that
an unreadable browser store is reclaimed. ALM 1.0 requires it: "There is an upgrade rule. Written,
signalled to an open tab, and rehearsed once against the previous build."

| Date | Previous build | New build | What was checked | Result | Link |
| ---- | -------------- | --------- | ---------------- | ------ | ---- |
|      |                |           |                  |        |      |

## State

| Part                                   | State                    |
| -------------------------------------- | ------------------------ |
| The rule                               | Written (this document)  |
| The signal to an open tab              | Not built; its own slice |
| The reclaim of a browser store         | Not built; its own slice |
| The rehearsal against a previous build | Not run                  |
