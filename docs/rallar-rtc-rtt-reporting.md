# Rallar RTC RTT Reporting

This document explains how RTC round-trip time (RTT) measurements move from
Rallar browser clients to Rallar Server, how the server validates and stores
those measurements, and how the runtime bounds RTT measurement work separately
from retained RTC peer connections.

## Reporting Degree Limit

RTT reporting has its own degree limit, separate from
`rtc.maxPeerConnections`.

`rtc.maxPeerConnections` remains the browser cap for retained RTC peer
connections. It allows smooth room and overlay transitions without forcing the
browser to immediately close every inactive peer. RTT reporting uses
`rtc.rttReportingDegreeLimit` instead, so a browser can keep more RTC peers
than it actively measures.

The default RTT reporting degree is `5`, matching the default RTC topology
`degreeLimit`. API-v1 configuration requires
`RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT` to be a positive integer; invalid,
zero, negative, or fractional values fail configuration decoding. In a
lower-level shared-server composition where the server option is omitted,
`normalizeRttReportingDegreeLimit` falls back to the effective topology
`degreeLimit`, then to `5` if that fallback is invalid.

On the server that fallback is resolved per group, not once per process.
RTC-RTT has one API-v1 acceptance path on every database backend.
`install-rtc-rtt-system-topic.ts` decodes the WebSocket payload and enqueues a
durable AppInbox mutation. `rtc-rtt-app-inbox-handler.ts` verifies its authority
and asks `create-api-v1-topology-services.ts` for the candidate groups, overlay
snapshots, and reporting degree. The read-side planning filter uses the same
`readRttReportingDegreeLimit` policy: the configured
`RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT`, raised to the group's effective
topology `degreeLimit` when it is lower, so evidence for every planned edge
stays acceptable. Shared-server compositions that omit the option fall back to
each group's effective `degreeLimit`. A report whose endpoints both hold live sessions in several
groups is accepted under the largest resolved limit. Acceptance and planning
agreeing on this policy is what lets formation readiness cover a plan whose
degree exceeds the server default; see
`docs/rallar-group-formation-architecture.md`.

API-v1 reads the server runtime option from:

```text
RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT
```

Browser callers can set:

```ts
rallar.setDefaults({
    rtc: { rttReportingDegreeLimit: 5 }
});
```

or pass the same option through operation RTC options. If the browser has no
explicit RTT reporting degree, it uses the smallest `degreeLimit` among the
overlays it holds for the groups it is in — server-published or locally
bootstrapped — once at least one overlay snapshot is available
(`computeOverlayRttReportingDegreeLimit`). Before that, bootstrap selection
falls back to the shared default.

## Browser Reporting Path

RTT reporting starts on an open RTC data channel between two browser sessions.
`WebRtcHeartbeatService` sends heartbeat pings every
`defaultPingFrequencyMsecs` milliseconds, currently `5000`. Each ping payload
uses `performance.now()` as the timestamp. The remote peer responds with a pong
that echoes the timestamp, and the sender computes RTT as the rounded
difference between local `performance.now()` and the echoed value, at least 1.

`WebRtcHeartbeatService` emits a `PingResult` with the remote peer session id,
the measured RTT in milliseconds, and a per-heartbeat version counter for:

- the first three pongs after reporting starts;
- the next pong once three pings went out since the last report, so every 15 s
  while each ping is answered;
- the second pong in a row whose RTT differs from the last reported one by at
  least 10 ms and at least a quarter of it.

Every other pong only counts as an answer (decision D1464).

A peer that leaves `defaultMaxMissedPings` pings in a row, currently `5`,
unanswered is noted as silent once, at the next ping, by a local callback that
only writes a console line, and is still pinged. The next pong ends the silence and
is reported to the server (decision D1485).

`WebRtcRxStreamerService` owns one heartbeat service per RTC
peer, but only selected reporting peers are allowed to start or keep heartbeat
measurement. Peers outside the selected set can remain connected without
running RTT heartbeat work.

`WebRtcGroupManager.rttReportingPeerIds(...)` selects at most K peers for the
local session with the shared deterministic reporting policy:

- Each unordered session pair has exactly one reporter: the endpoint with the
  lexically smaller session id. The other endpoint can keep the RTC lane open,
  but does not run the pair's RTT heartbeat or publish a competing version
  stream.
- The planned overlay's `nextHopSessionIds` are preferred and sorted
  deterministically. Until a server overlay record exists, that planned overlay
  is the browser-local bootstrap overlay (`provenance: 'bootstrap'`), whose
  next hops follow the same rendezvous ranking the server's bootstrap reporting
  selection uses. Bootstrap overlays are RTT reporting evidence only; they
  never grant RTC dial permission.
- If fewer than K planned-overlay peers are available for a joined
  group, bootstrap candidates are chosen from that group's online active peers
  with a rendezvous hash of the local session, peer session, and scoped group
  key.
- Per-group candidates are de-duplicated, the local session is excluded, and a
  candidate is kept only if every other active joined group shared by the same
  pair would also pass the server reporting-edge policy. The final reporting
  set is globally capped at K for the browser session.

The browser middleware reconciles the selected set into
`WebRtcRxStreamerService`. Entering peers start RTT heartbeats if the RTC lane
is already open; leaving peers stop RTT heartbeats.

For each accepted local heartbeat result, the browser converts it into
`RttMeasurementInfo`:

- `sessionIdFrom`: the local browser session.
- `sessionIdTo`: the RTC peer session.
- `rttMs`: the measured round-trip time.
- `createdAtEpochMs`: the browser wall-clock time when the measurement was
  reported.
- `version`: the heartbeat service version for that local peer relationship.

The middleware enqueues a WebSocket AL message on `AppTopics.rtt` with
`createBrowserRttHeartbeatMessage(...)`. The message is short-lived:
`BROWSER_RTT_HEARTBEAT_TTL_MS` is `15000`. Its route uses the unordered
`pairKey(sessionIdFrom, sessionIdTo)` as the route context and the measurement
version as the route resource id, so repeated measurements for the same pair
share a stable pair identity while still carrying versioned updates.

## Server Acceptance

Browser RTT reports are proposals. The server remains authoritative. The
durable AppInbox mutation validates policy before it writes the current
runtime-state measurement, receipt, endpoint admission, and topology outbox
work in one transaction.

The RTT AppInbox mutation rejects a report with one of these policy reasons:

- `invalid-rtt`: `rttMs` is missing, non-finite, zero, or negative.
- `self-pair`: `sessionIdFrom` and `sessionIdTo` are the same session.
- `sender-mismatch`: the AL sender does not match `sessionIdFrom`.
- `non-canonical-reporter`: `sessionIdFrom` is not the lexically smaller
  endpoint that owns reporting for the unordered pair.
- `no-shared-active-group`: no active, unexpired candidate scoped group holds a
  live presence session (connected at or before the report, lease unexpired)
  for both endpoints.
- `not-reporting-edge`: in at least one shared active group, neither endpoint
  selects the other under overlay next-hop or deterministic bootstrap
  selection.
- `over-degree`: accepting the pair would put either endpoint over the
  reporting degree limit across accepted latest RTT pairs.

Accepted measurements use latest-pair semantics. The key is an unordered
session pair. Canonical reporter ownership gives that pair one heartbeat
version stream, so independently initialized counters from the two endpoints
cannot contend for the same pair and version. Newer versions win, and current
runtime-state rows expire under the RTC-RTT retention policy. A stale or
duplicate version is a no-op: it does not write measurement, receipt, endpoint
admission, or topology work. The mutation guards the pair and both
endpoint-admission rows so concurrent reports cannot exceed the reporting
degree.

## How RTT Affects Topology

`RallarRtcTopologyService` is the supported API used by composition, benchmarks, and topology work
to build overlay topology snapshots for active groups. `RtcTopologyPlanner` owns kind
selection and the no-RTT-versus-weighted planning decision; `createRtcRoomGraph` owns weighted
sparse/complete graph construction. The default active topology degree limit is `5`, configurable
through `RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT` in API-v1. The API-v1 RTT reporting limit also defaults
to `5` and is configured through `RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT`; the server never applies a reporting limit below a group's effective topology `degreeLimit`.
Lower-level shared-server compositions fall back to the effective topology degree only when the
reporting option is omitted.

For small rooms, the service selects `star` topology. For rooms at or above
`treeMinSize`, default `5`, it selects `tree`. For rooms at or above
`meshMinSize`, default `16`, it selects `mesh`. Downgrades use hysteresis: a
`mesh` group stays `mesh` until it falls below
`max(treeMinSize, meshMinSize - meshExitWidth)` (`meshExitWidth` default `4`),
and a `tree` group stays `tree` until it falls below
`max(2, treeMinSize - treeExitWidth)` (`treeExitWidth` default `0`).

A star links every session to every other, so it is planned only while the room has
at most `degreeLimit + 1` sessions, whether the configuration names `star` or the
size selects it. A larger room gets the kind its size selects, a `tree` at least.
A room set to `star` gets its star back as soon as it fits; under `auto` the way
back follows the hysteresis above (decision D1300).

The topology service has two broad planning modes:

- No RTT measurements: it uses deterministic fallback weights and optimized
  no-RTT paths for tree and mesh topology.
- RTT measurements present: a tree rebuild builds a sparse weighted candidate
  graph from accepted RTT edges plus deterministic fallback edges, capped by the
  reporting degree. If the sparse candidate graph cannot remain connected under
  the configured limit, the service falls back to the no-RTT topology plan and
  increments `weightedRoomGraphSparseFallbackCount`. If the tree built from the
  sparse graph does not reach every member, it is built again from the complete
  room graph. That can happen only when the reporting limit is above the degree
  limit: often at a degree limit of 2, rarely above it.

A mesh rebuild, and evolving an accepted layout in place (a membership change,
or the kept tree an RTT refinement weighs against its rebuild), plan over the
complete room graph instead: every pair of members is a candidate, a measured
pair at its RTT and an unmeasured pair above the slowest measured RTT. An
in-place evolution's graph also holds the members leaving in that plan, so the
repair of one leaver can read the limit of a neighbour that leaves after it;
their pairs are unmeasured, since the planner reads only the members' RTT. The mesh
insertion weighs a link from each new member to every mesh member with a free
link, and the in-place repair links only pairs that are edges of its graph, so
a sparse graph could leave either without a candidate.

Before a group recompute uses stored latest-pair RTTs, the management layer
filters those samples through the same server reporting-edge policy for the
target group. Pair-global storage can retain a sample accepted for another
room, but that sample is ignored for any later room where the current overlay
or bootstrap reporting policy would reject the pair.

The resulting overlay snapshot includes:

- `activeSessionIds`: all active sessions in the group.
- `nextHopsBySessionId`: the RTC peers each session should actively use for
  overlay traffic.
- `degreeLimit`: the server degree limit used for the plan.
- `version`: incremented when the next-hop map, topology kind, name, or degree
  limit changes, or when an active plan replaces a removed one.

Browsers receive `AppTopics.overlayTopology` snapshots over WebSocket. The
browser converts each snapshot into local `OverlayInfo`, including
`degreeLimit`, for its own session. The peer ledger holds
`overlay.nextHopSessionIds` as the steady-state desired RTC peer signal, which
`WebRtcGroupManager` reconciles and takes as the preferred RTT reporting set.

Durable config and temporary override PUT/DELETE routes go through AppInbox.
They atomically apply the optimistic state change, current idempotency receipt,
group-authority fence, generation guards, and queued `rtc-topology-recompute`
intent. Current stored rows use the canonical scoped group identity. Exact
decoders reject malformed scope, JSON, revision, causal receipt, or expiry
metadata at the corruption boundary; there is no runtime migration or alternate
key reader. Every retry re-reads active group lifecycle and authority. A
conflict rolls back the whole transaction and retries the complete
read/compute/validate/write flow. No-op receipts queue no topology effect.
Successful routes return after commit; outbox work performs recompute and
publication asynchronously and can retry independently.

API-v1 explicit REST reconfigure uses the shared recompute path: the
`RTC_TOPOLOGY_RECOMPUTE` `APP_OUTBOX` work (a `commanded` `group-revision` item)
that group-revision and RTT-refresh topology work use. `POST
/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/topology/reconfigure/requests/:requestId`
commits a recompute request through AppInbox and returns a mandatory queued
receipt. Resource-inbox outbox work then applies request-time topology options
for one recompute, resolving durable config and temporary overrides before the
same service update, validation, persistence, and overlay publication steps.
Callers use the topology read path to observe eventual completion.

## Global Graphs And Vivaldi

RTT measurement limits reduce heartbeat and accepted-measurement input from
all-pairs reporting toward `O(N * K)`, but they do not by themselves make every
graph computation sparse.

The complete Vivaldi predicted graph API still materializes all predicted
edges among Vivaldi-known nodes when callers explicitly request it. A node
becomes Vivaldi-known after at least one valid RTT involving that node is
observed.

API-v1 runs no RTT-triggered global graph recompute. The graph diagnostics read
computes the scoped global graph on demand from the complete predicted graph.
`createDegreeCappedPredictedGraph` is used only when a caller passes
`predictedDegreeLimit`, which no production caller does. It still scans all
Vivaldi-known pairs before selecting bounded output edges, so true large-N CPU
reduction will need spatial indexing or candidate sampling.

## Operational Notes

Accepted updates can still arrive in bursts when many clients open lanes. Each
accepted measurement becomes one immutable `rtt-refresh` `APP_OUTBOX` item, and
the process-local RTT refinement gate damps replanning. A group replans only
once its accumulated Vivaldi predicted-RTT movement reaches
`RALLAR_RTC_TOPOLOGY_RTT_VIVALDI_DELTA_MS` (default `5`) and
`RALLAR_RTC_TOPOLOGY_RTT_REFINEMENT_MIN_INTERVAL_MS` (default `30000`) has
elapsed since its last refinement. Skipped work completes without replanning.
Writes use conditional runtime-state guards, not locks.

`APP_OUTBOX` topology work reads the current RTC-RTT measurements for the
group's active sessions from the runtime-state repository and filters them
through the reporting-edge policy.

Star topology remains constrained by the topology selection thresholds in the
default configuration: star is used for fewer than five sessions, so each
client has at most three next hops. If an operator raises `treeMinSize`,
lowers topology `degreeLimit` or sets a room to `star`, the room's topology read
(`GET .../groups/:groupId/topology`) shows the layout that was planned, and
`kindFallback` says when it is not a star because a star exceeds the limit.

## Source Map

- `packages/shared/rtc/rtt-reporting-policy.ts`: shared canonical reporter,
  degree normalization, and deterministic RTT reporting peer selection.
- `packages/shared/services/web-rtc-heartbeat-service.ts`: ping/pong heartbeat and
  RTT calculation.
- `packages/shared/services/web-rtc-rx-streamer-service.ts`: per-peer heartbeat
  ownership and `RttMeasurementInfo` creation.
- `packages/shared/services/group-dial/web-rtc-group-peer-ledger.ts`: browser desired RTC peer
  ownership; `packages/shared/services/web-rtc-group-manager.ts`: capped RTT reporting peer selection.
- `packages/shared-web/browser/connection/initialise-browser-middleware.ts`:
  browser RTT AL message creation,
  selected-peer heartbeat reconciliation, and WS enqueue.
- `packages/shared/repository/rtt-repository.ts`: in-memory latest RTT
  repository and unordered pair key.
- `packages/shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts`:
  durable runtime-state latest RTT repository.
- `packages/shared-server/rallar-system/rtc-rtt/policy/rtc-rtt-measurement-policy.ts`:
  server-side acceptance policy and rejection reasons.
- `packages/shared-server/rallar-system/rtc-rtt/topic/install-rtc-rtt-system-topic.ts`:
  exact RTC RTT decoding and durable mutation enqueue.
- `packages/shared-server/rallar-system/rtc-rtt/inbox/rtc-rtt-app-inbox-handler.ts`:
  authority verification and read/compute/validate/write mutation entry.
- `apps/api-v1/src/composition/create-api-v1-topology-services.ts`:
  candidate-group, topology-policy, measurement persistence, and topology
  refresh dependencies.
- `packages/shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts`:
  supported topology API and process-lifecycle coordination.
- `packages/shared-server/rallar-system/topology/planning/rtc-topology-planner.ts`:
  topology kind and no-RTT-versus-weighted planning decisions.
- `packages/shared-server/rallar-system/topology/planning/create-rtc-room-graph.ts`:
  RTT-weighted sparse/complete room graph construction.
- `packages/shared-server/rallar-system/topology/planning/compute-no-rtt-topology-next-hops.ts`:
  deterministic no-RTT dispatch, star/mesh calculation, and canonical output translation.
- `packages/shared-server/rallar-system/topology/planning/compute-no-rtt-tree-next-hops.ts`:
  deterministic no-RTT tree construction and distance state.
- `packages/shared-server/rallar-system/topology/planning/update-no-rtt-tree-attachment-selection.ts`:
  no-RTT tree parent and nearest-vertex selection policy.
- `packages/shared-graph/graph/vivaldi.ts`: complete and degree-capped Vivaldi
  predicted graph builders.
- `packages/shared/api/overlay-topology.ts`: overlay snapshot and per-session
  `OverlayInfo` conversion.
- `apps/api-v1/src/configuration/api-v1-configuration.ts` and
  `apps/api-v1/src/configuration/decode-api-v1-configuration.ts`: current
  API-v1 topology and RTT reporting configuration contract and validation.
