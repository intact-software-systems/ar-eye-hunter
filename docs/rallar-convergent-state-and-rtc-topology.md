# Convergent State And RTC Topology Architecture

This document describes how Rallar API servers converge group state, client
state, and RTC overlay topology when several server processes share the same
database and complete work out of order.

The architecture does not depend on process ordering. Durable causal
revisions, immutable work, monotonic observation, deterministic identities,
and durable topology publications make retries and reordered delivery safe.

## Goals

- Keep group and client caches consistent with committed durable state.
- Preserve the existing domain meaning of `snapshotVersion`.
- Give every topology calculation an explicit causal group revision.
- Prevent coalescing from changing work that a worker has already reserved.
- Allow any API server to process topology work while delivering the result to
  browser sessions connected to other API servers.
- Keep topology work bounded: an `APP_OUTBOX` topology item writes only its
  final `WS_OUTBOX` pages and computed promotion/connect-trigger requests, in
  its own transaction.
- Avoid process locks and aggregate-wide transaction locks.

## Architecture Decision Rules

Rallar uses strong data contracts to enable permissive distributed execution.
Authoritative persisted, replicated, queued, event, snapshot, and response
records require their causal and lifecycle fields. Optional fields are
appropriate only when absence has domain meaning and consumers test that
absence. Sparse request, query, patch, and builder inputs use separate types.

Once input is well formed, convergence is optimistic:

- read without locking and retry when a revision moves;
- calculate expensive work outside transactions;
- accept newer causal state and ignore older state;
- use a short compare-and-commit transaction at the durable boundary;
- allow duplicate delivery when the receiver can identify it exactly.

Hard rejection remains correct for malformed or wrong-scope data,
authorization failures, equal-revision/different-content conflicts, violated
topology invariants, resource caps, and exhausted bounded retries. In
particular, permissive convergence never means authorizing from stale state.

Durable scoped key encodings are part of the concurrency contract. A key must
be injective over field name, presence/type, and value; string escaping alone
cannot distinguish an absent scope from a valid sentinel-looking identifier.
Every derived child key and list prefix must use the same canonical encoder.

## Implemented Convergent Database Writes

**AppInbox is mandatory for incoming database mutations.** Every HTTP and
WebSocket database mutation uses it, including client/group/topology,
authentication/session/ticket, CRDT append/admin, and mutating admin operations.
AppInbox owns the transaction and retry boundary; waiting for a result never
falls back to direct mutation. The only other path is the transport admission
path: an ALM transport store that `docs/app-inbox-direct-write-registry.md`
holds as `approved`, under the requirements of "The transport admission path" in
`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`.

```text
HTTP/WS mutation
  -> APP_INBOX
  -> read -> compute -> validate
  -> AppInbox transaction
       -> service.write(transaction, computed)
       -> authoritative state/event/receipt
       -> APP_OUTBOX/WS_OUTBOX
       -> result + reservation-fenced completion
  -> commit
  -> wake/poll workers
```

Client, group, topology-config, topology publication/execution, and RTT writes
use the conditional runtime-state operations `insertIfAbsent`,
`upsertIfRevision`, and `deleteIfRevision`. Each service keeps direct named
`read`, `compute`, `validate`, and `write` phases. The `compute` and `validate`
phases are pure; computed persistence data is not called a plan. The service
`write(transaction, computed)` applies it: service write receives the
transaction and never opens, commits, replaces, or retries one. Its conditional
guard is first. An incoming HTTP/WS mutation conflict rolls back and returns to
AppInbox, whose next attempt restarts at `read` and reruns every check.

The storage rule is:

- create with conditional insert;
- update with expected-revision compare-and-set;
- delete or expire with expected-revision conditional delete.

Resource inbox allows 20 total processing attempts. Attempts one through five
wait 1, 2, 4, 8, and 16 ms; later waits rise through seconds, cap at 30 seconds,
and use jitter. A separate best-effort fairness lane claims retries more than 30
seconds overdue independently from timeout recovery. There is no unconditional
or unbounded fallback.

A transaction supplies atomicity for a multi-row commit, but it does not by
itself prevent lost updates. The transaction conditions the authoritative
transition on the revision that the decision observed. Compact
per-domain mutation receipts (`ClientMutationReceipt`, `GroupMutationReceipt`, `RtcRttMutationReceipt`, `GroupTopologyConfigMutationReceipt`) implement immutable first-writer-wins ledger replay.
Final `APP_OUTBOX` and `WS_OUTBOX` rows are inserted directly through
`PSqlResourceInboxRepository` inside that transaction; a collision fails and rolls
back without loading a winner. There is no intermediate mutation outbox.
Dynamic logical WebSocket audience resolution happens only after commit; queue
workers are then woken or poll. If computed authoritative work already contains
an immutable audience, the final queue entry carries that mandatory audience.
Workers intersect it only with locally open connections and never replace it
with a process cache that may lag the message's causal revision.

Queue locks are coordination-only for bounded resource-inbox claims. Domain
authentication/session/ticket, AL admission, CRDT, client, group, and topology
writes use conditional insert/update/delete fencing. Advisory and CRDT
document-row locks are not approved queue-claim exceptions.

Authoritative persisted and shared contracts use mandatory fields by default.
Sparse request/input types remain separate from persisted shapes.

Expiry is a causal delete, not cleanup after a trustworthy read. A reader that
saw an expired revision may delete only that revision, so it cannot remove a
replacement that another server refreshed after the read.

## Architecture Overview

```mermaid
flowchart LR
    C["APP_INBOX group command"] --> D["Durable group mutation"]
    D --> W["Group snapshot and event to WS_OUTBOX (same transaction)"]
    D --> A["Group-revision topology work to APP_OUTBOX (same transaction)"]
    D --> P["Process-owned cached group service observes committed snapshot"]
    A --> T["Topology calculation from the exact snapshot"]
    T --> L["Monotonic durable latest topology"]
    T --> R["Immutable durable publication"]
    R --> N["Small cluster notification"]
    R --> F1["Local WebSocket fanout"]
    N --> F2["Other servers load publication and fan out locally"]
    F1 --> B["Browser monotonic overlay cache"]
    F2 --> B
```

The group command does not wait for topology calculation. It waits only for
the durable group mutation and deterministic publication of its WS and
application-outbox work. The independent `APP_OUTBOX` reader owns topology
processing.

## Causal Revisions

### Domain version versus storage revision

`snapshotVersion` remains the public domain version. It advances for semantic
group or client changes according to the existing state-service rules.

Client `stateRevision` is the causal storage order used by client caches. For
client snapshots assembled from runtime-state rows:

```text
stateRevision = RuntimeStateEntry.revision + 1
```

The first committed principal row therefore has revision `1`. Client
repositories attach it to direct reads, lists, and pages.

Group authority is the required `GroupStateCausalRevision` tuple
`{ groupRevision, presenceRevision }`. Metadata and roster changes advance the
group component. Presence connect, heartbeat, disconnect, and expiry use the
session row as their guard and do not contend on the group row. Presence
authority advances through summary convergence only when the canonical summary
content changes; a pure lease renewal never advances `presenceRevision`. Consumers compare the full
tuple rather than forcing both domains through one scalar write guard.

### Revisioned observation

Client caches use scalar revision ordering. Group caches use causal tuple
ordering, where one tuple dominates another only when neither component
regresses:

| Current cache | Incoming snapshot                     | Result                   |
| ------------- | ------------------------------------- | ------------------------ |
| Missing       | Any                                   | Insert                   |
| Present       | Scalar/tuple dominates current        | Advance                  |
| Present       | Scalar/tuple is dominated             | Ignore as stale          |
| Present       | Equal authority and same content      | Duplicate/no-op          |
| Present       | Equal authority and different content | Invariant violation      |
| Present       | Group tuple is incomparable           | Explicit causal conflict |

An equal causal revision with different content throws
`StateSnapshotRevisionConflictError`. For groups, the comparison ignores
session lease fields and treats a read-time expiry reduction of the same tuple
as a duplicate. Silently choosing one would make a data integrity defect look
like normal eventual consistency.

Authoritative snapshot collections that represent unordered sets use canonical
storage-key order in both the computed mutation result and durable repository
assembly. Never depend on arrival, insertion, or database/provider iteration
order. Preserve equal-revision content checks; ordering drift is a producer bug,
not eventual consistency.

## Process-Owned Cached State Services

API-v1 creates one group read-through cache and one client read-through cache,
then decorates the durable services with:

- `createCachedGroupStateService(...)`
- `createCachedClientStateService(...)`

The decorators implement the existing state-service interfaces. A successful
mutation is observed only after its AppInbox transaction commits, through the
decorator's `observeSnapshot`; its WS and topology outbox rows were already
written in that transaction. Client results carry
`stateRevision`; group results carry `GroupStateCausalRevision`.

General reads use asynchronous read-through caching. Point-read convergence has
a narrower rule: reads without a revision floor use the durable current
snapshot, while an eligible floor-bearing read may return a causally sufficient
cache entry. Strict authorization and graph/topology authority reads use the
same durable current snapshot used for the request decision; stale cached state
is never authorization authority. Synchronous `peek` is used only by the REST point-read selectors: it supplies
the eligible floor-bearing cache hit and the observed value for conditional
eviction, and a miss falls back to the durable read.

Client cache keys contain the complete principal identity:

```text
(applicationId, workspaceId, principalId)
```

This prevents two workspaces with the same `principalId` from sharing cached
state.

WebSocket state callbacks observe the same process-owned services. The
state-sync publisher is publication-only and does not independently mutate a
cache.

Client direct snapshot reads use an optimistic aggregate/children/aggregate
protocol with at most three attempts. A group direct read first issues one
batched runtime-state read of the aggregate, members, presence summary, and
sessions. It falls back to that three-attempt protocol only when an entry
changes under the batch. A moved aggregate revision retries; deletion returns
absent; continuous churn throws `StateSnapshotReadConflictError` with status
503. Full lists use aggregate set A, then parallel child-prefix reads (two for
clients: instances and sessions; three for groups: members, presence
summaries, and sessions), then aggregate set B. The unchanged path is four
prefix reads for clients and five for groups, regardless of snapshot count.
Group pages validate the scanned aggregate keys with one exact-key batch read
and retain their scanned cursor when a deleted entry is omitted.

### Example: a member changes during a read

Suppose a reader on the fallback protocol loads aggregate revision 12, then reads members and sessions.
Another server commits a member change and advances the aggregate to revision
13 before the reader's validation read. The reader discards the mixed
candidate and retries from revision 13; it does not lock the group while
assembling children. If the group is deleted, the validation read returns
absent and the result is absent. Three consecutive movements produce a
retryable 503 rather than a torn snapshot.

## Direct Resource Inbox Effects At The Commit Boundary

Client and group mutation transactions write the conditional guard first, then
dependent state, compact receipt, final resource-inbox effects, result, and the
event through the received AppInbox transaction. `APP_OUTBOX`/`WS_OUTBOX` rows
are atomic with accepted authority. Their QueueBox workers drain them after
commit. Retry after process death reuses the same receipt and direct outbox
identity rather than applying the state mutation again.

## RTT Refresh Work

RTT refresh is a latest-value workload with one durable identity per accepted
measurement:

```ts
type RtcTopologyRttRefreshWork = {
    kind: 'rtt-refresh';
    overlayId: string;
    groupSnapshot: GroupSnapshot;
    requestedGroupStateCausalRevision: GroupStateCausalRevision;
    requestedRttVersion: number;
    rtt: RttMeasurementInfo;
    refinementObservationId: string;
    requestedAtEpochMs: number;
    requestOptions: CanonicalGroupTopologyConfigPatch;
    publish: boolean;
};
```

RTT scheduling resolves the scoped group once and embeds that exact snapshot.
At execution the handler reads the current durable group and plans from it
only when it causally dominates the embedded snapshot; it never scans the
process cache.

Each accepted measurement becomes durable work whose queue identity includes
the measurement receipt and version. At execution, `rtt-refresh` work first
passes the process-local RTT refinement gate. If the group's accumulated
Vivaldi movement or refinement interval is below threshold, the work completes
as a skipped refinement without replanning. The persisted decoder requires that current
identity and does not accept the group-revision coalescing metadata.

## Topology Calculation And Latest State

`RallarRtcTopologyService` owns the process-lifecycle boundary.
`RtcTopologyPlanner` owns kind, option, incremental/full, no-RTT, weighted-path, and sparse/complete
room-graph selection; `create-rtc-room-graph.ts` builds the sparse and the complete room graph; and
`planRallarRtcTopologySnapshot(...)` owns the caller-visible changed/version/timestamp planning
result. `RtcTopologySnapshotRegistry` and `RtcTopologyMetrics` own accepted process observations
and mutable counters respectively.
Config query, config mutation, reconfiguration, planning, execution, and runtime owners are
constructed directly; there is no broad topology-management facade.

A tree is rooted at the group's appointed director when the director is a member: the weighted and
the no-RTT tree both use it as their source, and so does the no-RTT seed that completes a sparse
weighted room graph. The director's session id is part of the topology input fingerprint, so an
appointment after the first plan produces work. The rebuild rules that follow hold while the
reshape gate is open or does not apply (see "Reshape Gate"). A tree plans a full rebuild rather than an incremental
one when the leader is one of the joined sessions. When the membership did not change, the tree's
undirected next hops are re-rooted in place at the leader, unchanged or newly appointed alike since
a snapshot carries no root, and the tree is rebuilt only when the leader's eccentricity in it
exceeds its depth in the no-RTT tree rooted at it. The same depth check runs with a membership
delta when a re-root the gate held is still wanted. A group without a leader omits the key, so its
fingerprint and plan are as before. A tree attaches joins incrementally whatever their number; any
other delta, a mesh's joins included, falls back to a full rebuild when it exceeds
`max(2, ceil(previous members / 4))` changes, and the invariant validator judges every evolved tree.
While the gate is closed the room is evolved in place whatever the size of its delta, a leader that
joins is attached first and the other joiners breadth-first from it, and a leader that is too deep
keeps the tree's root.
A leave is repaired in place by shared-graph's cheapest-links remove, for a tree and a mesh alike, and a result
the validator rejects is rebuilt.
With a leader, joins attach breadth-first from the leader, each to the shallowest session with spare
degree (depth, then canonical order), so the leader stays within the depth bound as the tree grows.
An RTT refinement of a tree keeps the accepted tree, evolved to the current members, unless the
weighted rebuild shortens its slowest measured path by at least 25 % and 10 ms: the leader's slowest
path in a leader-rooted tree, and the slowest path between any two members in a leaderless one. An
unmeasured link weighs the slowest measured RTT.
In a weighted room graph an unmeasured pair weighs the worst measured RTT plus its hashed canonical
spread, so it never undercuts a measured link; with tree-edge reports a weighted tree keeps the director no deeper than
the no-RTT tree rooted at it.

Every work item reads the current durable group snapshot. `group-revision`
work carries only its `groupRef` and the `sourceGroupStateCausalRevision` that
asked (D290), so it plans from the current durable snapshot, which is at or past
that revision; a later revision folded into that plan leaves its own queued
row nothing new to publish. `reshape-due` work, the wake-up of a held reshape,
carries the `groupRef` and the gate period it was queued under, and plans from
the current durable snapshot as `group-revision` work does. `dead-link-report`
work, one row for the start of an accepted dead-link report and one delayed row
for its end, carries the `groupRef` and plans as `group-revision` work does too.
A plan whose layout is a tree follows the reports. One whose layout is a mesh follows
them only when its players could no longer all reach each other, and adds the missing
links alone; what remains is a stated limit (`docs/rallar-alm-limits.md`). Every two
players of a star are linked, so no layout can add a way there. The report counts for
the next tree.
`rtt-refresh` work
embeds the snapshot it measured and adopts a dominating current snapshot. A dominated current snapshot never
replaces the embedded one, and an incomparable tuple fails. Graph planning occurs outside the runtime-state transaction. `readTopologyMutation`, `computeTopologyMutation`,
`validateTopologyMutation`, and `writeTopologyMutation` implement the current
commit path. The write transaction CAS-guards the snapshot first, then inserts
the compact work claim and immutable publication, then writes the reshape gate
record conditionally on the revision the work read, then inserts the rows the
commit wakes, a held reshape's `reshape-due` row among them, and writes the row
of the layout's planning inputs conditionally on the revision the work read,
unless that row already says the same. A conflict persists nothing
and returns to its ResourceInbox/QueueBox attempt boundary. AppInbox owns
incoming HTTP/WS mutation retries. Downstream `APP_OUTBOX` work such as
the RTC topology work handler repeats the full read/compute/validate/write sequence on
its own attempt boundary. In both cases, neither service owns the transaction or
retry boundary.

The durable latest-topology repository compares:

```text
(sourceGroupStateCausalRevision, topologyVersion)
```

The causally dominant group tuple wins; incomparable tuples fail at the
current corruption/conflict boundary. An unchanged graph keeps its topology version but
still produces a snapshot and publication with the new group revision. This
allows consumers to observe that topology has been reconciled for every
causal group revision without inventing a graph change.

Inactive or deleted groups produce a topology tombstone with
`state: 'removed'`. Its recipients are the union of the prior topology's
sessions and the exact inactive group snapshot's sessions. Its update time is
the immutable group update time. Causally stale work completes without a
publication, so a rejected candidate is never fanned out.

### Example: two planners share one predecessor

Workers A and B both read topology predecessor `(groupRevision=20,
topologyVersion=7)` and plan outside the transaction. A's conditional commit
wins. B's compare-and-set observes a moved predecessor and persists no topology,
publication, or work index. B rereads and replans against A's accepted snapshot.
If B's planning snapshot is now causally older, B completes without
publishing. If it is newer, B conditionally commits one exact publication for
its work identity. At no point is a rejected candidate returned as
authoritative or sent to browsers.

## Reshape Gate

The reshape gate keeps an automatic optional reshape of a room's RTC graph from
landing closer than an interval to the room's previous reshape. A reshape is a
published plan whose change is a rebuild, for any reason, and every reshape
starts a new period of the gate. The interval starts at the lifecycle policy's
`topology.reshapeMinIntervalMs` (15 000 ms by default). It doubles, up to
`topology.reshapeMaxIntervalMs` (60 000 ms by default), when a reshape had been
held first in the period and the period is younger than twice its interval; a
reshape through an open gate otherwise puts it back to the lower bound, and one
through a closed gate with nothing held leaves it as it is. The arithmetic is
the shared back-off gate (`packages/shared/resilience/backoff-gate.ts`); the
topology mapping lives in `topology/planning/reshape-gate/`.

The gate applies only while the room's stage follows the replanning policy,
which is `active`. In `planned` and `reconfiguring` nobody dials the planned
layout, so automatic work plans ungated there and the gate is neither consulted
nor advanced; the work that establishes a first layout still resets a used gate,
so a room that forms again starts with an open gate. Commanded work passes a
closed gate, with the reasons still wanted. In a `commanded` room automatic work
on the active layout is frozen, so an owed reshape waits for the command.

While the gate is closed the planner holds a kind change (the previous kind is
kept and the room is evolved in place) and a leader re-root (the tree keeps its
root), and records them as wanted. A too-large delta is evolved in place and
owes nothing; an RTT refresh keeps the stored layout. An in-place update that
fails is still rebuilt at once.

The state is one runtime-state record per room in the
`rtc-topology:reshape-gates` namespace, with its own revision. The topology
work reads it, the planner plans with the permission it gives, and the work
writes the next state conditionally on the revision it read, in the work's one
transaction, also when no layout is written. A lost race is a
`RuntimeStateWriteConflictError`, and the redelivered work starts from its read.

A hold is released in three ways. The first hold of a period inserts one
`reshape-due` row due when the gate opens; any server that takes it plans the
room as a membership delta and is not stopped by an unchanged input
fingerprint. Where the gate applies, a row whose period has ended, or whose
room no longer wants a reshape, completes without planning, and a row that is
early by the local clock is retried; in any other stage the row is planned as
that stage's other automatic work is. Where the gate applies, any other work
that plans the room while the gate is open takes the owed reshape too, or
clears a want that no longer applies, and a change-gated
re-plan with an unchanged fingerprint still plans while an open gate owes one,
so a wake-up that found the room frozen does not strand the want. In a
`commanded` room automatic work does not plan, so the owed reshape waits for
the next command. Commanded work takes an owed reshape that still applies at
once, gate open or closed.

An application reads a hold in the formation view
(`GET …/groups/{groupId}/formation`, `room.formation.readView()`).
`heldReshape` is `null` unless the gate applies in the room's stage and the
record wants a reason; otherwise it carries `wantedReasons` and
`opensAtEpochMs`. The gate opening is not the reshape, which follows at the
next work that plans the room. The interval and the gate's counters stay with
the operator's topology-plans read.

## Durable Publications

Topology calculation and network fanout are separated by
`RtcTopologyExecutionRepository`. It atomically commits the accepted topology,
immutable publication, and work-to-publication index in one runtime-state
transaction. A publication contains:

- a deterministic `publicationId`;
- the deterministic queue `workId`;
- the scoped `groupRef`;
- `sourceGroupStateCausalRevision` and overlay version;
- the exact recipient session ids and the target group `snapshotVersion`;
- the accepted overlay topology snapshot, from which the final `WS_OUTBOX`
  page messages are deterministically materialized;
- its creation and expiry times.

Publication and work-index records use the existing runtime-state store and a
24-hour retention window. Exact-key validation uses the existing composite
primary key, so no dedicated publication table is required. Publication identity contains the
work execution id and the accepted `(sourceGroupStateCausalRevision, overlayVersion)`
tuple. `createdAtEpochMs` comes from the work's immutable request time.

The work index makes retry behavior explicit. Once a work item has persisted a
publication, a retry loads that record and writes the same final `WS_OUTBOX`
page entries before resolving group state or recalculating topology. A retry can
therefore never publish a different result for the same work identity.

## Multi-Server Fanout

All API servers share the runtime-state and queue database. PostgreSQL
`NOTIFY` is a wake signal, not the source of truth.

```mermaid
sequenceDiagram
    participant W as APP_OUTBOX worker on server A
    participant DB as Runtime-state and ResourceInbox database
    participant Q as WS_OUTBOX worker
    participant PG as Queue-key notification transport
    participant A as WebSocket server A
    participant B as WebSocket server B
    participant C as WebSocket server C

    W->>DB: Atomically persist topology, publication, work index, and WS_OUTBOX
    W->>Q: Wake queue processing after commit
    Q->>DB: Claim exact WS_OUTBOX entry
    Q->>PG: Publish durable queue key
    Q->>A: Intersect fixed audience with local connections
    PG-->>B: Notification
    PG-->>C: Notification
    B->>DB: Load exact WS_OUTBOX entry by key
    C->>DB: Load exact WS_OUTBOX entry by key
    B->>B: Intersect fixed audience with local connections
    C->>C: Intersect fixed audience with local connections
```

Each final topology `WS_OUTBOX` page copies the publication's mandatory
`recipientSessionIds` into its fixed logical audience. The cluster notification
contains only the canonical durable queue key:

```ts
type QueueBoxPubSubMessage = {
    delivery: 'key';
    publisherId: string;
    channel: string;
    typeId: 'WS_OUTBOX';
    key: { topicId: string; resourceId: string; contextId: string; };
    expiresAtMs: number;
};
```

The claiming server publishes the key and performs local delivery. Other
servers load and validate the exact durable row before local delivery. Each
process performs indexed lookup only for the fixed recipient ids. Closed
connections are skipped without stopping later sends. Fanout never scans
unrelated connections or reads group/client caches. This prevents a valid
publication from disappearing merely because one process observes its
group-state cache a few milliseconds behind the publication revision.

Duplicate and reordered notifications are harmless because the publication is
immutable and browser caches apply the causal tuple comparison.

`createRallarMiddleware(...)` owns queue-key bridge installation because it
constructs the `WsQueueBoxServerService` that the bridge observes. QueueBox is
still the low-latency path: a committed topology key can deliver locally and
wake remote listeners immediately. PostgreSQL `NOTIFY` is intentionally only a
wake-up and remains safe to lose.

### Durable topology replay and reconnect hydration

Each API process owns one ephemeral UUID used as its publisher stream and
consumer identity. There is no singleton allocator. A topology transaction
updates only that process's `rtc_topology_delivery_stream` HEAD and appends one
immutable `rtc_topology_delivery_log` row. The canonical publication identity
is unique across streams, so an A/B race produces one winner and rolls the
losing HEAD update back without a sequence hole.

Every consumer keeps one durable cursor per publisher. Notification,
local-commit, startup, and the one-second anti-entropy poll request the same
single-flight drain. A turn rotates publishers, reads at most 100 entries per
page and 10 pages/1,000 entries total, and advances a cursor only through the
contiguous successfully handled prefix. Bare sequence numbers from different
publishers are never comparable; identify entries as A/11 or B/21 and use the
topology causal tuple to decide current state.

Replay validates the exact publication and `WS_OUTBOX` key, then compares the
historical publication with the current durable topology. It sends current
state when history is stale and stalls on corruption or an incomparable value.
Delivery and log rows share the fixed 24-hour retention window. A cursor behind
the retained prefix triggers current-state hydration of every open local
session before it advances to a captured HEAD; dead consumers do not pin
retention.

During runtime readiness, after HTTP binding but before queue workers start or
startup is reported successful, a process registers its stream with a
database-time lease, captures existing HEADs, and seeds its new consumer
cursors to those HEADs. A publisher discovered after readiness starts at its
retained floor minus one. The process renews its 30-second lease every 10
seconds. Lease loss stops replay, closes local sockets, and initiates controlled
shutdown instead of silently reusing the identity.

Reconnect hydration batches connections for 25 milliseconds and scans durable
topology in pages of 100. For every candidate session/group pair it reloads the
durable group twice around the current topology read. It requires active
membership, the session listed for the same principal with a live lease, and an
unexpired group. The listed generation can be the one before a reconnect until
the presence summary follows (D1337). The send is fenced to exactly the socket
generation that reconnected. Failed reads retry with bounded delays while the same generation
remains open. This is current-state convergence, not historical per-session
acknowledgement.

### Example: authorization after a remote ban

Server A may have cached group revision 31 when server B bans a member and
commits revision 32. On the member's next room message, A's room authorizer
reads the current durable group snapshot (`readCurrentSnapshot`) instead of its
cache, sees the ban, and rejects the message. That read neither consults nor
refreshes the process cache. Remote presence disconnects and group deletion
follow the same path. Every room-message authorization performs one durable
current-snapshot read; there is no revision probe.

## Browser Convergence

Browser point readers expose the response source and authoritative revision
metadata. They reject malformed authoritative bodies, missing or invalid
metadata headers, and header/body revision disagreement. A room session refresh
uses one exact group point read without a floor, then performs a best-effort
exact topology read-through for an active local session and adopts the current
server overlay. An accepted layout from the read that is ahead of the one the
browser's group snapshot names, or incomparable with it, waits as planned until
a group snapshot names it, and the accepted slot stays as it was. Top-level room
and people refreshes continue to use complete durable collections.

Group presence and client presence converge independently. A new RTC peer needs
both a lifecycle-selected authoritative server layout and live presence in that
same scoped group. `connecting` selects planned, whatever the accepted slot
holds; `reconfiguring` selects accepted; `active` and `reconnecting` select
accepted and, beside it, a planned layout only while it dominates the accepted
one (one the accepted layout has reached or passed is neither dialled nor
awaited). Other lifecycle states
select none. A missing selected layout or a local bootstrap overlay grants no
dial permission. An independent client cache cannot supply or veto that group
permission. Existing connected or in-progress native connections remain usable
while later presence or admission observations change; the gate controls new
allocation. A failed or reset peer record does not grant replacement permission.

The browser builds the group peer ledger and the admission over it before the
connection service, and the service takes that admission at construction; it has
no startup phase. Before a room names a peer the admission answers an inbound
offer with `retry` (`deny` at a full cap with no early peer and no edge retained
from a replaced layout to close) and an
outbound dial with `deny` and the reason `stage-layout-mismatch`, and a
layout adoption releases the held offers it now admits. Only the side that
answers holds them: the side that sends the offers drops a refused signal and
makes its own offer when it connects (D1334). Automatic reconciliation, direct lane requests, and incoming offers
use the same cached group permission. Signaling
is decoded before retry-budget consumption or native allocation. Reusable live
peers can process subsequent signaling even when new-peer admission is denied;
an offer waits while no room of the connection's
application and workspace allows dialing its peer, because the answer names that
room.
Replacement first tears down the unusable owner, then applies current admission
and attempt accounting. Creation observers run after native allocation and before
data/media lane startup; deletion observers run after owned teardown. Reentrant
observers therefore see a complete lifetime boundary and cannot lose a replacement
or allocate through a half-created peer record.

Signals carry no ordering key, so one peer's signals can reach the other side
out of order. Every Offer, Answer and IceCandidate signal therefore carries a
required `connectionGeneration`, a non-negative integer that identifies the
sending peer connection instance; the shared decoder used by the browser and
the server route refuses a signal without it. Each runtime gives each new peer
connection instance it opens a generation one above its last one, so a redial
outranks the connection it replaced, and calls `connect()` once per instance;
every signal the instance sends, an ICE restart's included, carries its
generation. A page that reconnects or reloads keeps its session id and starts a
new runtime, whose generations must be above the former one's. In a browser a
runtime therefore starts at the earliest the server's time can be when the page
connects, not at the device's clock, which can go back between two connects
([D1298](decisions/alm/d962-onwards.md#d1298)). The two sides' generations are
never compared with each other: a receiver compares only generations that
runtimes of the same remote session assigned. A signal's unicast target also
names, as `groupRef`, the first room in the connection's application and
workspace that allows dialing the peer. A peer that no such room allows dialing
is neither dialed nor sent a signal ([D1256](decisions/alm/d962-onwards.md#d1256)).

A connection keeps one mark, the highest remote generation whose Offer or
Answer it has applied, for the lifetime of the instance, and refuses every
signal below it. An offer below the mark is refused before the collision
handling: no remote description and no answer. Each refusal is a
`native-signal-decision` row with disposition `offer-superseded` or
`answer-superseded` carrying the refused signal's `connectionGeneration` and
the `appliedRemoteGeneration`. An equal generation is the same remote
connection renegotiating and is applied, unless it is a copy of an offer that
was already answered; a higher one is applied and
raises the mark, so a remote connection that answered this side's offer
outranks an older one whose offer arrives later. An offer of a higher
generation is answered on a fresh native connection when the current one has
taken an earlier description and carries no data channel of this side
([D1317](decisions/alm/d962-onwards.md#d1317)); the instance and its mark stay.
When the fresh one cannot answer, the connection reports itself closed with the
termination issuer `replacement-unanswered`.

The answer rule applies only to an answer to the offer this side has
outstanding: a stale answer is `answer-ineligible` first, whatever its
generation, and replaces nothing. An answer to the outstanding offer that is
below the mark is refused unapplied and the connection reports itself closed
with the termination issuer `superseded-answer`, so the connection service
removes the peer as it does a natively closed one. Only a new instance
recovers: the remote runtime that answered is older than one this instance
applied, which happens when a second runtime shares its session id, or in the
cases D1298 states: server clocks that differ or go back, and a page that
changed version between two connects. Every later signal it sends would stay
below the mark this instance keeps for its lifetime, and a rollback would only
re-offer into the same refusal. A new instance starts without a mark and
accepts that runtime's generation. The rule is the same for an established
connection and one still establishing; waiting for the establishment timeout
would only delay the same replacement. The group manager dials the peer again
while it is still dial-allowed and within its attempt budget; on the waiting
side the new instance waits for the remote's offer. A remote that alternates
higher offers with lower answers ends `connect-exhausted` with the budget's
cooldown, so the replacements are bounded.

Two pages do not both make a first offer. The page with the higher session id
makes the data channels and offers. The other page, which gives way when offers
collide, waits for that offer and answers it. Its own microphone or camera goes
into the answer when the offer has a line for it, and otherwise into its own
next offer. Only a page that made a data channel itself is exempt
([D1422](decisions/alm/d1422.md)). Later offers can still collide.

The page that gives way announces itself each time it dials: one empty ICE
candidate that names no media section, with the generation of its connection
([D1423](decisions/alm/d1423.md)). An offering page that is linked to an earlier
connection of that page reports its connection closed with the termination
issuer `superseded-remote`, and the group manager dials again. Otherwise it
would learn of a crash only when the browser and our timers give the old link
up, after about 13 s. An announcement at or below the mark, or before there is
a mark, changes nothing. It is never held and never given to the browser. A
connection that an offer started announces nothing. An announcement is sent
once; if it is lost, the old way remains. In a trace it counts as an ICE
candidate sent and received that is never applied.

An Offer or Answer can be lost, and the browser asks for an offer only once.
The offering connection therefore sends its open offer again after 3 s, then
after 6, 12, 24 and each further 32 s, until it is answered, rolled back or its
connection ends ([RTC3](decisions/rtc.md#rtc3),
[D1504](decisions/alm/d1504.md#d1504)). An ICE restart keeps its first wait of 2 s. A copy has the same offer id
and a new message id, so the receiver's duplicate check lets it through. A
connection that already answered that offer sends the answer again and applies
nothing. One whose browser refused the answer takes the copy, polite or not:
only an open offer of its own collides with an offer. A copy is marked. The side
that sends the offers drops a copy while it has no connection to that page,
because the copy can belong to a connection from before a reload. At set-up the
30 s establishment timeout stays behind this as the last resort.

A peer whose native connection reports `connected` counts as down when its SCTP
association is closed and none of its channels is open. A page that goes away
ends its channels and its association at once, seconds before the connection
says so. An association that reads closed below an open channel is a working
link: Chromium keeps that value when the handshake failed once and then
succeeded with the peer's next native connection
([D1421](decisions/alm/d1421.md)).

An offer below the mark stays refused rather than replacing the instance:
replacing would tear down the instance negotiating with the newest remote
connection and bring back the reordering defect the offer generation exists to
prevent. After a remote restart with a lower generation the local native
connection dies with the old association, and the next inbound signal reaches
a replacement instance, at worst after one establishment timeout. The refusal
persists only while two live runtimes share one session id.

A candidate that arrives before its native connection holds a remote
description is held. Once the native connection holds one, a connection judges
each remote candidate against the same mark. A candidate of a newer generation
belongs to a remote connection whose description has not arrived yet, so it is
held until a description of its generation is applied. Both are held even while
an impolite connection ignores a colliding offer, because that remote
connection may yet answer this side's offer. A candidate of the marked
generation is applied, or dropped as `ice-ignored` while a colliding offer is
ignored. A candidate of an older generation belongs to a superseded remote
connection; it is dropped, held or not, with a
`native-signal-decision` row with disposition `ice-superseded` carrying its
`connectionGeneration` and the `appliedRemoteGeneration`. At most 64 candidates
are held; a further one displaces the oldest, recorded as `ice-displaced`. Held
candidates belong to the native connection and end with it. The rule cannot
tell candidates of one connection apart: an ICE restart's candidate that
overtakes the restart offer, and an answerer's candidate gathered under its
earlier ICE credentials, carry the current generation, so they are applied to
the description the native connection holds and refused natively, as before
the generation existed.

Before targeted or complete collection reads, browser repair captures the
observed snapshot identity. An authoritative `404` from a point read, or a
successful complete collection omission, removes that value only if
the repository still contains the identical observation. Failed, aborted,
malformed, or partial collection reads do not reconcile absence. This is a
race fence for physical cleanup, not a deletion tombstone: a delayed stale
publication can reinsert a removed client or group snapshot until causal
tombstones exist.

`RallarOverlayTopologySnapshot` and `OverlayInfo` require
`sourceGroupStateCausalRevision` and `state`. Browser overlay repositories use the
same revision ordering rule as server state caches:

- source revision is compared before overlay version;
- equal tuple with different content is an invariant violation.

Removal tombstones remain in the underlying latest-value repository so an
older active topology cannot resurrect the overlay. Public overlay reads hide
the tombstone, and the RTC group and multicast managers treat it as absent.
The normal overlay-change notification tells the RTC manager to reconcile its
peer lanes.

## Failure And Retry Semantics

- Cache observation is monotonic; late reads cannot regress a process cache.
- Coalesced group-revision replan work may be replaced only while it is still
  `NEW` or `RETRY`; reserved work is never rewritten, and newer input writes a
  successor generation.
- RTT refresh work is immutable, with one queue identity per accepted
  measurement, and is independently retryable.
- Atomic execution rejects stale tuples and persists no partial output.
- Durable publication insertion is idempotent by work and publication id.
- Publication is persisted before the cluster signal is sent.
- Cluster delivery may repeat; browsers reject duplicates and stale tuples.
- A lost notification is repaired by the periodic durable cursor drain.
- A reconnect receives current topology only after a fresh durable
  authorization check; a replacement socket generation cannot receive the
  prior generation's send.
- Cursor advancement never crosses a failed send or corrupt reference.
- A topology `APP_OUTBOX` item completes in the same transaction that persists
  its topology, publication, work index, final `WS_OUTBOX` pages, and
  delivery-log row. Cluster publish belongs to the later `WS_OUTBOX` worker.
- Besides its final `WS_OUTBOX` pages, the topology handler writes only its
  computed `TOPOLOGY_PROMOTION` and `GROUP_CONNECT_TRIGGER` `APP_OUTBOX`
  requests in that transaction. After commit it may petition formation and
  activation-status group commands, which re-authorize through `APP_INBOX`
  with fresh state.

A topology storage failure rolls back and keeps the `APP_OUTBOX` item
retryable. A cluster-publish or local-send failure keeps the `WS_OUTBOX` item
retryable. A retry after partial local delivery can repeat local delivery;
that is safe because the publication and browser observation are idempotent.

## Guarantees And Remaining Limits

The architecture guarantees that a returned durable group/client snapshot is
revision-consistent, process caches do not regress, outbox-accepted topology
output is atomic with its publication index, a work retry reuses the same
publication, strict read authorization does not trust cached snapshots, and an
eligible floor-bearing point read never returns below its requested scalar or
causal floor.

Topology publication discovery survives a live PostgreSQL listener outage
through durable per-process streams and per consumer/publisher cursors. A
process offline past the 24-hour retention window receives current-state gap or
reconnect hydration, not exact historical delivery. Exact history across a
browser disconnect and durable per-session acknowledgements remain outside
this contract.

Browser client/group absence repair also does not guarantee resurrection
safety. Conditional physical deletion protects a newer observation already in
the repository, but it cannot prevent a delayed stale publication from
recreating an absent entry. Causal tombstones remain separate work. The overlay
tombstones described above are a different feature and do not provide state
snapshot deletion authority.

## Performance Bounds

- Unchanged full lists issue zero point reads and a fixed number of prefix
  reads independent of snapshot count: four for clients, five for groups.
- A group page of N performs one page scan, three child reads per selected
  group (members, presence summary, sessions), and one exact-key aggregate
  validation batch.
- Room-message authorization performs one durable current group snapshot read
  per message (one batched runtime-state read on the stable path) and never
  consults the process cache.
- An eligible point-read cache hit performs zero durable snapshot reads.
  Tokenless reads, misses, floor fallback, and strict group point reads perform
  one full durable snapshot read for the selected feature.
- Topology planning is outside the transaction. Current execution performs a
  fresh read and one conditional write transaction per accepted attempt;
  conflicts re-enter the complete read/compute/validate path.
- Topology fanout performs one encoding and one indexed send per unique
  recipient, with zero connection-wide broadcast scans.
- A new accepted topology publication adds one process-local HEAD CAS and one
  immutable delivery-log insert in the existing transaction. Independent A/B
  streams share no mutable HEAD row.
- Replay is bounded to 100 entries per page and 1,000 entries/10 pages per turn;
  reconnect and gap hydration scan durable topology in 100-row pages.

The first three bullets are code/test-proven call-shape bounds, not retained
runtime call counters. The `npm run perf:api-v1:state-write` artifact directly
counts SQL statements and production transaction duration but does not count
high-level repository-method calls; no measured repository-call total is
claimed.

The unweakened Postgres medium-scale gate is
`npm run test:api-v1:black-box:postgres:medium-scale`: 100 independently
authenticated clients, five groups, three Postgres-backed API processes, 10
client lanes plus 5 control lanes. Never reduce those constants or the
operation matrix to make a change pass. Its fixed assertions prove
cross-process state/topology convergence.

The API-v1 black-box runner keeps memory as a one-process mode. Its built-in
Postgres cluster profiles instead manage three Bun API processes sharing one
Postgres database on ports 18080, 18081, and 18082. Inspect the isolated
`api-v1-server.log`, `api-v1-server-secondary.log`, and
`api-v1-server-tertiary.log` artifacts together; recipes-only mode is
externally managed. Standard/default, CRDT, and medium-scale cluster recipes
all give node C meaningful work. The runner automatically clears prior
`fairness-proof.json` before each invocation, so a failed run cannot leave
stale proof presented as current.

`npm run test:api-v1:black-box:postgres:topology-replay` is the dedicated
durable proof. A/B retain QueueBox workers; passive C disables both database
notifications and QueueBox workers. N1/N3/N5 are distinct Alice sessions and
N2/N4/N6 are distinct Bob sessions. The proof requires C to converge only from
poll-driven replay, stops C, advances both publisher HEADs, starts C' with a new
stream, and reconnects N5/N6 to current state without a post-start mutation.
It writes `rtc-topology-replay-proof.json` plus isolated A, B, C, and C' logs.

A mutation-path or concurrency-domain change must also run
`npm run perf:api-v1:state-write` and pass
`node apps/api-v1/scripts/perf/compare-api-v1-state-write-results.mjs <baseline> <candidate>`.
The comparative result gate validates the artifact and durable receipt/outbox
linkage before evaluating latency, throughput, SQL/resource counts, transaction
duration, and retry exhaustion.

## Current Deployment Contract

Client snapshots use `stateRevision`. Group snapshots use only
`GroupStateCausalRevision`; topology snapshots use
`sourceGroupStateCausalRevision` and `state`. Stored work and API payloads must
match these current shapes exactly.

Durable topology replay is part of the current runtime. It defaults to enabled,
and QueueBox workers remain enabled by default.
`RALLAR_API_QUEUE_WORKERS=disabled` is a PostgreSQL-only proof/operations mode
for a passive process. `RALLAR_RTC_TOPOLOGY_REPLAY=disabled` disables replay and
reconnect/gap hydration without changing the durable schema.

Point-read floor queries and authoritative response headers expose the current
causal contract. The two-work-type topology queue contract is the coordinated
deployment boundary described by this architecture.

## Source Map

- [`packages/shared-server/README.md`](../packages/shared-server/README.md) is
  the package ownership and public-entry map.
- [`packages/shared-server/docs/runtime-navigation.md`](../packages/shared-server/docs/runtime-navigation.md)
  traces registration, first invocation, runtime calls, and shutdown.
- [`packages/shared-server/docs/persistence-and-replay.md`](../packages/shared-server/docs/persistence-and-replay.md)
  maps current stores, transactions, outboxes, replay, cursors, expiry, and
  retention.
- `packages/shared/api/group-types.ts` and `client-types.ts` own the current
  state contracts.
- `packages/shared/api/overlay-topology.ts` owns topology causal ordering and
  browser conversion.
- `packages/shared/repository/group-state-snapshot-revision.ts` and
  `state-snapshot-revision.ts` own group-tuple and client-scalar observation.
- `packages/shared-server/rallar-system/topology/{config,inbox,reconfigure,planning,mutation,persistence,publication,replay,runtime}/`
  own topology configuration, commands, planning, work, and delivery.
- `packages/shared-server/rallar-system/queue-pubsub/` owns durable queue wake-up.
- `apps/api-v1/src/composition/` constructs the direct owners and installs the
  HTTP and WebSocket entry points.

### Browser transport ownership

| Start here                                                                                                                                                                                                                                             | Responsibility and exit                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Browser RTC initialization](../packages/shared-web/browser/rtc/initialise-browser-rtc-runtime.ts)                                                                                                                                                     | Construct transport owners over the ledger's admission.                                                                                                           |
| [Browser middleware initialization](../packages/shared-web/browser/connection/initialise-browser-middleware.ts)                                                                                                                                        | Build the ledger, its admission, the service, then the group manager.                                                                                             |
| [Group manager](../packages/shared/services/web-rtc-group-manager.ts) and [peer ledger](../packages/shared/services/group-dial/web-rtc-group-peer-ledger.ts) with [dial selection](../packages/shared/services/group-dial/webrtc-group-dial-policy.ts) | The ledger selects lifecycle layouts, intersects same-group presence, caches permission and keeps retained connections and the cap; the manager reconciles peers. |
| [Connection service](../packages/shared/services/web-rtc-connection-service.ts) and [signaling decoder](../packages/shared/webrtc/decode-rtc-signaling-message.ts)                                                                                     | Decode ingress, reuse an existing peer or apply admission and retry budget before allocation.                                                                     |
| [Native peer](../packages/shared/webrtc/qrtc-peer-connection.ts), [data lane](../packages/shared/webrtc/qrtc-data-channel.ts), [media lane](../packages/shared/webrtc/qrtc-media-channel.ts)                                                           | Own native callbacks, negotiation, queue pressure, and terminal cleanup.                                                                                          |
| [WebSocket queue client](../packages/shared/services/ws-queue-box-client-service.ts) and [queue reader](../packages/shared/services/queue-message-reader.ts)                                                                                           | Decode network/persisted AL envelopes before dispatch; own retry and callback lifetimes.                                                                          |
| [Black-box runtime composition](../packages/shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts)                                                                                                         | Construct the same browser owners for commands, observations, and lifecycle validation.                                                                           |

## Verification

Focused transaction-ownership and concurrency coverage lives in:

- `packages/tests/repo/transaction-write-check.test.ts`
- `packages/tests/shared-server/rallar-system/state-sync/cached-state-services.test.ts`
- `packages/tests/shared-server/rallar-system/topology/replay/work/rtc-topology-work-handler.test.ts`
- `packages/tests/shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-log.test.ts`
- `packages/tests/shared-server/rallar-system/topology/replay/consumer/rtc-topology-replay-service.test.ts`
- `packages/tests/shared-server/rallar-system/topology/replay/hydration/rtc-topology-reconnect-hydrator.test.ts`
- `packages/tests/shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository-read-write.test.ts`
- `packages/tests/shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository-convergence.test.ts`
- `packages/tests/shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-persistence-corruption.test.ts`
- `packages/tests/shared-server/rallar-system/topology/rtc-topology-snapshot-repository.test.ts`
- `packages/tests/shared-server/rallar-system/topology/publication/rtc-topology-publication-repository.test.ts`
- `packages/tests/shared-server/rallar-system/topology/runtime/rtc-topology-runtime-integration.test.ts`
- `packages/tests/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.test.ts`
- `packages/tests/shared-server/rallar-system/middleware/rallar-middleware-construction.test.ts`
- `packages/tests/shared/ws-outbox-owner-miss-retry.test.ts`
- `packages/tests/shared-web/state-cache/browser-state-cache-lifecycle.test.ts`
- `packages/tests/shared-server/rallar-system/websocket/ws-topic-room-authorizer.test.ts`
- `packages/shared-test/black-box-runner/tests/api-v1/api-v1-rtc-topology-convergence.json`
- `packages/shared-test/black-box-runner/tests/api-v1/api-v1-state-topology-churn.json`
- `packages/shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-replay-proof.mts`

The full-stack acceptance commands are:

```sh
npm run test:rallar:full-stack:memory:live-rtc-3
npm run test:rallar:full-stack:postgres:live-rtc-3
```

They verify group/member setup, three browser connections, topology
convergence, multicast delivery, and cleanup against both runtime-state
backends.

For api-v1 client, group, topology, runtime-state, or database-concurrency
changes, run the focused files first and then the fixed medium-scale gate. A
mutation-path or concurrency-domain change also runs the performance gate
described above.
