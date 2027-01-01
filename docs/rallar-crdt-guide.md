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
`Either` from `@shared/resilience/Either.ts`. `Right` is the update envelope:
the edit is applied, and the local document reads it once the call answers. The update
remains pending until the server durable append path accepts it, or until the
document stays local-only. A send that was deferred, or that a carrier failed
for a reason that can pass (no carrier, a timeout, a carrier's outbox that
could not store it), also answers `Right`: the update stays pending and a later
`sync()` sends it. `Left` means the edit was not applied.

The call rejects instead in two cases. When the edit cannot be built,
encrypted or applied (an invalid payload, an encryption failure, a closed
document), nothing of it is kept. When the document's own local store, the
broadcast to other tabs, or a `metrics` sink fails after the edit was applied,
the edit is applied already: the update is pending and is listed in
`failedPendingUpdates()` with `retryable: true` and the failure's text, unless
a refused send already listed it with `retryable: false`, and a later `sync()`
sends it. Do not make the edit again; that applies it a second time as a new
update.

### A refused update

Before an edit enters the document, the page builds its update and measures it
as it would send it: the serialized update envelope, after encryption where the
document is encrypted, in UTF-8 bytes. It measures against the smaller of two
limits. One is the update topic's limit in the topic policy the page read at
its last connect: the `maxPayloadBytes` the topic declares (16 KiB by default),
else the router's advertised `maxPayloadBytes` when the server carries the
topic. The page keeps that policy
through a disconnect and a logout until its next connect reads the policy
again. The other is the page's own message payload limit
(`messages.maxPayloadBytes`, 64 KiB by default).

Over that limit, the method answers `Left`
`{ kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes }`, and
nothing of the edit is kept. The document reads as before. Nothing is pending
or listed failed, nothing is stored, and nothing is sent to other tabs or to
peers. Undo does not remember it, and the next edit does not name it as a
parent.

```ts
const result = await doc.applyLocal(batch);
result.fold(
    (refusal) => showTooLarge(refusal.payloadBytes, refusal.maxPayloadBytes),
    (update) => trackPending(update.updateId)
);
```

To stay under the limit, split a large value across several edits, or store it
elsewhere and put a reference in the document.

Before the page has read any topic policy, it knows only its own limit. An
edit made then is measured against that limit alone. When it
is within it, the edit is applied and answers `Right`, even when it is over the
update topic's limit. The same holds when that limit falls at a reconnect.
The page then refuses that update when it sends it:

- The update stays in `pendingUpdates()` and is listed in
  `failedPendingUpdates()` with `retryable: false` and the refusal's text as
  `reason`. `health().failedPendingUpdateCount` counts it, and
  `pendingUpdateCount` keeps counting it, also after the document is closed and
  opened again. Nothing removes it from either list; there is no discard
  method.
- The server never stores it. A peer receives it only inside a sync response
  that it asked this page for: sync frames carry up to 64 KiB, where an update
  frame carries 16 KiB.
- Later updates from this page name it as a parent. A peer that has not
  received it holds those later updates as dependency-blocked until it has.
- `sync()` sends it again, the page refuses it again, and the listed entry is
  left as it is. A `sync()` that sent nothing else ends `deferred`, and its
  `reason` is the first reason a carrier gave during that sync, taking the
  updates in `pendingUpdates()` order and each update's carriers in strategy
  order. When the refused update is the only one pending and its first carrier
  refused it, that is the refusal's text.

The application learns of such a refusal from `failedPendingUpdates()` and
`health()`; neither the mutation's answer nor the sync result states it.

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

An update may be up to 16 KiB (`maxUpdateBytes`), as it is sent and as it is
stored. The server refuses one over that before it reaches the mutation path. A
page refuses its own larger update before it applies it
([A refused update](#a-refused-update)).

`authorizeDocument` decides who may read a document over the live connection, and
`readSenderPrincipalId` tells the bridge which client id a session is signed in as.
API-v1 passes the rule its HTTP catch-up uses: the session is signed in, and live in
the document's application and workspace, or in its room. A principal document is read
by its own principal, a room document by the room's active members. Principal
documents need both options for every frame but an update, which the mutation path
authorizes. A principal document's peer frames go to the other live sessions of its
principal.

When configured with the durable mutation ingress, the bridge enqueues an
accepted update through `AppCrdtInboxService`; the committed mutation produces
the append response and permitted fanout as final outbox work. A rejected update
is not fanned out. It is answered as rejected, to the sending session only.

An edit its sender may not make is answered `authorization-denied`. The answer
is the same whether or not the room or the document exists, and carries no fact
of either. The page lists the edit in `failedPendingUpdates()` as retryable and
keeps it pending, so a later `sync()` sends it again. Three refusals have no such answer: one whose sender has no current
session, one from a page connected in another application or workspace than the
document's, and a room edit the room authorizer refuses before the bridge
(a non-member, a removed member, a spectator), which gets a delivery refusal
that the document does not list.

An edit over the document's rate limit (`maxUpdatesPerMinutePerActor`, unset by
default) is answered `rate-limited`. The page lists it as retryable and keeps it
pending as well. The page's later edits depend on it, so a page that gets them from
the server alone shows them only once it is stored. Each `sync()` sends every
pending edit, and the server stores at most the limit a minute, so a backlog
larger than the limit takes several.

An edit names the account that sends it, or nobody: another name in `actorId`,
or in the `actorId` of its undo or redo, is refused for good as
`invalid-update`. A document opened with `actorId` therefore passes the signed-in
client id. Without one, an undo or redo names the signed-in client id, and the
page's replica id while nobody is signed in; the server refuses the latter if it
is sent after a sign-in, like one an earlier page version left pending. The
server does not compare the edit's `sessionId` and `replicaId` with the sender;
it stores the authenticated session beside each edit.

The server checks none of this for an update that one page sends another over
RTC: the receiving page applies it with the names it carries, and the server
refuses it only when it arrives there. An undo or redo name inside an encrypted
payload is not visible to the server. `PSqlCrdtLogRepository` is the bridge's read-only source for
durable catch-up from snapshots plus append-log pages rather than peer state.

## Durable Log

The durable log stores:

- `crdt_documents`
- `crdt_updates`
- `crdt_snapshots`

Append behavior:

- append sequence is monotonic per document
- `(documentKey, updateId)` is unique
- duplicate appends with the same canonical hash are idempotent; after an erase
  (`destroy-document`) a repeated append gets `document-destroyed`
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

One answer over WS is one message, and a page drops a message over 64 KiB of
payload or 128 KiB of envelope. The server therefore puts into an answer the
most updates that fit and says `hasMore` for the rest, which the page asks for
next. Pages built before 2026-12-23 don't ask for the next part over WS: they
apply the first and stop. The server reads at most 100 updates for one request,
over WS and HTTP alike, whatever `maxUpdateCount` asks for, and says `hasMore`
there too.

It sends the snapshot over WS only where an update fits beside it. A page that
gets no snapshot misses nothing of one the server made, because the log keeps
every update such a snapshot was made from. It does miss what stands only in a
snapshot an operator supplied to compaction. Destructive compaction would need
another way to send a large snapshot first. A long history takes one round
trip for each 64 KiB. HTTP answers have no size limit of their own.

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
- principal durable-append fanout as a principal broadcast, which the
  principal's other open pages apply live; only sessions signed in as that
  principal receive it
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
