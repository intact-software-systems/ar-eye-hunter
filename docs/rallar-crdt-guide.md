# Rallar CRDT Guide

Rallar CRDT is the explicit collaborative document surface for Rallar. Use it
when multiple replicas can edit the same application document independently and
the application can accept deterministic merge semantics.

Use `rallar.crdt`, not `rallar.data`, for mergeable collaboration. `rallar.data`
remains a local latest-value store.

## Durable Mutation Ownership

**AppInbox is mandatory for incoming database mutations.** This includes CRDT
WebSocket append and CRDT admin mutations as well as all other HTTP/WS
client/group/topology, authentication/session/ticket, and mutating admin paths.
AppInbox owns the transaction and retry boundary; waiting for a result never
falls back to a direct CRDT repository mutation. The only other path is the
transport admission path: an ALM transport store that
`docs/app-inbox-direct-write-registry.md` holds as `approved`, under the
requirements of "The transport admission path" in
`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`.

The `read` phase loads the repository decision surface outside the write
transaction. Only `compute` and `validate` are pure, and they produce computed
persistence data, not a plan. The service `write(transaction, computed)` applies
it: service write receives the transaction and never opens or retries one. It
writes CRDT state, receipt, result, and final `APP_OUTBOX`/`WS_OUTBOX` entries
directly through `PSqlResourceInboxRepository` in the same transaction. There is no
intermediate mutation outbox.

Resource inbox allows 20 total processing attempts, staged from 1, 2, 4, 8,
and 16 ms through seconds capped at 30 seconds with jitter. A separate
best-effort fairness lane claims retries more than 30 seconds overdue. Queue
locks are coordination-only; CRDT document-row and advisory locks are not
queue-claim exceptions. Authoritative persisted/shared CRDT contracts use
mandatory fields by default.

## Source Owners

Start from `packages/shared-server/mod.ts` for the supported server surface. The
direct capability owners are:

- WebSocket registration:
  `packages/shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts`
- durable command and retry entry:
  `packages/shared-server/rallar-system/crdt/inbox/app-crdt-inbox-service.ts`
- read, compute, validate, and guarded write phases:
  `packages/shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts`
- PostgreSQL conditional mutation writes:
  `packages/shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts`
- API administration routes:
  `apps/api-v1/src/crdt/register-crdt-admin-routes.ts`

The shared-server package map and navigation guides describe the complete
runtime paths, including read-only catch-up and optional external audit
delivery:

- `packages/shared-server/README.md`
- `packages/shared-server/docs/runtime-navigation.md`
- `packages/shared-server/docs/persistence-and-replay.md`

## When To Use It

Use CRDT documents for:

- shared checklists, notes, annotations, lightweight boards, and authored room
  state
- collaborative counters, min/max operational values, and authored graph state
- offline-tolerant edits that can be retried later
- conflicts that should be preserved or resolved by application UI

Do not use CRDT documents for:

- auth, membership, billing, quota, inventory, or other authoritative server
  commands
- presence expiry, RTC topology, or computed graph overlays
- arbitrary JSON Patch merging, OT streams, or Yjs/Automerge binary updates
- raw binary/blob payloads
- privacy erasure; CRDT delete is a document edit, not log redaction

## Browser API

```ts
import { toCanonicalGroupRef } from '@shared/api/group-types.ts';

const roomSession = await rallar.rooms.enter('lobby');
const roomRef = toCanonicalGroupRef(roomSession.roomRef);

const doc = await rallar.crdt.open('room-checklist', {
    documentType: 'checklist',
    documentId: roomRef.groupId,
    scope: { kind: 'room', roomRef },
    transport: 'ws-then-rtc'
});

await doc.applyLocal({
    kind: 'batch',
    operations: [
        {
            kind: 'orset.add',
            path: ['items'],
            elementId: crypto.randomUUID(),
            value: {
                text: 'Inspect north entrance',
                done: false
            }
        }
    ]
});
```

The server accepts only the three `GroupRef` fields in `scope.roomRef`, so pass
a canonical ref, never a snapshot's `group`.

`applyLocal(...)` and the ten mutation methods that call it (`sequenceInsert`,
`sequenceMove`, `sequenceDelete`, `counterAdd`, `counterIncrement`,
`counterDecrement`, `numberMin`, `numberMax`, `undoOperationGroup`,
`redoOperationGroup`) answer
`Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>>`, with
`Either` from `@shared/resilience/Either.ts`. `Right` is the update envelope.
The local document reads the edit immediately. The update remains pending until
the server durable append path accepts it, or until the document stays
local-only. A send that was deferred or failed for a reason that can pass (no
carrier, a timeout, storage) also answers `Right`: the update stays pending and
a later `sync()` sends it.

### A refused update

`Left` is `{ kind: 'refused', reason: 'oversized', update }`. The page refused
to send the update because its envelope is over the update topic's declared
`maxPayloadBytes` (16 KiB by default) or over the page's own payload limit. The
refusal holds on every carrier and on every retry.

```ts
const result = await doc.applyLocal(batch);
result.fold(
    (refusal) => showNotStored(refusal.update.updateId, refusal.reason),
    (update) => trackPending(update.updateId)
);
```

A `Left` does not mean that nothing happened. Treat it as: this document's
state on this page is ahead of what the server stores.

- The edit is in the local document. With `tabSync` on, it is also in this
  browser's other tabs, which the tab broadcast reaches before the send.
- The update stays in `pendingUpdates()` and is listed in
  `failedPendingUpdates()` with `retryable: false` and the refusal's text as
  `reason`. `health().failedPendingUpdateCount` counts it, and
  `pendingUpdateCount` keeps counting it. It is still pending and still listed
  after the document is closed and opened again. Nothing removes it from either
  list; there is no discard method.
- The server never stores it. A peer receives it only inside a sync response
  that it asked this page for: sync frames carry up to 64 KiB, where an update
  frame carries 16 KiB. A peer asks when it opens the document and when its
  application calls `sync()`, and this page must be up to answer. An update
  over 64 KiB fits no sync response.
- Later updates from this page name the refused update as a parent. A peer that
  has not received the refused update holds those later updates as
  dependency-blocked and applies none of them until it has.
- `sync()` sends the refused update again, the page refuses it again, and the
  listed entry is left as it is. A `sync()` that sent nothing else ends
  `deferred` with the refusal's text as its `reason`.
- The engine cannot take an edit back.

What the application can do is keep each edit under the limit: split a large
value across several edits, or store it elsewhere and put a reference in the
document. The size counted is the serialized update envelope's, after
encryption where the document is encrypted, so the application cannot compute
it exactly before the call.

An edit made while no carrier was up answers `Right` and stays pending. When a
later `sync()` sends it and the page refuses it, the update is listed failed in
the same way and stays pending. The application learns of that refusal from
`failedPendingUpdates()` and `health()`; the sync result has no field for it.

Not covered: an update refused at the origin for another reason
(`unsupported`, `no-publish-grant`) stays pending and is stated only by
`health()`. A refusal the server sends after the send, which only a page
holding an older topic policy than its server meets, is not seen by CRDT.

## Transport Choice

Room-scoped documents support user-selected live transport strategies:

- `local-only`: no network send
- `ws`: server-routed room fanout
- `rtc`: peer-to-peer room fanout when peers are already connected
- `ws-then-rtc`: send over WS and RTC
- `rtc-with-ws-fallback`: try RTC first, then WS if RTC is unavailable

`open()` defaults to `local-only`; state a strategy to sync. WS is the safest
choice. RTC can reduce live latency, but it is not a
durability boundary. Late join, reconnect with no peer online, and pending
clearance require the durable server append log.

## Server Path

`installRallarCrdtWsTopics(...)` installs CRDT topics over the existing Rallar
server WS topic router:

- `room.crdt` for room documents
- `app.crdt` for app and principal documents, which API-v1 enables
- `rallar.crdt.update.v1`
- `rallar.crdt.sync-request.v1`
- `rallar.crdt.sync-response.v1`
- `rallar.crdt.catch-up-request.v1`
- `rallar.crdt.catch-up-response.v1`

The committed mutation emits `rallar.crdt.append-response.v1` as final outbox
work; the topic installer does not define it.

The bridge validates document refs, operation paths, payload shape, payload
size, room target `groupRef`, and document type/version policy. Room messages
also go through the existing room authorizer.

When configured with the durable mutation ingress, the bridge enqueues an
accepted update through `AppCrdtInboxService`; the committed mutation produces
the append response and permitted fanout as final outbox work. Rejected updates
are acknowledged as rejected and are not fanned out. `PSqlCrdtLogRepository`
is the bridge's read-only source for durable catch-up from snapshots plus
append-log pages rather than peer state.

## Durable Log

The durable log stores:

- `crdt_documents`
- `crdt_updates`
- `crdt_snapshots`

Append behavior:

- append sequence is monotonic per document
- `(documentKey, updateId)` is unique
- duplicate appends with the same canonical hash are idempotent
- duplicate appends with a different hash are rejected
- archived or destroyed documents reject writes
- snapshots are compact catch-up artifacts, not the source of truth
- new snapshots include a CRDT-state sidecar for safe replay equivalence
- encrypted logs require a client/key-authorized supplied compact snapshot for
  compaction
- destructive compaction must pass
  `evaluateRallarCrdtDestructiveCompactionSafety(...)` before old updates or
  tombstones are removed

Catch-up uses snapshot plus update pages by append sequence/cursor over WS and
`POST /api/crdt/catch-up`.

## Diagnostics

Use `doc.health()` to inspect:

- pending, failed pending, and dependency-blocked counts
- seen update count
- last server append sequence and ACK time
- selected transport strategy
- live sent, received, duplicate, rejected, blocked, retried, sync request, and
  sync response counters
- corrupt local artifact count when persisted snapshots or updates are
  quarantined during hydration

## Production Hardening

CRDT hardening controls now include:

- shared rollout and feature policies for local, WS, RTC, durable append, and
  durable/peer catch-up behavior
- opt-in strict path ownership validation for registers, maps, OR-sets,
  ordered sequences, counters, and numeric min/max paths
- admin listing, debug bundle export, backup bundle export, integrity
  verification, projection rebuild, non-destructive compaction, erase, and the
  archive, destroy, and quarantine lifecycle; backup restore exists only in the
  in-memory repository
- append rejection taxonomy for validation, authorization, quota, feature,
  rate-limit, lifecycle, and storage failures
- metrics sink events for browser apply, replay, pending, and sync size; the
  in-memory repository also records append latency and append rejections
- repository audit sink events for append, reject, export, backup, restore,
  archive, quarantine, destroy, rebuild, and compact
- local corruption quarantine during browser hydration
- ordered-list sequence operations, actor-owned undo/redo operation groups,
  numeric CRDT operations, graph CRDT authoring helpers, AR/spatial metadata
  validation helpers, retention summaries, redacted debug exports, erasure audit
  helpers, document-level encryption helpers, encryption key lifecycle helpers,
  and destructive-compaction safety evaluation

See
[Rallar CRDT Production Hardening Runbook](./rallar-crdt-production-hardening-runbook.md)
for operational guidance.

## Current Limits

Implemented now:

- JSON operation batches
- map operations
- OR-set operations
- LWW and multi-value registers
- local IndexedDB persistence through internal `rallar.data` stores
- same-origin tab sync
- room WS/RTC live sync
- principal durable-append fanout to the principal's live sessions, through the
  WS target resolver's `findClientSnapshotByRef`
- server topic validation/authorization/fanout
- durable append log contracts and Postgres/PGlite repository
- durable WS and HTTP catch-up from snapshot plus append-log pages
- browser pending clearance from durable append responses
- feature flags and kill switches for WS/RTC/durable append paths
- app/principal WS live routing, with RTC remaining room-scoped
- ordered-list sequence insert/move/delete helpers
- counter add/increment/decrement helpers and numeric min/max operations
- graph CRDT authoring helpers for nodes, edges, and node/edge properties
- actor-owned undo/redo helpers
- admin list, integrity, debug-export, and backup-export reads, plus
  rebuild-projection, compact, lifecycle, and erase mutations through AppInbox
- Black Box CRDT Health tab for operator inspection
- backup restore preserving append sequences, in the in-memory repository only
- local corruption quarantine during hydration
- AES-GCM encrypted update payloads and snapshot bodies for authorized clients
  opened with an encryption keyring
- encryption keyring descriptors plus pure rotate/revoke helper functions
- deterministic FNV hashes are checksums, with SHA-256 helpers available for
  stronger deployment diagnostics

Still experimental or pending:

- rich-text CRDTs and richer sequence editing beyond ordered lists
- deployment-specific key custody, rotation automation, revocation UX, and
  access-loss recovery for encrypted CRDT documents
- destructive tombstone garbage collection and automated retention erasure
  execution; the safety evaluator exists, but repositories still default to
  non-destructive compaction
- product-facing CRDT health UI; current CRDT health UI is operator-only in
  Rallar Black Box
