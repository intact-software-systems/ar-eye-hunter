# ALM complete product description

Review date: 2026-09-05

Reviewed source: `cfcc9a6c7` (`main` after PRs #731 and #729; markers refreshed 2026-10-29, originally
written against `02d65ac4a`). That was the last reading of the whole document. Since then a
pull request has restated the blocks it knew its change touched, and not every change was
caught: #869 moved the durable send's pin and left this document's line, corrected on
2026-11-27. A block is no more current than the last pull request that changed it.

Related documents: [delivery roadmap](./alm-improvement-plan.md),
[persistence and performance QoS plan](./alm-qos-product-plan.md),
[publication QoS and pub/sub addendum](./alm-publication-qos-addendum.md), and
[first hosted campaign targets](./alm-first-hosted-campaign-targets.md). The per-slice design
proposals, the static audit, the assessments and the S2 diagnosis were deleted after Release 8
completed and are in git history before `cfcc9a6c7`.

Status markers in this document describe the current implementation:

- **CURRENT** — the capability exists end to end.
- **PARTIAL** — important behavior exists, but the product guarantee is not
  complete or is transport-specific.

Unmarked normative prose describes the intended complete product. This is a
product description and completion contract; the roadmap owns sequencing. By
roadmap decision D5 every capability declared here is in scope, including the
broader audience, leader, fencing, and ownership features; none waits for a
consumer decision.

## Product proposition

ALM is Rallar's transport-neutral application message protocol. An application
describes one logical message and its delivery semantics; ALM validates,
authorizes, routes, admits, sends, observes, repairs, and retires that message
consistently whether its selected transport is RTC or WS.

ALM does not hide meaningful differences between transports. RTC can provide
low-latency peer/overlay delivery and explicit congestion outcomes; WS can
provide server-routed delivery and authoritative audience resolution. ALM owns
the shared meaning of identity, routing, expiry, ordering, reliability,
acknowledgement, repair, deduplication, supersedence, ownership, lifecycle, and
observability.

The product promise is:

> A caller can know what ALM accepted, what transport accepted, what logical
> audience acknowledged, what was retried or repaired, and why a message was
> dropped—without changing semantic meaning between RTC and WS.

Normal operation is optimistic and permissive: valid work can progress with
available authorized routes while delayed observations catch up. Harmless
duplicates and stale replaceable values are no-ops. Missing authority is a
bounded recovery condition, not permission to deliver and not automatically a
permanent denial. A slow participant does not hold up delivery to everyone else.

## Product boundaries

ALM owns:

- the `ALMessage` wire envelope and compatibility version;
- bounded validation and transport identity binding;
- transport-neutral QoS normalization and explicit downgrade/rejection;
- logical audience and route semantics;
- admission, deduplication, ordering, supersedence, and expiry;
- send/queue/acknowledgement/repair lifecycle outcomes;
- volatile and durable delivery state;
- RTC overlay forwarding and WS routing adapters;
- cross-transport conformance and diagnostics.

QueueBox owns queued execution, reservations, redelivery, and scheduling. ALM
supplies message decisions through a visible read/compute/validate/write-or-send
flow: one bounded read owner, pure value-only compute, pure validation returning
the existing `Either`, and an effect boundary that does not mutate the computed
value. Existing QueueBox and transport callbacks remain in the owned shell.
The roadmap's [implementation and reuse guidance](alm-improvement-plan.md#implementation-shape-and-existing-foundations)
defines the concrete library boundaries. No new foundational or third-party
library is currently required; a demonstrated gap is discussed with the user
before introducing one.

ALM does not own:

- game or document authority;
- domain payload validation beyond selecting the registered schema decoder;
- room membership truth or principal truth (it consumes authoritative snapshots);
- simulation state, CRDT conflict resolution, or presentation smoothing;
- a promise that every requested QoS is available on every transport.

## Core experience

```text
construct -> validate -> authorize/normalize -> admit -> dispatch
                                                    |
                                      observe/ack/retry/repair
                                                    |
                                        delivered/expired/failed
```

A caller receives a stable message ID immediately and can observe a staged
result:

1. `rejected` — malformed, oversized, proved unauthorized, or an unsupported required
   guarantee. Missing authority/route and temporary capacity produce distinct
   bounded waiting, recovery, or capacity outcomes; terminal deadlines remain explicit.
2. `accepted` — admitted under an explicit effective policy.
3. `queued` — pending transport work has an owner and the promised volatile or
   durable retention policy; queueing alone does not imply persistence.
4. `transport-accepted` — RTC/WS accepted the bytes. This is terminal success
   only for best-effort; a reliable send remains pending logical acknowledgement.
5. `acknowledged` — the requested logical receiver, frozen complete audience,
   or authoritative leader confirmed. Hop/subtree progress is nonterminal unless
   it proves the full logical acknowledgement obligation.
6. `expired`, `superseded`, `failed`, or `cancelled` — terminal without the
   requested acknowledgement.

Every terminal outcome preserves submitted, confirmed, and unconfirmed evidence.
A lost receipt does not establish non-delivery. Cancellation stops remaining
owned attempts; it does not retract remote delivery or undo application work.
An expired or cancelled room notification can still have confirmed recipients.

**CURRENT — S1, result stages:** `send()` returns a delivery handle before
admission resolves. Its states are `submitted`, `rejected`, `pending-authority`,
`accepted`, `queued`, `transport-accepted`, `acknowledged`, `expired`,
`superseded`, `failed`, `cancelled` and `unobservable`. `cancel()` stops the
remaining owned attempts and ends the message where it is stored, so a reloaded
page and the session's other tabs send nothing more for it (D752). The
admission-snapshot send result is deleted (D14).

## Envelope and compatibility

Every message has:

- a version, globally unique message ID, sender timestamp, stable sender ID, a
  required trace ID, and an optional session ID;
- a mandatory topic/context/resource route;
- an optional logical target and optional forwarding hints;
- hop/time/freshness constraints;
- optional ordering epoch/key/sequence;
- explicit delivery, acknowledgement, ownership, and QoS requests;
- optional request/reply correlation;
- a registered payload type and JSON payload;
- bounded provenance and diagnostics.

Unknown envelope versions and unknown mandatory fields fail closed. Optional
extensions are introduced only through a versioned compatibility rule. All
identifiers, arrays, payloads, gap windows, and total envelopes have documented
byte/count bounds.

**CURRENT — bounded envelope:** The versioned envelope, one decoder, the resource
ceilings in
[`al-message-resource-limits.ts`](../../packages/shared/al-contracts/al-message-resource-limits.ts)
with UTF-8 byte accounting, and validated control payloads exist since the first
release. Authenticated RTC relay provenance remains PARTIAL (S2) for members
frames; a granted publication carries its original publisher's signature (S3
below). R2 renamed the
membership-epoch field to the group-state roster version it fences on
(`targets.rosterVersion`) and bumped the envelope to v3
(`AL_MESSAGE_ENVELOPE_VERSION`). I1b-i made the trace required and bumped the
envelope to v4; an envelope of any other version is refused `unsupported`.

**CURRENT — I1b-i, trace identity:** Every envelope carries `id.traceId`, one
string of 1 to 128 characters from `[A-Za-z0-9_-]`, so a UUID fits.
[`al-trace-id.ts`](../../packages/shared/al-contracts/trace/al-trace-id.ts) owns
it: `newALTraceId()` mints a UUID, and `decodeALTraceId` refuses an absent trace
`missing` and a bad one `malformed`. The persisted validator and the inbound
decoder require it, so a foreign trace that is too long or malformed is refused.
`buildALMessage` mints one only when the caller passes none. The outbound identity
hashes the trace, so it is fixed before first admission, and retries, fallback,
repair and checkpoint restore carry it unchanged. One trace has three carriers:

- the HTTP request header `x-request-id`, which the browser mints per request,
  or takes from the caller's `traceId` request option, and the api-v1 timing
  middleware validates, mints when absent or invalid, records as the timing
  `requestId` and echoes on the response;
- the AppInbox command envelope's `id.traceId`, while the stored command and its
  idempotency identity never carry it;
- `id.traceId` on every publication, reply and control the server mints for that
  command; a reply carries its request's trace and a control its subject's.

A WS-origin command carries its inbound envelope's trace. Only a server action
with no request behind it mints a trace, at its enqueue or publication boundary:
the sweeps, the timers, the topology work cycle's derived commands, the topology
planner's local publication, replay repair, reconnect hydration and a socket
close. The audit stamp is the trace: a group or client event names the trace of
the request (HTTP `x-request-id` or WS envelope) whose command ran. The request
bodies carry no trace, and `AuditStamp.traceId` stays `string | null` only for
rows written before I1b-i. A persisted envelope from before version 4 is
refused, with no backfill; a stored topology publication without a trace is
corruption, like any other publication that does not decode. An open tab on a
pre-v4 bundle must reload: the server refuses its version-3 frames and the tab refuses the server's
version-4 frames. `id.sessionId` is unchanged: the topology hydration unicast
stamps it and the browser compares it.

## Validation, trust, and authorization

ALM validates at every trust boundary:

- builder input before serialization;
- browser RTC objects before policy/admission;
- browser WS objects before policy/admission;
- server WS ingress before routing;
- persisted records before replay;
- control payloads before control-state mutation.

Transport identity is authoritative at each immediate hop. RTC relays preserve
the original `id.senderId`, so equality between that origin and the channel peer
is not a valid relay check. A receiver authenticates the immediate peer and
validates the declared origin, relay, recipient, and route against matching
server-provided room authority, which for the overlap the server states at
connect also covers the layouts the accepted one replaced. Diagnostics never grant authority. Browser WS
receives only server-validated envelopes, and server WS binds new senders to the
authenticated connection or an explicitly authorized server/system identity.
ACK/NACK/repair identities must agree with the envelope, target, transport peer,
and tracked message audience. A granted publication over RTC also carries a
signature by its original sender's session, which every relay and receiver
verifies against its own room snapshot (D512–D515); a members frame carries
none.

Domain topic registries add payload schema, maximum size, authority, scope,
fanout, and allowed QoS. Fanout is the topic's declaration, never derived from a
message's QoS; a topic that declares none takes the router's `live-only` default
(D99). Unknown topics follow an explicit deny/allow policy.
Room delivery requires sufficient matching server-provided authority; it does
not require a new server round trip for every message. Missing/stale evidence
can trigger bounded refresh or authorized alternative routing. Pending intake
cannot deliver, forward, grant authority, or reserve a claimed dedup identity.
Authenticated server state/topology bootstrap has its own explicit authority so
receiving a snapshot does not require already possessing that snapshot.

**PARTIAL — live trust boundaries:** Server WS decodes envelopes, authorizes
rooms with and without a snapshot floor, and answers with an advisory NACK;
browser RTC and WS decode live messages once at ingress; control payloads are
validated by
[`al-control-value-codec.ts`](../../packages/shared/al-contracts/al-control-value-codec.ts)
before dispatch; unknown controls cannot create pending work. An ACK names the
message's origin and the logical recipient it speaks for (S2c-i; the id is
`al.control.ack.v3` since Slice 8), and RTC peer ingress refuses a room
multicast that carries no frozen audience (S2c-ii).

**CURRENT — #566, connection scope at WS ingress:** a WS connection's scope is
the `applicationId` and `workspaceId` of its socket URL, or the default scope when
the URL names none. A message whose `targets.groupRef` or principal scope names
another scope is refused before routing, with a NACK the origin can read, as the
S3c-i addressee refusal is (D100). For a room or unicast message the wire
`targets.groupRef` is the scope authority; only a row that names no room keeps a
stored recipient scope (D101). A raw server outbox row that no ALM admission wrote
is delivered only with producer provenance; a unicast server publish that names no
room and carries no scope fails typed, and a server publish that names a room and
also passes a scope is refused (D103).

**CURRENT — S2-i, publication grants:** a room topic can restrict who publishes
and who receives to exact grants: one per `GroupRef` × principal × topic, naming
`publish`, `subscribe` or both, kept as one row per principal of
`group-state:publication-grants` with at most 64 exact `app.*` or `room.*`
topics
([`group-publication-grants.ts`](../../packages/shared/api/group-publication/group-publication-grants.ts),
D484). There is no wildcard, implicit or role-inferred grant, and a principal
without a row holds none. Owners and admins grant and revoke through AppInbox and
REST, an admin governing regular members only; a 65th topic is refused
`capacity`, a spectator is never granted `publish`, and a change-less command is
a no-op (D492, D495). A grant write bumps the group's `snapshotVersion` alone, so
no roster floor trips and nothing replans (D484, D493). Leave, remove, ban and any
membership write out of `active` delete the row in the same write, so a rejoin
starts without one; retirement deletes the rows; an archived, expired or deleted
group keeps them and holds no effective grant (D485). The snapshot, its delta and
the `publication-grant-changed` event carry the rows, and
`resolveGroupPublicationPermissions` reads the effective permission, never
`publish` for a spectator or anything for a non-active member (D488, D501). A WS
topic opts in with `participation: 'granted'`, which requires `scope: 'room'`;
every other topic, implicit ones included, is `members` and keeps today's
audience (D486). On a granted topic one pure `computeRoomPublicationAdmission`
([`compute-room-publication-admission.ts`](../../packages/shared-server/rallar-system/websocket/room-publication/compute-room-publication-admission.ts))
admits a session holding effective `publish`, or a server producer the topic's
`serverProducerIds` lists (else `topic-not-granted`), and its audience is the
live sessions of the principals holding `subscribe` that elected to receive it
(S2-ii, below), narrowed by targeting. The room authorizer runs it at socket admission, pending replay, inbox dispatch and
`route`; a proxy's result is admitted on the original sender's grant for the
result topic (D487, D496, D497). A refused session is NACKed `no-publish-grant`
at socket admission and at `route`, terminal on its handle whatever the receipt;
a pending replay or an inbox dispatch drops a refusal without a NACK. A
granted-topic message that names no room is refused `unsupported`, and the
process-local target resolver resolves no granted topic. Every outbox dequeue,
cluster send, repair and awaited-connection send of a granted row re-checks its
captured audience through an asynchronous port over one version probe in that
step (D498): a revocation, departure or lease lapse committed before the probe
is honoured by that step, the declared leak window is one in-flight send, and
no granted-topic decision reads the 60 s TTL cache. A failed probe leaves the row
to its retry; a step that finds no current room snapshot completes the row with
no recipients. The receipt never shrinks: a recipient revoked after admission
stays expected and reads unconfirmed. api-v1 installs its granted topics from
`grantedWsTopics` (D499). Over RTC a granted topic rides as a signed audience
its origin freezes: a room multicast, a listed or principal room send or a peer
send (D491; S3 and S6 below).

**CURRENT — S2-ii, session subscriptions:** holding `subscribe` makes a
principal eligible; a session receives a granted topic only after it elects to,
with a leased subscription asserted by its current connection generation. One
row of `group-state:subscriptions` per (group, session, topic)
([`group-topic-subscriptions.ts`](../../packages/shared/api/group-publication/group-topic-subscriptions.ts))
names the principal, the asserting `connectionGenerationId`, the lease's end and
the admitting group revision, and the 120 s lease is its store expiry (D489,
D502). The self-session `subscribe` and `unsubscribe` routes take
`{ topicId, connectionGenerationId }` and answer `subscribed`, `renewed` (the
same generation again, extending the lease), `unsubscribed` or `not-subscribed`;
a subscribe is refused `no-subscribe-grant`, `stale-generation` or
`no-live-session`, the generation matched as a value against the session's live
client-state rows, and only the row's live generation releases it (D503, D507).
The write is the row alone: no event, no group revision, no delta, nothing
replanned. A revoke of `subscribe` and every departure delete the rows in the
same write; a grant that adds `subscribe` and a write that activates the member
delete a row a cross-server race left; retirement deletes them (D504). On a
granted topic the server reads the topic's rows and the sessions' live
generations in one fresh statement beside the probed snapshot, never through
the cached snapshot, and the audience is the live sessions of active members
holding effective `subscribe` whose leased row a live generation of the session
asserted, narrowed by targeting and the leader, on every pass and for live-only
sends, the cluster's live notice and the outbox alike (D508). Each recipient's
generation is captured in the outbound policy and compared at dequeue, repair
and the awaited-connection send, so a reopened session never inherits an old
row's obligation; an empty audience is admitted with zero recipients, a leader
without a subscription is NACKed `no-leader`, and a room unicast to an
unsubscribed session `unauthorized`. The browser room facade exposes each
member's effective `topicGrants`, the session's `topicRole(topicId)` and the
owner and admin workflows `rooms.grantTopic` and `rooms.revokeTopic`; a granted
channel's `subscribe(listener)` returns a `RallarTopicSubscription` token
(`pending`, `active`, `refused`, `lapsed`), counted per tab, room and topic,
renewed on the heartbeat cadence, re-asserted under the new generation when the
socket reopens and released at session end (D490, D509). Since #785 the
reopened socket also restores the session's presence in the room the page
selected (D506, D531), so the reopened session receives granted publications
there again. **Limit:** the
four-role cells run on the local lane only (D505).

**CURRENT — S3 and S6, restricted RTC parity:** a granted room multicast and,
since S6-i, a granted listed, principal or peer send ride RTC, receipted or not,
under `rtc` and `rtc-with-ws-fallback`. The origin freezes it to the live
sessions whose principal holds effective `subscribe` in its cached snapshot,
narrowed to the list, the principal's sessions or the one peer, a peer send
riding as a multicast of one, and signs it once at RTC carrier admission with a detached ECDSA P-256
signature
([`ecdsa-p256-signature.ts`](../../packages/shared/signature/ecdsa-p256-signature.ts))
over the domain-tagged, positional canonical JSON of the envelope's signed
fields
([`al-publication-proof.ts`](../../packages/shared/al-contracts/publication-proof/al-publication-proof.ts));
the relay-mutable `forwarding`, `constraints.ttlHops` and `diagnostics`,
`id.traceId` and the `audit` and `proof` sections are excluded, and no stage
after the signature may change a signed field (D514). The key pair is the
session's, kept in the browser's IndexedDB and shared by its pages, and its
public half rides the session's presence row as `publicationKey`, reaching
members on the snapshot and its delta and leaving with the session; a key-only
change replans no topology (D512, D513). Every relay and receiver judges a
granted frame against its own readable room snapshot, at least as new as the
frame's signed `targets.snapshotVersion`, before forwarding or delivering it
([`compute-rtc-publication-admission.ts`](../../packages/shared/multicast/publication/compute-rtc-publication-admission.ts)):
a missing proof, an invalid signature, an unbound target, a publisher without
`publish` or no readable snapshot drop it `unauthorized` with no NACK and no
forward, and an unknown key or a newer authority drop it `not-yet-in-sync`
after one refresh. Relays need membership only; a session delivers only with
`subscribe` and an active token (D515, D516). A topic is granted at a page
exactly when the server declares it granted: the page reads the server's topic
policy in `/api/config` at each connect (A7, which replaces D517's two
inferences), so a raw `messages.rtc.send` on it obeys the same rules, and a
grant on a topic the server does not declare granted restricts nothing on
either carrier. A frozen recipient
without `subscribe` or an active token forwards, delivers nothing and answers a
`not-subscribed` NACK for itself, which relays carry to the origin per logical
recipient; the receipt records it outside the audience, neither confirmed nor
unconfirmed, and completes once every expected recipient is confirmed or outside
and one is confirmed (D518).
A stored granted publication is repaired, re-planned and dequeued only while
the origin's snapshot still grants it `publish`, a revoke ending the handle
`rejected` `no-publish-grant`, and a responder repairs only toward a frozen
recipient still holding `subscribe`; nothing re-signs (D519). Under `receiver`
and `leader` a counted recipient's ACK and NACK on RTC carry its signature, and
the origin counts them only after verifying it against the key it froze for that
recipient when it froze the audience (Slice 8, D582–D587). **Limit:** the
payload is not confidential from relays (D520); an exclusions-only, `world` or
exclusive granted send, one whose frozen audience passes the room limit of 256,
and a `group-leader` send whose director holds no `subscribe` are
RTC-`unsupported`, and `ws-then-rtc` sends granted messages over WS; a named
session without `subscribe` is left out silently, and a receipted peer send to
one, or to the sender itself, is refused `unauthorized` under `rtc` by the
origin from its cached snapshot, so a stale snapshot refuses what WS would
deliver, and under `rtc-with-ws-fallback` goes to WS, whose server decides;
after a hand-over the WS server keeps a frozen session that never subscribed
expected and unconfirmed until the deadline; the `granted-rtc` and four-role
cells run on the local lane only (D521, D558).

## Logical audiences

### Unicast

One logical recipient. A transport may route through an authorized next hop,
but only the addressed recipient delivers locally.

**CURRENT** for basic RTC and WS routing. **CURRENT — S3c-i, addressed WS sends:** a unicast may name its room; the
room's authority admits it and the room's router delivers it, and a `receiver` unicast's receipt is its addressee's
own ACK, counted by the server over one member (D53, D71). A client addresses the server itself with a unicast to
the server peer id `/api/config` names; the server's own ACK is that receipt, meaning the server admitted the
message, not that the application applied it (D76). **CURRENT — S3c-ii, addressed sends on every carrier:** a typed
send names one peer with `{ peerId }`; on RTC the unicast travels directly to its addressee and is never relayed
(a granted channel's peer send is frozen as a multicast of one and relayed as one, D552), and on `rtc-with-ws-fallback` it is handed to WS inside the deadline (D75). A send to the server peer id travels WS
only. `ws-then-rtc` does not take a peer (V1).

### Multicast

A scoped `GroupRef` names the logical group. Audience selection uses an
authoritative membership snapshot. A supplied `targets.minSnapshotVersion` prevents a
receiver or relay with stale group state from silently accepting or forwarding.
The origin requires valid current room and routing authority and preserves the
recipient floor on the message; the floor does not raise the origin's own
snapshot requirement. Every room send is fenced on the group's roster: it
carries the sender's cached `rosterVersion` beside the floor, and a receiver
delivers it only at or beyond that roster with the sender still an active
member. The outcome
identifies the authority snapshot used. For a
reliable send, the logical audience is frozen at admission: joins do not expand
it, and departures do not silently reduce the success requirement.

**PARTIAL:** RTC uses current group peers and overlay next hops when its
group/overlay context resolves; WS has room snapshot authorization with and
without a supplied floor; a message that lacks fresh authority is retained as
pending work and replayed against current authority rather than dropped.

**CURRENT — S2, frozen audience:** A room multicast's logical audience is frozen
at admission on both carriers and travels with the message as `recipientPeerIds`
at the room's `snapshotVersion`: the RTC origin freezes it from the sessions its
room authority admits, the WS server at its admission stamp, and a message that
falls back from RTC to WS keeps its frozen set narrowed to what the server
authorizes. A `receiver` receipt expects exactly that audience; joins do not widen
it, and a session that leaves stays expected and reads unconfirmed.

**CURRENT — R2, fencing:** Every room send -- RTC multicast, WS room broadcast,
and the room broadcast a fallback send becomes -- carries `targets.rosterVersion`
from the sender's cached room snapshot beside `minSnapshotVersion`, never a
caller-invented value. A receiver behind either stamp refuses `not-yet-in-sync`
and the existing bounded catch-up applies: the RTC receiver NACKs, refreshes
once and re-admits once while the sender retries, and the WS server retains the
send as a pending admission, NACKs it advisorily and re-authorizes it every
50 ms until the floor is met or the deadline passes. At or
beyond the stamps, a sender whose member is absent or not `active` is refused
`membership-fenced`, NACKed on both carriers; from the WS server the sender's
handle reads `rejected` (`relay-rejected` with that reason) when it holds no
receipt row yet, and an RTC room send hears a peer's fence only through a
tracked receipt, which ends `receipt-exhausted` with `hop-refused`. WS is fenced at the server,
whose receiving clients trust it; server-originated room publications carry no
fence. The conformance lane runs `fenced-delivery` and `fenced-catch-up` over
`ws` and `rtc` and `fenced-rejection` over `ws`; the RTC peer's fenced refusal is
proven by unit tests, since a sender's own room authority refuses its send once
its cache holds the move.

### Broadcast

Broadcast scopes have distinct semantics:

- `room`: live sessions in one scoped room/group;
- `principal`: the principal's live sessions in the addressed room (the server's
  state-sync fan-out to a principal's co-group sessions is not a client audience);
- `world`: every authenticated live connection in the sender's authenticated scope
  (application and workspace);
- `all`: every authenticated connection the server holds, across scopes: a server
  and proxy audience, refused from a client.

Exclusions are applied after authoritative audience resolution. A sender may name
a fixed audience inside its room (`recipientPeerIds`), resolved to the room's live
sessions; a server captures the same field for replayable authoritative work;
neither expands authority beyond the room.

**CURRENT — A1, audiences with carrier parity:** each scope has the one meaning
above on both carriers (D156). `principal` and a fixed list are room audiences:
the browser's `principalId` and `recipientPeerIds` (on `messages.rtc`,
`messages.ws` and the room channel) narrow the room's audience at the sender's
snapshot, the RTC origin freezing the narrowed audience on its multicast and the
WS server admitting it as the room audience, so `receiver` and
`all-logical-recipients` receipts, the roster fence and repair work as for any
room send; a list holds at most 256 sessions, and a listed session outside the
room is dropped silently. The shared planner delivers a room broadcast that
carries `recipientPeerIds` only at a listed session (D159, D160). RTC carries
room, principal and list audiences and refuses `world` and `all` `unsupported`,
so the browser sender routes a `world` send to WS at once on
`rtc-with-ws-fallback` and `ws-then-rtc`, and on `rtc` the send ends `rejected`
with that refusal: carrier-unsupported is the existing typed refusal, not a new
state (D157). WS ingress binds a client's `world` broadcast to the connection's
authenticated scope, on every instance through the scoped cluster notice,
requires a client's `principal` broadcast to name its room, and refuses a
client's `all` `unauthorized`; `world` keeps `ack: 'none'` (D158). The
conformance lane's `same-principal` family, which signs the sender's principal
in on a second agent, runs `principal-delivery`, `fixed-list-delivery` and
`world-routing` over `ws`, `rtc` and `rtc-with-ws-fallback`; a client's `all`
is no browser input, so its refusal is pinned at the server, the RTC origin and
the browser validator rather than in a lane cell; manifests 18 and 22 are
unchanged (D161). A server-originated principal publication was carried to A2a,
where Relic's hunter event is the first (D168); the deployment-wide principal
audience stays state-sync (D163).

## Transport selection and parity

ALM supports RTC and WS as first-class carriers.

- RTC is preferred for eligible low-latency room/peer data when a policy-
  compliant data-channel lane and route are ready.
- WS is preferred for server-authoritative routing, offline/durable server work,
  and topics that require centralized authorization.
- A caller may require one transport, prefer one with an explicit fallback, or
  let a topic policy select.
- Fallback never duplicates logical ownership: a message ID has one lifecycle,
  deduplication domain, acknowledgement obligation, and terminal outcome across
  transport attempts.
- A transport switch preserves expiry and correlation identity (I1a: the envelope's
  `actions` ride every re-shaping of the first envelope) and trace identity (I1b-i:
  the envelope's `id.traceId` rides with it); ordering and supersedence tracks
  are per carrier runtime, so a message handed to another carrier leaves its
  track on the first.

**CURRENT:** Both RTC and WS use the AL envelope and core admission runtimes.

**CURRENT — one fallback lifecycle (S3b):** the browser sender reuses one envelope, identity, and
deadline for the fallback carrier. At admission it falls back on every `unroutable` reason (`no-route`,
`circuit-open`, `rate-limited`) and on `refused/unsupported`. After admission an `rtc-with-ws-fallback`
message whose RTC leg settles `not-ready` three times in a row, spends its `not-yet-in-sync` budget or runs
out of receipt retries is handed to WS once, inside its unchanged deadline: the RTC owner ends its work
without a `cancelled`, the same envelope is admitted on WS, and the handle records a `carrier-fallback`
evidence row; receipts of the left carrier no longer move the handle (D56, D63–D66). One inbound store
per session is shared by both carriers (D20, D54), so the second copy meets its first admission, and
every member of the frozen audience, relay or leaf, sends its own ACK again over WS: the receipt the WS
leg needs (R-S3b-1, R-S3b-21). Limits:
`ws-then-rtc` falls back at admission only, and a durable RTC message resumed after a reload has no handle
(D64); since T1 slice 4 (#1122) a resumed `local-outbox` one hands over and states its end by the
`resumed-send-outcome` diagnostic, and since T1 slice 5c (#1142, D1096) a resumed `local-checkpoint` one
does too. A message that handed over before the reload is ended on the carrier it left, so
that carrier resumes nothing for it (D752).

**CURRENT — #566, RTC authority gaps and redial:** a gap in the room authority an RTC send needs (no room
snapshot, a room that is not `flowing`, no accepted layout or a `bootstrap` one, presence that moved while
there is no overlay, an overlay that is neither the accepted layout nor the one the page holds until that one arrives,
D1439) means RTC cannot carry the send now, never
that the send is unauthorized. The send's strategy decides what the gap does: `rtc-with-ws-fallback` hands
it to WS at admission (`no-route`) or, for a copy already prepared, after three `not-ready` attempts; `rtc`,
and the RTC leg of `ws-then-rtc`, hold a durable send (a volatile one reads `no-route`, unless it can go over the layout the page holds, D1439): it reads
`accepted`, states one `not-ready` attempt per claim, has no receipt row until copies are planned, and ends
`expired` at its deadline unless the accepted overlay returns first. A peer unicast keeps its ordinary
admission (`deferred` while there is no room snapshot); only its dispatch sees the gap, as `not-ready`. Relays plan a forward over the accepted
overlay, or the one held until it arrives, and over each layout it replaced, for the first half of the overlap the server states
at connect and longer while a page needs that layout (D1439). The send-time
check of a prepared copy held `not-ready` and of a targeted repair reads the accepted layout and every replaced layout of the chain whose
own overlap is open, so either can go to a replaced-layout neighbour in the second half. A re-plan that states no ACK tracking keeps the receiver set captured at admission. Only an overlay
that is explicitly foreign or inactive for the message's room, or the room authority's own refusal (an
inactive or expired room, session or member), is refused `unauthorized` (D96). Offer and Answer
are correlated by `offerId` (D97), and a peer that reloads inside the overlay grace is redialled by the
offering side in the same reconcile pass instead of waiting for the 30 s establishment timeout; the redial
keeps the peer's attempt budget, which is not reset, so it counts as an attempt (D98). An old offer applied
after the new one still waits for that timeout.

**CURRENT — F1, conformance contract:** The `alm-conformance` lane
(`tests/playwright/rallar-black-box/full-stack-alm-conformance.spec.ts`) runs each scenario family
under `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/` over `ws`, `rtc` and
`rtc-with-ws-fallback` and asserts the same logical outcome on every carrier a scenario names. It
runs its `smoke` scope as the required `alm-smoke` lane of the Release Gate, and its `full` scope on
the PostgreSQL API as the required `alm-full` lane, on every pull request that can change the lane.
`.github/workflows/alm-conformance-observation.yml` runs the `full` scope again on `main` pushes and on
dispatch, an observation nothing waits for.

## QoS negotiation

A message carries a requested policy. The local transport adapter contributes
capabilities, authorization, and live state. ALM produces an effective policy
and a machine-readable list of defaulting, clamping, upgrading, downgrading, or
unmet requirements.

The effective policy is frozen for an admitted attempt or explicitly revised by
a recorded fallback/repair transition. A transport cannot silently claim an
unsupported guarantee.

**CURRENT — S3a, the purpose table and carrier capabilities:** A typed channel
declares `purpose: 'command' | 'notification' | 'live'` (required), and the
purpose table in `al-contracts`
([`AL_CHANNEL_SEND_DEFAULTS`](../../packages/shared/al-contracts/resolve-al-channel-send-defaults.ts))
fixes the channel's send defaults (D52):

| Purpose        | Reliability     | Ack                      | Deadline | Durability |
| -------------- | --------------- | ------------------------ | -------- | ---------- |
| `command`      | `at-least-once` | `receiver`               | 30 s     | `volatile` |
| `notification` | `at-least-once` | `all-logical-recipients` | 30 s     | `volatile` |
| `live`         | `best-effort`   | `none`                   | 1 s      | `volatile` |

The two acks are one frozen-audience algorithm (D41). A `world` or `all`
broadcast names no logical audience, so it keeps `ack: 'none'`; a principal or
listed room broadcast has its narrowed room audience (D159). The
2-second ACK timeout and three receipt retries are the at-least-once
normalization defaults these fields select. A channel may declare `durability`,
and a send may override each field, durability through `qos.durability`. `realtime` is refused at a typed channel and
the colliding `'realtime'` typed-send strategy is retired. Each carrier — the WS
client, the RTC overlay and the WS server — owns its capability declaration
([`al-carrier-capabilities.ts`](../../packages/shared/al-contracts/al-carrier-capabilities.ts):
the default set plus `receiver`), and its composition root installs it under the
application's QoS provider, whose own capabilities override the carrier's. The
`unsupported` ack refusal reads the carrier's own declaration.

**CURRENT — S1-i, the live purpose and the publication stage:** a `live` channel
declares a required `publication` policy, `{ cadenceMs, retainNewest, drain: { messages, bytes } }`,
each field a positive safe integer within `AL_PUBLICATION_POLICY_LIMITS` and none
with a product default
([`al-publication-policy.ts`](../../packages/shared/al-contracts/publication/al-publication-policy.ts));
`publication` on another purpose, a live channel without one, or a live channel
with a durability other than `volatile` is a definition issue (D466). Each live
send names the `resourceId` of its stream and is refused `missing-resource-id`
without one; a live send that asks `at-least-once`, a receipt, `seq` or
`orderingKey`, an exclusive claim, a supersedence or a durability other than
`volatile` is refused `unsupported` before a handle opens (D467, D471). The
sender stamps `latest-wins` supersedence on the stream key, so a late copy is
also conflated at admission and on receipt. The browser dispatch stages the
send in its connect's
[`ALOutboundPublicationStage`](../../packages/shared/alm/outbound/publication/al-outbound-publication-stage.ts)
instead of writing a leg, and the handle reads `staged`. A value staged on a
stream that already holds `retainNewest` values displaces the oldest, which
settles `superseded`; a
value whose deadline passes staged settles `expired` with no attempt; a value
heavier than `drain.bytes` is refused `oversized`. At each cadence boundary of
its lane an opportunity admits at most the drain budget, each stream oldest
first, through today's carrier admission; a late engine pass runs one
opportunity, never a catch-up burst (D468–D470). The stage runs as one task on
the connect's queue engine, stops when the connect's settlement epoch closes,
and settles what it holds `skipped`/`disposed`.

**CURRENT — S1-ii, bounds, fairness, cancellation and the WS refusal:** one
ledger per connect's stage counts its streams, staged values and staged bytes
across its lanes against `AL_PUBLICATION_STAGE_LIMITS` (64 streams, 1 000
values, 4 MiB per session,
[`al-publication-stage-limits.ts`](../../packages/shared/al-contracts/publication/al-publication-stage-limits.ts)),
read after retention would displace; a value that would still pass a limit is
refused `capacity` with the `limit` it would pass (`streams`, `staged-values`
or `staged-bytes`) and ends `rejected` with no attempt (D477). Each lane keeps a
cursor, so an opportunity starts at the stream after the last one it served and
no stream starves its siblings under the drain budget; lanes stay independent,
each with its own cadence and budget (D478). `cancel()` on a staged value
removes it from its stream and settles it `cancelled` on the stage, before any
carrier; a value an opportunity already selected is its carrier's to cancel. A
live send whose policy differs from its lane's reconfigures the lane at once:
each stream is re-trimmed to the new `retainNewest` (the displaced settle
`superseded`), a staged value heavier than the new `drain.bytes` settles
`refused`/`oversized`, and the next boundary moves to the earlier of the
scheduled one and the last opportunity plus the new cadence, never a second
dispatch (D479). Each value's outcome on the stage (`staged`, `superseded`,
`expired`, `refused` with its limit, `cancelled`) is one payload-free
`publication-staging` diagnostic beside each opportunity's
`publication-opportunity`, and `rallar.messages.readUsage().publication`
reports the stage's lanes, streams, staged values and bytes, its limits and
its cumulative counters, recorded by the black-box `stats` command as
`stats.rallar.alm.publication` (D480). The WS server refuses a volatile,
best-effort, latest-wins publication on a topic whose effective fanout is
`outbox` (the topic's own, or a matching proxy rule's) at ingress with code
`unsupported` and the NACK reason `unsupported`, terminal, and never enqueues
it; a live handle keeps `transport-accepted` and names the refusal in
`evidence.relayRejection` (D482). The page refuses that send earlier, at its
origin and on every carrier, from the topic policy the server advertises in
`/api/config` (A7): the handle ends `rejected`, `refused` `unsupported`, with
no attempt, and the server's refusal answers a page that holds an older
policy. The ingress and the page read proxy rules from their declarations, so it under- or over-refuses when a
rule would skip at runtime; the product declares no proxy rule and no client
topic with an `outbox` fanout, so neither case is reachable today.

**CURRENT — S2-i, the channel's access:** a typed channel also declares a
required `access: 'members' | 'granted'`
([`rallar-message-contracts.ts`](../../packages/shared-web/browser/messages/rallar-message-contracts.ts));
the room session's string binding fills `members`, and a `granted` channel names
its `topicId` (`invalid-access` and `missing-topic-id` otherwise). A granted
channel's room multicast, listed or principal send and peer send ride RTC under
`rtc` and `rtc-with-ws-fallback` (S3 and S6 above); `ws-then-rtc` sends every
granted message over WS, a send RTC cannot
carry settles `rejected` `refused`/`unsupported` under `sendRtc` and
`strategy: 'rtc'` and goes over WS under `rtc-with-ws-fallback`, and calling
`onRtc` throws, since RTC copies reach `subscribe(listener)` only. Before any
carrier, the dispatch reads the room's
cached snapshot through `resolveGroupPublicationPermissions` and settles a send
without effective `publish` `rejected` `refused`/`no-publish-grant`; with no
snapshot cached the server decides, and its NACK settles the handle `rejected`
with `relay-rejected` (D500). The local check is advisory: a stale cache refuses a
just-granted send until the grant's delta lands.

**PARTIAL — S3c-ii, the first live provider:** the browser installs a
per-session QoS provider that reports `overloaded` while the session's volatile
budget would refuse its next own send at its count or byte limit (D78; since
V1b-ii the total and the own pool both at their bounds, D189), for the session's own outbound data
originations only: a control, a receipt, an acknowledgement, a repair, a relay
forward and an inbound plan never read it, so a session at its bound still
acknowledges, forwards and delivers for other sessions (R-S3c-ii-8). At the
bound every send, best-effort or not, on either carrier, reads `capacity`: it
ends `rejected` with `{ kind: 'refused', reason: 'capacity' }` and is never
handed to a fallback. The age and track budgets joined in V1a (D179, below);
channel backpressure joined in V1b-i (D184, below); fairness joined in V1b-ii
(D189–D191, below), and transport-aware authorization stays planned.

## Reliability and acknowledgement

### Best-effort

Best-effort reports transport acceptance or a concrete drop/closed outcome. It
does not retry after transport acceptance and makes no logical-delivery promise.
Volatile best-effort uses bounded memory and performs no browser persistence.

### At-least-once

At-least-once requires an acknowledgement strategy, an expiry/deadline, bounded
retry/repair, and receiver deduplication. It may produce duplicate deliveries;
the same message ID and idempotency contract make duplicates safe.

Reliable typed commands address their responsible receiver and require its
protocol ACK. Reliable room notifications track the complete frozen intended
session audience without waiting for room-wide readiness before dispatch.
An authority command's business completion does not depend on every room
browser answering. Topic/channel policy owns these defaults and the independent
ordering, durability, and transport choices. High-rate realtime stays explicitly
best-effort. A 30-second interactive deadline, 2-second ACK timeout, and 3 receipt
retries are starting defaults with explicit channel/caller overrides.

Retry only missing recipients, combine receipts where their actual confirmation
semantics permit it, and replace obsolete state according to topic policy.
QueueBox processing retries and logical receipt retries have distinct budgets
under one message deadline. Reliable volatile work does not promise crash survival;
durability must be selected separately. Matching duplicate data can repeat its
receipt without redelivery or unbounded history growth. Late receipts are no-ops
once their obligation is terminal. A receipt whose retry budget runs out, or that a hop refuses for good,
ends the message `failed` with a `receipt-exhausted` settlement that keeps the confirmed and unconfirmed
recipients; on `rtc-with-ws-fallback` inside the deadline it hands the message to WS instead (D63).

The default is receipted. An explicit at-least-once request with `ack: 'none'`
retries without a receipt: S3a removed the default of that shape and adds no
validation, because the receipt-less RTC carry relies on an explicit shape (S3a
ruling 6; the director relay's WS unicast is gone since S3c-ii). A per-send
`reliability: 'best-effort'` that names no `ack` resolves `ack: 'none'`, since a
receipted best-effort send is a contradiction; with an explicit `ack` the
caller's ack wins (R-S3a-2). A WebSocket frame accepted by the browser API or an
RTC payload accepted by `RTCDataChannel.send` is not a logical delivery receipt.
A director command that falls back to WS is not delivered twice by the fallback:
the session's one inbound store is shared by both carriers (D20, D54), so the
second copy meets its first admission and is answered `duplicate`. Relay
commands are still at-least-once, and the game's sequence tracker refuses a
repeated command (S3c-ii, R-S3c-ii-4). The relay addresses a
command to the director by role (`ack: 'group-leader'`, D167) and reports it
`sent` only when the director's receipt arrives, waiting at most 30 s.
A command the typed send refuses at validation becomes a `failed` result with
the refusal as its reason; any other error from the send still propagates.

### Acknowledgement modes

- `none`: no logical receipt; valid for best-effort only by default.
- `receiver`: the logical receiver confirms protocol acceptance under the
  promised durability policy.
- `all-logical-recipients`: every member of the frozen audience confirms, or
  expiry produces a partial/failure outcome.
- `group-leader`: the authoritative leader for the admitted epoch confirms;
  leader identity and succession are explicit.

A receiver ACK confirms protocol acceptance into the promised volatile or
durable path. It does not mean that the application completed its work; that
requires a separate application reply. Relay-hop receipts are tracked
separately from logical-recipient ACKs.

**PARTIAL:** Hop/subtree tracking, durable ACK timeout, NACK, and repair exist.
Since S2 `receiver` and `all-logical-recipients` are one logical algorithm over
the frozen audience on both carriers: the WS server answers the origin with its
receipt (`al.control.receipt.v1`), RTC relays forward each recipient's ACK toward
the origin, an RTC retry goes only through the hops that may still lead to a
missing recipient, and the handle carries the expected, confirmed and unconfirmed
recipients beside the hop lists. Where a live publication is wired, a WS
live-only room topic keeps the stored copy to the message's deadline: the server
sends the message live once, to its own sockets and through one Postgres NOTIFY
notice to the other server processes, and the publishing process sends a logically
receipted send again to the recipients that have not confirmed it, up to three
times within about 6 s by default. A send that asks no logical receipt is not sent
again when a recipient misses its copy, and a receipted send that a recipient still
has not confirmed at its deadline ends timed out naming it. A
WS receipt is counted in a durable receipt record every API process shares, so it
is exact whichever process admitted the send, and it survives that process: any
process counts a recipient's ACK where it arrives, ends the receipt at its last
confirmation or its deadline, and answers a re-sent copy from the record, the
terminal receipt included once the receipt has ended. An ACK that finds no record
yet is proven against the shared inbound admission store's audience and fails
closed. The cluster recipe `api-v1-cluster-publisher-instance-loss` kills the
process that admitted a broadcast, and the publisher, reconnected to a survivor,
reads `complete`
([the receipt record](../../packages/shared/alm/receipt-record/README.md)). The
server's own acknowledgement of a message addressed to it reaches the sender on
any process: a process that claims it without the sender's socket hands it to
the cluster outbound route (D107).
Durable replay rechecks snapshot readiness, preserves predecessor order, and
ACKs the admitted upstream relay. Current coverage includes
[durable replay](../../packages/tests/shared/multicast/rtc-snapshot-durable-replay.test.ts),
[room snapshot admission](../../packages/tests/shared/multicast/room-authority/rtc-room-snapshot-admission.test.ts),
and [snapshot-floor admission](../../packages/tests/shared/rtc-snapshot-floor-admission.test.ts).

**CURRENT — S3a, truthful at-least-once:** A typed send with no options is
at-least-once, receipted and volatile (D2): its channel's purpose picks the
receipt, and the handle's `receiptAlgo` is the receipt its admitting carrier
tracks. A WS room send asking `hop` or `subtree`, which the WS client does not
track, ends terminal at `transport-accepted` with the downgrade in the handle's
evidence (R-S3a-4); the WS server's hop ACK as a real receipt is S3b's (D56).
Durability is decoupled from reliability, so a lane send (`messages.rtc.send`,
`messages.ws.send`) that names no durability is volatile too; CRDT sync keeps its
own HTTP/WS catch-up.

**CURRENT — S3c-i, the WS hop receipt:** when the server names its peer id, a WS `hop` or `subtree` send tracks the
server as its one hop, so it is receipted by the server's own ACK and no longer ends at `transport-accepted` with a
downgrade (R-S3a-4 closed). The
server's own room notifications carry `receiver` receipts over the room's live sessions frozen at publish, and cluster
delivery honours that audience (D58, D77). Since #566 the router freezes the audience for every server or proxy
publish that carries a `groupRef`, and cluster delivery reads it once from the captured policy (D104).

**CURRENT — A2a, the leader ACK:** `group-leader` is its own receipt algorithm,
`leader`, declared by every carrier, and no longer maps to the subtree behavior
(D166). The leader is the room's appointed director session present at
admission: the carrier that admits a room, principal or fixed-list send resolves
it from the room snapshot it holds and freezes the audience to that session
alone, and its ordinary ACK confirms the send; a succession after admission does
not move the frozen leader, and no leader epoch rides the wire (D164, D170). A
room with no active director, a sender that is the director, and a named
audience that leaves the director out are refused `no-leader` on both carriers:
a typed refusal that ends the handle `rejected` (on RTC `refused` before any
attempt, on WS a trusted-server `relay-rejected` after the frame left) and is no
fallback trigger. A unicast, `world` or `all` send asking for it is refused
`unsupported` (D165, D166), as is a send that asks for the `leader` receipt
through `qos.ack` without the `group-leader` ack. AR Eye Hunter's director relay
sends intents and sync requests by role with `group-leader` and reads a
`no-leader` refusal as `no-director`, while the director's own outputs stay
all-recipient (D167); the director acts on an intent or sync request stamped
with its appointment's epoch or an earlier one, whose sender had not yet read a
succession. The conformance lane's `leader-ack` family proves the director's
confirmation over `ws`, `rtc` and `rtc-with-ws-fallback`, the `no-leader`
refusal after the director resigns over `ws` and `rtc`, and the refusal of a
list that omits the director over `ws`; manifests 18 and 22 are unchanged
(D169).

## Ordering and gap recovery

Ordering is scoped by ordering key, sender, and epoch. The receiver tracks the
last contiguous sequence and a bounded out-of-order window. Small gaps defer
local delivery and request missing ranges. Gaps beyond count/age/byte limits
produce a clean `resync-required` outcome rather than unbounded buffering.

Repair messages carry compact ranges and are paged. Buffered messages expire,
supersedence can remove obsolete buffered values, and a new epoch closes the old
ordering track.

**PARTIAL:** Ordering tracks include key/sender/epoch; gap buffering, NACK/
repair, release, expiry, and restart behavior exist. The outbound receipt keeps a set of
acknowledged peers (`toALOutboundTrackedReceipt`), and inbound admission refuses an ACK whose
sender, hop role and statement it already admitted
(`packages/shared/alm/inbound/control/validate-al-inbound-control-admission.ts`).

**CURRENT — bounded gaps:**
[`compute-al-ordering-observation.ts`](../../packages/shared/alm/compute-al-ordering-observation.ts)
applies the 256-sequence repair window and the 256-message, 1 MiB buffered-track
ceilings and returns `resync-required` without enumerating an oversized gap.

**CURRENT — R1, range repair and resync integration:** The ordering observation,
the planner's NACK plan, the NACK and repair payloads (`al.control.nack.v4` and
`al.control.repair.v3`, which carry a gap request number; older ids are refused `unsupported`), the
repair hint and the effect ids carry missing sequences as inclusive `ALSeqRange`
ranges, at most 128 per payload
([`al-seq-range.ts`](../../packages/shared/al-contracts/al-seq-range.ts), D139).
A repair hint retransmits 32 sequences per execution and re-commits the rest as
one follow-up hint (D140); exhausted repair settles the sender's message
`skipped`/`repair-exhausted` once, on its handle (D141); a typed channel's
declared recovery owner is invoked with a bounded cursor (D142, under "Repair
and resynchronization"). The lane's `ordering-gap-repair` and `repair-exhausted`
cells prove the repair and its end.

**CURRENT — R2b, server-sequenced tracks:** A server publication's sequence is
minted by the server (D150); a browser's own keyed room send is minted by its
outbound since S4-i (D529, below). A server publication that names an ordering key and no sequence is
sequenced by the WS server's outbound admission from one ordering-head row per
track (ordering key, server peer id, epoch), advanced in the same commit that
admits the message under the server's sender-version fence, so the sequence is
contiguous whichever server instance publishes, continues after a restart, and
is not reassigned when the same `msgId` is admitted again. The server repairs
its own tracks from its sent copies: a receiving WS client NACKs a gap to the
server, which retransmits the missing sequences to that requester alone, 32 per
page, until the message's deadline and only to a requester inside the audience
the message was admitted to (a peer its receipt expects, or a session of its
captured audience), and a keyed server publication is published to the
`outbox` (a keyed publish without a sequence at `live-only` or `none` is
refused). The repair budget is
per message and shared: the first receiver to NACK a sequence spends it, the
others fall back to receipt retries when the publication keeps a receipt; exhausted repair settles
`skipped`/`repair-exhausted` once (D141, D153). Sequences follow commit order,
so under contention two publications of one track can commit out of publish
order (a first-in-first-out mint per track would remove it; none is
planned), and since a receiver's ordering-track TTL defaults to the repository
TTL (60 minutes), the lifetime of the server's head, a track silent for over an
hour restarts at `seq` 1 on both sides. One receiver's `resync-required` NACK
settles the publication `relay-rejected` and removes its whole pending receipt
(D155). The receiver's recovery owner is the typed channel's, as for a browser
sender. The WS server fixture, the shared-key schedule over memory, IndexedDB
and pglite with the gated PostgreSQL two-connection case, and the api-v1
end-to-end test prove it. The `server-originated` conformance cell exercises a
server-originated send, though not its ordering, in the local lane: the
receiver's ACK of a receiver-receipted group-state delta, caused by an HTTP
membership write under its `x-request-id`, records the receipt entry the admin
realtime read lists under that trace.

**CURRENT — S4-i, ordered subscription entry:** A browser room send that names
its ordering key without a sequence is sequenced by its own outbound, on the
durable lane whatever its durability, from one head per track that the
session's RTC and WS carriers share, so a reload continues the track; a stated
sequence at or below the head is refused `unsupported` (D529). The authority
that fixes a copy's audience records per track and recipient the last sequence
it sent and states it on the copy as `ordering.priorSeqByRecipient`, listing
only the recipients whose prior is below `seq − 1` (D524, D525): the RTC origin
signs it in its first admission, and the WS server records at the first dequeue
of a row its outbound admitted and sends each recipient its own entry, without
the proof. A recipient with no position enters a recorded track at its first
copy without asking for history; a copy whose record meets its position
delivers as an omission; a frozen recipient that may not deliver witnesses the
copy; a relay observes nothing and forwards (D526–D528). A recorded frozen
copy below a recipient's position answers a `before-entry` NACK that relays
carry and the origin records outside the audience; over `ws`, whose copies
carry no frozen audience, the WS server sends nothing below a
recorded position and, on a relayed browser-origin row with a logical receipt,
records a skipped or re-check-dropped session outside the receipt's audience
(D530, D532). The inbound `ordering-position` diagnostic
states each entry, omission, witness and `before-entry`. The cells
`subscription-ordered-entry` and `subscription-ordered-omission` prove entry
and omission over `ws`, `rtc` and `rtc-with-ws-fallback` on the local lane.
Rows a server producer writes straight to the outbox (Relic's round
transitions, client-state events) are indexed on their track in the producer's
own transaction and record positions at their first dequeue; a tracked row
waits at dequeue for every lower sequence of its track still to record, and a
row that ends without recording deletes its index row, releasing the rows after
it; and the server records a recipient it skipped or dropped on one of its own
rows outside its own receipt once that receipt's pending row exists, while a
drop at the row's first dequeue, which precedes it, records nothing (S5-i,
D538–D550).
**Limit:** the dequeue judges every captured session from durable presence
(S7-i, D568–D572), so in a cluster positions and the outside class cover
sessions on every instance; a principal row keeps its co-members' sessions
unjudged; the window (a socket closed whose close has not committed, a lease
lapsed before the 60 s sweep) is judged at the retry; the fallback windows are
unchanged; a receiver whose entry frame is lost and whose next frame arrives
first enters past it.

**CURRENT — S4-ii, reconnect, relays and restart:** a reconnect reads as an
omission, never loss, a relay forwards a child's gap NACK toward the
origin, and a minted sequence continues across a reload; the server refuses a
presence connect naming a connection generation none of the session's live
client-state rows holds `stale-generation`, when the session holds any. The
"As applied (S4-ii)" note under Slice 4 of the
[addendum](./alm-publication-qos-addendum.md) is the full account, with its
limits.

## Deduplication and supersedence

Deduplication explicitly declares its identity domain:

- global message ID;
- sender + message ID.

The compare-and-set domain matches the key's scope, so concurrent senders cannot
both win a global identity. Retention is at least the maximum retry and
replay horizon.

Latest-wins supersedence declares a namespaced key and optional replaced message
ID. It can coalesce pending transport work and data-channel queued work without
reporting the replaced message as delivered.

**PARTIAL:** Dedup and latest-wins behavior are implemented and persisted.

**CURRENT — I2a, dedup retention:** A message-id dedup row is kept until the
later of the dedup window (60 s by default) and the deadline term: the message
deadline plus the receipt grace, or the message-owner retention from now if that
is earlier. The cap bounds only the deadline term, never the window
(`computeALInboundDedupExpiryMs` in
`packages/shared/alm/inbound/admission/al-inbound-delivery-mutations.ts`; the
default retention is in `packages/shared/alm/ALStoreRetention.ts`), so a replay
inside its deadline is not admitted twice on any durability tier (D85).

**CURRENT — R1, shared arbitration proof:** Both admission stores re-read the
dedup and supersedence observations inside the write transaction and return
`conflict` when they changed, so two stale reads of one shared row cannot both
win: a dedup key, and a supersedence latest within one
sender, whose row is that sender's alone (#1019). Two senders naming one
supersedence key write two rows and both commit.
[`al-shared-key-arbitration.test.ts`](../../packages/tests/shared/alm/al-shared-key-arbitration.test.ts)
runs the A/B stale-read then sequential-commit schedule over memory, IndexedDB
and pglite for both stores and names, per case, the written key whose guard
decides it (D137); on the outbound side the sender version decides two writers
of one latest row. The gated real-PostgreSQL suite adds the outbound
supersedence case over two connections. PostgreSQL fences written keys only: a
key a writer only reads is checked by the store's re-read before the transaction
opens, which is not atomic with the commit (D138). Every arbitrated key of the
schedule is one both writers write.

## Congestion and RTC flow control

RTC data-channel health is live AL policy input: readiness, buffered bytes,
high/low watermarks, queue depth, and overflow outcomes. Topics define priority,
maximum age, and one of:

- reject;
- defer/retry;
- drop low priority;
- replace latest by semantic key;
- bounded queue.

The AL result distinguishes queued from sent. A queued item remains owned by its
AL lifecycle. A dropped or replaced item transitions according to delivery and
supersedence policy. Relay congestion can reduce fanout or trigger an authorized
alternate route without violating audience/epoch constraints.

**PARTIAL:** `QRtcDataChannel` has bounded flow control and counters; AL QoS has
congestion/fanout/supersedence concepts.

**PARTIAL — S3c-ii:** the caller sees the lifecycle (S1) and the session's
volatile budget is the first `overloaded` producer (D78), reported for the
session's own outbound data originations only, so at the bound every send
reads `capacity` and controls, forwards and arrivals flow on (R-S3c-ii-8).

**CURRENT — V1b-i, channel backpressure as a policy input:** the session's own
new data sends are planned with a live `backpressured` flag beside `overloaded`
(D184): the RTC overlay reports it for a room send when the reliable channel of
every ready next hop holds at least its high watermark, the WS client when the
socket's `bufferedAmount` is at least 256 KiB
(`AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES`), and the WS client reads it alone.
Controls, forwards, retransmissions, replans, inbound plans, RTC unicasts and
unaddressed RTC sends never read it. The congestion policy applies to either
flag and its drop names the cause (D185): an `overloaded` drop stays `capacity`;
a backpressure drop is the refusal `congested`, a fallback trigger that hands an
`rtc-with-ws-fallback` RTC leg to WS at admission and otherwise ends the send
`rejected` with no attempt. `drop-low` drops a priority-0 (or lower) send only,
`reject` every send and `defer` none; a kept send waits at submission, where
backpressure is a `not-ready` retried after 50 ms on both carriers, so a held
send is not acknowledged until its carrier takes it. WS submission backpressure
holds every message, controls included: an ACK waits 50 ms on a full socket.
Every decision is a `congestion` diagnostic, and the black-box harness counts
them as `stats.rallar.congestion { dropped, deferred, handedOver }` (D186);
`deferred` counts every message the page held at submission, relay forwards and
controls included. Channel health stays on `rallar.rtc.status()`.

**CURRENT — V1b-ii, fairness under many tracks and churn:** the session's
volatile ledger keeps two pools, its own sends and its arrivals, under the same
limits, and an own send is refused `capacity` only when the own pool would pass
its share, half of the count and byte limits (500 messages, 2 MiB), and the
total would pass the limit (D189); arrivals are never refused, so a session
keeps its share whatever arrives, where one pool refused every own send of a
once-a-second sender at 34 arrivals a second. `readUsage()` and the harness's
`stats.rallar.alm` report both pools. A receiver that delivers a buffered
release runs the same track's next release in the same batch, read by its key,
up to 16 claims a batch (D190): a 64-message buffer drains in 5 batches instead
of 65 engine rounds, and a 255-message one no longer outlives the 30 s default
lifetime. Departed-sender state is bounded by count (D191): at most 256
ordering snapshots in each of the browser's inbound stores, the least recently
updated evicted; a browser session holds two such stores, its IndexedDB store
and the memory store of its volatile messages, so up to 512 snapshots, and the
harness's `orderingTracks` is their sum. The WS server's inbound stores are
not capped, since one of them holds every relayed client's tracks. The
browser's resync record holds at most 256 tracks; the WS server's receipt record
is bounded by time, not count: every row expires within the 30 min receipt window
plus two 30 s graces.
Three two-agent lane cells prove the share, the promotion and the snapshot cap
(D192). **Limit:** a receiver holding more than 256 live ordered tracks in one
store thrashes: each new track evicts a live one, whose next unrecorded arrival
reads as a gap from sequence 1 and goes to repair or resynchronization. **Limit:** an
at-least-once `ack: 'receiver'` send can be reported delivered although no
channel handler saw it: in one lane run the message arrived 131 ms before the
receiving page's channel subscribed, and it was admitted and acknowledged with
no handler to run. Whether a typed channel replays an arrival that predates its
subscription is open.

Supersedence by semantic key is `latest-wins`
(`packages/shared/al-contracts/normalize-al-qos-policy.ts`), and the realtime
lane keeps its own `replace-by-key`
(`packages/shared/webrtc/rtc-data-channel-send-queue.ts`). Each of the
browser's inbound stores keeps at most 256 delivered markers
(`AL_INBOUND_MAX_DELIVERED_MARKERS` in
`packages/shared/alm/inbound/admission/evict-al-inbound-delivered-markers-past-cap.ts`),
evicting the least recently admitted track's marker unless that track still
buffers a release; the WS server's stores keep every marker until its expiry.
**Limit:** the reliable lane has no bounded newest-N queue per key. A `live`
channel's sends are paced before admission by the publication stage (S1-i and
S1-ii, above): its newest N values per stream bounded by its policy, the
session's streams, values and bytes by the stage's limits, and its streams
served in turn.
**Limit:** there is no relay fanout reduction or alternate route under
congestion, no routing around one backpressured peer, no congestion on RTC
unicasts, no server-side WS backpressure, and no outbound claim order that
rotates across senders or tracks (V1b-ii measured the sender-blind claim order
and kept it).

## Durability and browser-local storage

Durability has observable meaning:

- `volatile`: bounded memory only; lost on process/tab termination;
- `local-checkpoint`: the sender admits and dispatches from memory and
  checkpoints its recoverable state; after a restart it resumes from the last
  checkpoint, may lose admissions made after it and repeats work finished after
  it;
- `local-outbox`: the sender persists work until its required receipt or terminal
  outcome;
- `local-inbox`: the receiver persists accepted work until local consumption or
  terminal outcome.

Browser durability uses a fixed schema with bounded database/store counts and
explicitly resets incompatible ALM queues during coordinated cutover. Session
cleanup and abandoned-session recovery are bounded. Indexed ALM queries are bounded by
queue/namespace and due/expiry range. Existing QueueBox/ResourceInbox owns durable
work and its canonical envelope; related admission/receipt state references it
instead of implementing a second queue or copying the full envelope. Atomic
admission and work recording preserve crash safety. Quota,
eviction, blocked opens, transaction aborts, and database enumeration yield
explicit outcomes and bounded cleanup.

**PARTIAL:** Atomic admission/effect commit, leases, retries, expiry, idempotent
effect IDs, restart replay, and global revision fencing are implemented.
[Admission persistence](../../packages/shared/alm/indexed-db-admission-backend.ts)
and [snapshot reads](../../packages/shared/alm/read-indexed-db-admission-snapshot.ts)
use readonly transactions, lower-bound prefix cursors that stop when leaving
the prefix, and an expiry index. The reads of one decision share one readonly
transaction ([`indexed-db-admission-read-session.ts`](../../packages/shared/alm/indexed-db-admission-read-session.ts));
a read issued after it ended continues on a fresh one, and the commit's per-row
fences guard a decision that read across both.

Since the first release one fixed-schema database holds the admission store
and the `alm-work` store; the per-session queue databases and their owner are
deleted; the
[session lifecycle](../../packages/shared-web/browser/session/session-auth-lifecycle.ts)
deletes an ended session's entries by key prefix; admission and QueueBox work
commit in one IndexedDB transaction; outbound messages have one canonical
envelope that sent metadata, recipient actions, and repair work reference.

**CURRENT — S3a, volatile semantics:** Each browser outbound carrier runtime
holds a memory and an IndexedDB store pair, and the session's inbound store keeps
one pair per backend shared by both carriers (D54). An outbound admission goes to
the pair its effective durability names; an inbound message goes to IndexedDB
only when the sender's channel declared `local-inbox`, carried on the envelope.
The memory pair is its runtime's own: session cleanup and a storage reset never
reach it, and each lane over it evicts its expired rows on its own work round, at
most once a minute, with no timer. The volatile proof (D55) is zero `al-admission`
and zero non-probe `al-work` IndexedDB operations: a unit pin per direction, and
the `volatile-default` conformance scenario on both pages of every carrier over a
reset window, with the durable owners' idle probes (`work-page`, `work-probe`)
reported beside the zero. The `durable-opt-in` scenario shows the opt-in pays for
storage; one durable send spends 11 `al-admission` and
9 `al-work` operations, and the storage snapshot's durable figures are
unchanged while the volatile default adds 0 rows. A volatile admission reads no IndexedDB and takes no
Web Lock, so it completes within the caller's microtask turn: a burst loop of
awaited volatile sends yields no task turn until it ends and should yield or
batch (R-S3a-7). The durable owner starts lazily: a cold runtime's first volatile send pays only
its bootstrap probes and the second spends nothing. The volatile store's
per-session count and byte bound is S3c-ii's (D59).

The tiers are ordered by strength: `volatile` < `local-checkpoint` <
`local-outbox` < `local-inbox`. When a store cannot honour a channel's tier, the
send is refused typed `storage-unavailable` or, where the channel allows it,
degraded to `volatile` with a note on the handle. It is never weakened silently.

**CURRENT — P1, I2a, and I2b, the storage tiers:**

- P1 pins the durable tiers' storage cost without weakening them
  (`packages/tests/shared/alm/al-indexeddb-operation-counts.test.ts`,
  `al-indexeddb-transaction-ledger.test.ts`): a durable send spends 10
  `al-admission` and 9 `al-work` operations, a warm durable send reaches the
  carrier in 6 IndexedDB transactions, and a durable inbound admission and
  delivery spends 8 `al-admission`. The IndexedDB queue codec compares on
  stored epoch-ms mirrors instead of parsing Temporal values on the storage hot
  path (`packages/shared/queuebox/indexed-db-queue-box-entry.ts`; D90, D108 to
  D110).
- I2a gives every durable tier one owner per session store across tabs, the
  Web Locks claim `toALDurableOwnerLockName`
  (`packages/shared/alm/storage/al-browser-locks.ts`,
  `packages/shared-web/browser/al-runtime/browser-al-durable-work-claim.ts`). A
  missing IndexedDB is the typed `storage-unavailable` cause `missing`
  (`packages/shared/alm/storage/al-storage-unavailable.ts`), and recovery
  outcomes and storage health share one vocabulary
  (`packages/shared/alm/storage/al-storage-event.ts`).
- I2b provides `local-checkpoint` (`packages/shared/alm/checkpoint/`): admission
  and dispatch from memory, one checkpoint readwrite per interval (a 1 s target
  and a 10 s recovery-lag bound by default, `al-checkpoint-default-settings.ts`)
  and on hide, restored before the first work batch (D115).

The [persistence and performance QoS plan](./alm-qos-product-plan.md) holds the
contract and its evidence.

## Correlation and actions

`corrId` groups a request lifecycle across retries/transports. `replyToMsgId`
links a response to the exact request. A request has one reply: the first one
accepted, from the addressee of a unicast request or from any member of an
audience request. The caller validates the reply payload and sets the reply
timeout. A reply that is late, a second reply, and a reply from a sender other
than the addressee are dropped with a payload-free diagnostic, and a copy of one
reply is dropped by the receiver's message-id deduplication. Correlation
identity survives fallback and repair, and so does trace identity (I1b-i).

**CURRENT — reply correlation (I1a):**

- Every message has a correlation id. It is derived, not stamped: a message
  without `actions.corrId` correlates as its own `msgId`
  (`toALCorrId`), and the wire carries `actions.corrId` only when a caller passes
  `corrId` to re-ask under an earlier request's correlation, so ordinary sends
  keep their bytes. The builders take an `actions` option and mint nothing.
  `replyToMsgId` is set only by the reply helpers, never by a caller's send.
  The browser validates `corrId` as a non-empty string of at most 128 UTF-8 bytes.
- The delivery handle carries `corrId` and `replyToMsgId` and
  `awaitReply<T>({ timeoutMs, signal? })`, which never throws and resolves
  `replied` with the reply message, `timeout`, `aborted`, `undelivered` or
  `unanswerable` with its issues, each
  with the request's lifecycle. The timeout is required. Three clocks stay
  independent: the ACK timeout ends one receipt attempt, the message deadline
  ends the request's lifetime, and the reply timeout ends only the caller's wait.
  A receipt is not a reply, and a `timeout` leaves the request alive. The wait
  resolves `undelivered` when the request is terminal in a state other than
  `acknowledged` (or `transport-accepted` where no receipt is awaited), and also
  when the request's deadline lapses during the wait. A reply that arrives after
  the deadline is still matched and kept, so a later `awaitReply` resolves `replied`.
  A wait on a request whose topic WS cannot carry resolves `unanswerable` at
  once and arms no timer; its issue is the `$.topicId` one the responder's
  `reply()` would be refused with (D787).
- Each browser delivery-registry entry owns one reply slot, so the registry's
  retention bounds it (60 s after the terminal state, 512 entries; an entry with
  an open reply wait is spared by the age rule). The first accepted reply is
  kept, even if no one awaits yet; the first wait to time out closes the slot for
  every wait; after a reload a durable request has no handle and no slot, so its
  reply is dropped as late. `rallar.messages.readUsage()` reports
  `repliesHeld` and `replyWaitsOpen`, which reach the growth proof.
- A message whose `actions.replyToMsgId` is set is a reply and reaches only the
  reply matcher, a WS inbox subscriber, never an `onMessage` subscriber of its
  type. The matcher admits it as `matched`, or drops it as `wrong-responder`
  (the request was a unicast to another peer) or `late`, with the typed
  inbound diagnostics `reply-wrong-responder` and `reply-late` (cause `replied`,
  `timed-out` or `unobserved`), which carry identity and never the payload.
- A received message offers `reply(payload, { typeId?, ttlMs? })`: a WS unicast to
  the requester's session on the request's topic, in its room when it named
  one, under the request's correlation and the `command` delivery defaults. The
  server's one reply builder is `newALReplyMessage`. Room and people state events
  are not repliable (`RallarStateEventMessage`).
- Consumers: the server AI WebSocket topic replies to the asking session, and
  Relic Hunters' planning companion asks the server and awaits the reply, with
  its local companion as the fallback. The conformance `reply` family
  (`reply-correlated`, `reply-timeout-late`, `reply-first-wins`,
  `reply-undelivered`) proves the outcomes over the WS carrier and the
  RTC-with-WS-fallback strategy; `reply-correlated` runs over `rtc` too, where
  the request rides RTC and the reply comes back over WS; a wrong responder is
  pinned at the matcher's unit level.

**Limits of I1a:** replies travel over WS only. A request may travel on any
carrier, but a reply that arrives over RTC is never matched; when the page
subscribes to its type over RTC it is dropped with `reply-late` (cause
`unobserved`), even while the request is awaited. A request
on a topic that WS cannot carry cannot be replied to, and its reply wait
resolves `unanswerable` at the call (D787). A room reply routes in the
room's id, not in a request's custom `contextId`. There is one reply per request,
no registered response schema (the caller validates), and no reply wait that
survives a reload.

**CURRENT — I1b-i, trace on replies:** a reply carries its request's trace, as
it carries its correlation (see Envelope and compatibility).
Replies over RTC, several replies per request and a registered response schema are
not scheduled.

## Repair and resynchronization

Repair is receiver-driven and bounded:

- ACK timeout, NACK, or detected sequence gap can request retransmission;
- RTC can retry the same peer or an authorized alternate overlay route;
- WS can redeliver from its durable sent window;
- repair respects original audience, epoch, expiry, dedup, and authorization;
- exhausted repair produces `resync-required`, not silent loss;
- snapshot/cursor resync is a first-class terminal recovery outcome.

**PARTIAL:** Durable ACK timeout, targeted retransmission, ordered-message lookup,
and RTC alternate-parent repair exist.

**CURRENT — R1, the recovery owner:** A typed channel may declare
`recovery: { onResyncRequired(cursor) }`. When the browser's inbound runtime
refuses a message `resync-required` at admission, or can no longer order a
buffered release, it hands the channel's owner the cursor `{ orderingKey,
senderId, epoch, lastContiguousSeq, expectedSeq, observedSeq, carrier }` once per
ordering track while it goes on resynchronizing, after its NACK to the sender committed, and states
`recovery-owner-invoked` on the storage diagnostics port
([`browser-resync-recovery.ts`](../../packages/shared-web/browser/messages/browser-resync-recovery.ts),
D142). ALM resets no track; the sender's new epoch re-arms the owner, as does a
track's next resynchronization after 5 minutes without one, and a reload invokes
it once more. Without an owner the message is dropped as before.
The WS server declares no owner and keeps NACKing `resync-required`. The
conformance lane's `ordering-resync` cell observes the owner over the RTC
carriers; over `ws` the relay refuses the gapped send before the receiver sees
it, so no owner is invoked there.

## Ownership

`shared` means every matching local subscriber may observe the message.
`exclusive` means exactly one sending session holds the message's resource key
in its room at a time. The room is the only ownership scope defined. The exclusive
claim is an admission-store row with an expiry, read and guarded at the commit as
the dedup key is; no generic claim system is added.

**CURRENT — A2b, the claim on the resource key:** an `exclusive` send the WS
server admits from a client claims the room-scoped resource key (the room's
`GroupRef` scope with the route `topicId`, `contextId` and `resourceId`) for the
sending session (D171). The first claimant is admitted and delivered, which is
`claimed`; another session's exclusive send on a live claim is dropped
`held-by-other` and NACKed, a trusted-server `relay-rejected` on its handle and
no fallback trigger; the holder's re-send is admitted and moves the expiry
(D175). The lease is the message's lifetime: the claim expires with the
message's `constraints.expiresAtMs`, an expired claim frees the key for the next
claimant, and an unconfirmed claimed message ends `expired`; there is no lease
constant, renewal call or release call (D172); a send with no expiry of its own
holds the key for the WS server's retention default, and every browser send
carries a `ttlMs`. The claim lives in the WS
server's admission store beside dedup, read with the message and decided in the
planner as the drop code `held-by-other`, so it holds across every API process;
browsers never read one (D173). Exclusive is WS-only: the browser sends it over
WS under every strategy but `rtc`, the RTC origin refuses it `unsupported`, and
the browser validator refuses an exclusive send without a `resourceId` or
without a room audience (D174). `shared` sends neither read nor take a claim,
and receivers still select one local callback for an `exclusive` message. AR
Eye Hunter's pickup intents claim the pickup: the loser reads `held-by-other`
before its intent reaches the director, and the arena shows the loss (D176).
The conformance lane's `claim` family proves one winner over `ws` and
`rtc-with-ws-fallback`, the reclaim after expiry over `ws` and the refusal over
`rtc`; manifests 18 and 22 are unchanged (D177). Server publications claim
nothing, and scopes other than the room are not defined (D178).

## Observability and privacy

Each lifecycle emits structured, payload-free diagnostics:

- message/trace/session ID and transport attempt;
- requested/effective QoS notes;
- admission result and reason code;
- queue/effect age, retry/repair attempt, and ACK latency;
- RTC buffered amount and send outcome;
- IndexedDB transactions, cursor rows, bytes, abort/quota/upgrade events;
- final audience counts and terminal outcome.

Visited-peer diagnostics are bounded. Routine logs never include application
payloads. Applications can subscribe to lifecycle events and aggregate metrics
without polling internal stores.

**PARTIAL:** Outbound queue/lock/effect-drain diagnostics and RTC counters exist.
Full RTC envelopes are no longer logged by the receive service. The WS server records, per process and for its 256
most recently updated receipted messages, who confirmed each receipt and whether it ran out, on
`/api/admin/operations/realtime` (S3c-i, D61, D73). A failed delivery states a typed `evidence.failure` beside its prose
reason: the refusal reason, the unroutable reason, or whether a receipt ran out of budget or was refused by a hop
(S3c-ii, D75). In production the group-state delta is the server's receipted publication: a room broadcast with
`ack: 'receiver'` to the group's frozen session audience, sent under the WS service's peer id, the peer a session's
ACK names, so its entry lists the sessions that acknowledged it under the trace of the request that caused it, and
ends `receipt-exhausted` naming the rest. A client-state event and every snapshot page stay unreceipted: a principal
audience names no room to confirm against, and a snapshot page is superseded by the next.

**CURRENT — I1b-ii, the trace on the runtime and the harness:** every message-scoped runtime
diagnostic ends with the message's `traceId`, then its `corrId`, after a
receipt's `phase` too. Two kinds carry both as `null` together where no decoded
message exists: a `dispatch-decision` made before the stored message is read,
and a `claim-settled` for a reference-only or buffered-release effect. Every
request- or message-scoped server timing line names the trace, and the HTTP
line's `requestId` equals it. A line whose producer holds no decoded message or
request, such as the AppInbox dequeue pass, carries none. The WS server's
receipt observations, every delivery settlement and each admin receipt entry on
`/api/admin/operations/realtime` name the trace. The formation cycle keeps the
trace of the message that caused it, so a join, its formation timers and its
activation publication follow one trace. The black-box runner compares the
echoed `x-request-id`, and the harness raw control acknowledges under the
acknowledged message's trace. The harness send, reply and awaitReply results and
the typed-channel message event carry `traceId` and `corrId`, and the conformance
lane's identity assessors require the receiver's trace to equal the sender's,
across the reload and fallback cells too. No diagnostic the lane records carries
a message payload: the console-warning bridge sends a fixed pattern token, no
`ws.send` result copies the sent payload, and the distributed-run rows carry an
identity summary. The sentinel-payload guards
`payload-free-diagnostics.test.ts` and `distributed-run-identity-summary.test.ts`
prove it. Message evidence events keep their payloads as the recipes' assertion
surface.

**CURRENT — F1 and S1, end-to-end observability:** The delivery handle is the
lifecycle event stream: a `RallarMessageDeliveryListener`
(`packages/shared-web/browser/messages/rallar-message-contracts.ts`) hears each
lifecycle state (S1). A connect's diagnostics ports
(`packages/shared-web/browser/connection/rallar-diagnostics-ports.ts`) carry the
AL-owned IndexedDB operation observer
(`packages/shared/persistence/indexed-db-operation-observer.ts`), the outbound
and inbound runtime diagnostics and the `storage` port; each defaults to a
pass-through, and the black-box harness fills them for the lanes' ALM metrics
(F1). The payload-free diagnostics class above is the logging contract
(I1b-ii).

**CURRENT — I2a, storage health:** The `storage` diagnostics port receives
each `ALStorageEvent` (`packages/shared/alm/storage/al-storage-event.ts`):

- storage health: `healthy`, `delayed` or `failing`, with the last failure
  (`packages/shared/alm/storage/al-storage-health.ts`; only a checkpoint store
  reads `delayed`);
- the age of the oldest unsaved change;
- the last saved recovery point;
- the typed recovery outcome, one per durable store per connect
  (`packages/shared/alm/storage/al-storage-recovery-reporter.ts`);
- an observed reset, the session's persistence request outcome, and the
  ordering-track and delivered-marker counts after each eviction pass.

## Resource and abuse limits

The protocol publishes limits for:

- total envelope and payload bytes;
- identifier and correlation string bytes;
- next hops, recipients, exclusions, visited peers, ACKs, and controls;
- fanout and hop TTL;
- ordering gap, buffered messages/bytes, and repair range/page count;
- retries, repairs, acknowledgement deadline, and retention;
- per-topic/per-sender rate, concurrent work, and storage bytes.

Malformed/oversized protocol input fails before expensive allocation or persistence
and exposes a stable reason code. Temporary capacity exhaustion has a policy-specific
bounded defer, coalesce, or capacity outcome without silently evicting reliable work.

**CURRENT — S3c-ii and V1a, the volatile bound:** one session's volatile
messages are counted against limits of 1 000 messages and 4 MiB of envelopes,
in two pools since V1b-ii (D189): its own sends and its arrivals. Arrivals are
never refused, so the total can pass the limits while they keep arriving. An
own send is refused only when it would pass both a limit on the total and the
own pool's share of it, half of each limit (500 messages, 2 MiB): own sends may
use whatever the arrivals leave free, and once the total is at a limit they
still have their share. A session sends no
volatile message whose deadline lies more than 5 minutes ahead, and its own
ordered volatile sends hold at most 64 live ordering tracks (D179). An ordered
room send is minted on the durable lane (D529) and a peer send carries no
ordering, so from a browser the track bound judges an ordered world broadcast.
A sent message is counted until its deadline, and its track until the last
counted send on it reaches its deadline; a received one until the earlier of
its deadline and 30 s after its arrival, and it never opens a counted track; a
message whose sender named no deadline is not counted. A send that would pass a
limit is refused `capacity` with the `limit` it would pass (`admissions`,
`bytes`, `age` or `tracks`), and a received message is counted, never refused
(D74, D78). Apart from the bound, a hop-ordered send past its track's rate, 2 a
second with a burst of 2, is refused `capacity` with the limit
`ordered-track-rate`, on every carrier and whatever its lane (R1). A best-effort RTC room send that the RTC carrier's congestion drop
sheds while the session would refuse its next own send at the count or byte limit is refused
`capacity` with no `limit`. The bound is shared with the platform's own state sync received on
the volatile pair: a lane agent that leaves and rejoins a room holds about
26 KB of it, under one per cent of the production limits (R-S3c-ii-6,
R-S3c-ii-7).

**CURRENT — V1a, the bound as a metric:** `rallar.messages.readUsage()` reads
the session's usage (messages, bytes, the age of the oldest counted message,
tracks), its limits and whether it is `overloaded`, and the black-box `stats`
command records the same report as `rallar.alm`, so every run that reads
`stats` measures the bound over time; the ALM lane's observation records each
page's one end-of-cell reading, and the `capacity-tracks` cell's reading at the
track bound (D180). The age limit bounds the messages the bound counts, not ordering
state: an ordering track stays known for an hour after its last message unless
the snapshot cap (D191, above) evicts it first, so a resumed track is not read as
a gap; an evicted track's next recorded copy enters it again, an unrecorded one
reads as a gap from sequence 1, and a
buffered release on it reads `resync-required`. What a session keeps per
message, track or peer is bounded rather than held for its lifetime: the ids of
cancelled and handed-over sends for 60 minutes (the page's own guard; the stored
message row carries the end itself, D752), the browser's record of
resynchronized tracks for 5 minutes and at most 256 tracks (a track that has not
resynchronized for 5 minutes, or that 256 later tracks pushed out, calls its
recovery handler again when it next resyncs), at most 256 ordering snapshots in
each of the browser's inbound stores, and RTC round-trip measurements share one
counter for all peers
(D181). **Limit:** a long session plateaus rather than empties: an idle ordering
track keeps two inbound rows for an hour, its snapshot while it is one of its
store's 256 and the marker of its delivered sequences, which the snapshot cap
leaves for the hour, and each sending origin one outbound version row.

These are work limits, not a 256-session room limit. Large audiences and system
snapshots use bounded producer/consumer pages without truncation; incomplete
snapshot assembly cannot authorize traffic. Retention also has per-peer/session
aggregate count, byte, age, and active-track budgets. The existing ALM ordering
owner gains bounded sequence-window behavior; no general-purpose message-buffer
library is currently required. Rate-window counters and Motion interpolation
buffers retain their separate responsibilities.

**CURRENT — protocol bounds:** The seven ceilings (64 KiB payload, 128-character
route identifier, 128 KiB envelope, 256-entry collection or page, 64 hops,
256-sequence repair window, 256 messages and 1 MiB per ordered track) live in one
contract and apply to live and persisted envelopes and to control payloads.
Aggregate per-session budgets (count, bytes, age, active tracks) are current:
count and bytes since S3, age and active tracks since V1a (D179).

**CURRENT — P1 and I2b, storage budgets:** Each durability tier has a recorded
storage budget (D87):

- no storage operation on the send path for `volatile` and `local-checkpoint`:
  0 `al-admission` and 0 non-probe `al-work` operations, pinned in
  `packages/tests/shared/alm/al-indexeddb-operation-counts.test.ts`;
- one readwrite transaction per checkpoint, and none while the lane is clean
  (`packages/tests/shared/alm/checkpoint/al-checkpoint.test.ts`,
  `al-checkpoint-writer.test.ts`);
- durable pins stated as exact counts, so a rise fails the pin.

## Lifecycle and multi-context behavior

AL runtimes have explicit `start`, `ready`, `drain`, and `dispose` semantics.
Dispose fences new admission, releases or expires claims, stops timers, and
does not resurrect work. Multiple tabs coordinate one durable session through
transactional claims and notifications. Volatile work remains tab-local by
definition.

**PARTIAL:** Outbound disposal, inbound runtime, effect worker, and delivery
owner have disposal fences. Tests cover disposal during commit/read and retry
cancellation. Web Locks, versioned commits, and effect leases also exist. Since
#566 an initial control commits without the sender queue and the Web Lock and
falls back to both on a commit conflict (D105). A two-tab proof covers the
durable lane; browsers admit controls in the per-tab memory lane, which never
took the lock.

**CURRENT — I2a, complete lifecycle outcomes:** One connect per session drains
its durable work: it holds the Web Locks claim
(`packages/shared-web/browser/al-runtime/browser-al-durable-work-claim.ts`),
the session's other connects admit and announce their commits to it, and the
next connect's claim is granted when it releases
(`packages/shared/alm/work/al-durable-work-ownership.ts`). A store that cannot
persist answers the typed `storage-unavailable` with its cause, `missing`,
`open-failed`, `quota`, `closed`, `evicted`, `transaction-failed` or
`checkpoint-lag` (`packages/shared/alm/storage/al-storage-unavailable.ts`), and
each durable store states one recovery outcome per connect, a restart included.
Logout, and a login that replaces a session, purge that session's rows from
the scope's ALM databases
(`packages/shared-web/browser/session/delete-ended-session-al-runtime-entries.ts`);
a runtime's memory pairs end with it.

## Public product surface

The public ALM surface provides:

- safe builders for each supported target mode, action/correlation, trace/session,
  delivery policy, expiry, ordering, and supersedence option;
- the bounded envelope/control decoder;
- typed topic registration and payload decode hooks;
- send with staged lifecycle observation/cancellation;
- receive subscription with ownership scope;
- transport/effective-policy diagnostics;
- an explicit durability tier per channel and send (`volatile`,
  `local-checkpoint`, `local-outbox`, `local-inbox`), the channel's
  storage-unavailable policy, and per-store persistence settings;
- explicit protocol/capability descriptions and typed unsupported results; no migration framework.

**PARTIAL:** Basic builders, policy/runtime types, services, and canonical
browser/server factories are exported. The canonical factories now construct
admission stores only, and unused legacy hydration is gone from those factory
paths. The current outbound owner map is
documented in
[`alm/outbound/README.md`](../../packages/shared/alm/outbound/README.md).

**CURRENT — I2a and I2b, complete safe surface:** The delivery handle
(S1) and the channel purpose (S3a) exist. They are exported by
`browser/rallar-messages.ts`, the narrow entry point F1 added. A1 added the
principal and fixed-recipient builders (`newALPrincipalBroadcastMessage`, and
`recipientPeerIds` on `newALBroadcastMessage`) and the browser's `principalId`
and `recipientPeerIds` send inputs. I1a added the correlation surface: the
`actions` option on the envelope builders, `newALReplyMessage`, and in the
browser the `corrId` send input, the handle's `corrId`, `replyToMsgId` and
`awaitReply`, and `RallarMessage.reply()`. I1b-i added the trace surface: the
builders' `traceId` option, `newALTraceId` and `decodeALTraceId`, and in the
browser the `traceId` send input, the handle's `traceId`, `RallarMessage.traceId`
and an `x-request-id` on every api request. I1b-ii added `toALMessageTrace`
and `AL_TRACE_ID_HTTP_HEADER`, the `x-request-id` header name. I2a added the
channel's storage-unavailable policy, `onStorageUnavailable: 'refuse' | 'volatile'`
on `RallarTypedMessageChannelDefinition`
(`packages/shared-web/browser/messages/rallar-message-contracts.ts`), and I2b the
`local-checkpoint` durability with the session store's checkpoint interval and
recovery-lag bound (`checkpointIntervalMs`, `checkpointLagBoundMs`,
`packages/shared-web/browser/al-runtime/browser-al-checkpoint-stores.ts`).

## Delivery and compatibility posture

The [delivery roadmap](./alm-improvement-plan.md) is staged, with only its next
two independently verifiable slices detailed. Later stages remain expressed as
product outcomes until current evidence justifies their implementation shape.

The approved transition is a coordinated clean cutover. Repository consumers
move with the new surface and obsolete APIs are removed in the same PR. An
ALM browser database whose stores or schema identity differ is refused with
`ALStorageSchemaMismatchError` and kept as it is
(`packages/shared/alm/open-indexed-db-admission-database.ts`), never migrated. ALM never falls back to an obsolete API, migrates incompatible
records, or keeps a compatibility window (decision D8). Every capability in
this document is in scope (decision D5); the roadmap's release map owns the
order, and the two games are changed wherever that proves a capability in a
real UI (decision D4). #566 ships two such cutovers as one web and API deploy:
RTC signaling's required `offerId` (D97) and the admission schema bump (D101).

Relic Hunters is the server-authoritative consumer. Its commands travel over WS
as a unicast to the server peer id on `room.relic.command`, receipted at the
server's admission (D79), on a `local-checkpoint` channel that refuses when
storage is unavailable (D134): the server's `msgId` dedup absorbs a command
resumed after a reload, and a command admitted inside the last checkpoint
interval is lost with the page and reads `unobservable`. Every applied command
publishes the whole game snapshot as a latest-wins room notification from the
server, with `receiver` receipts over the audience frozen at publish and a 15 s
TTL (D77); the client keeps the newest by its own comparator. **CURRENT — R2b,
round transitions:** the server publishes each round transition -- the round
starting, resolving into review, and the review continuing into the next round
or the finish -- as a `relic.event.v1` notification on `room.relic.event` with
the game's incarnation (`${gameId}:${createdAtEpochMs}`, since a reset keeps the
game id) as ordering key, the round the transition enters as epoch (the finish
enters the round past the last) and no sequence, so the server mints one track
per round and no track spans a review (D150, D151). The client reads it through
a typed room channel whose recovery owner re-reads the game over REST, and the
UI's live round cues follow that stream in order while the snapshot stays the
game's state (D152). A browser that joins during a round sees that round's state
from the snapshot and its cues from the next round (D155). **CURRENT — A1, AI
suggestions on a principal audience:** a hunter's planning suggestion comes
from the server, which answers the asking session and shows the same suggestion
to the hunter's other sessions in the room with a live-only principal broadcast
over WS, so no other hunter receives it (D1198);
the receiver keeps its room and revision checks
(D162). **CURRENT — A2a, the hunter's private event:** the server publishes
`relic.hunter.v1` on `room.relic.hunter` as a principal broadcast to the acting
hunter's sessions in the room (`newALPrincipalBroadcastMessage` with the room's
`groupRef`, `receiver` receipts, the outbox, a 15 s TTL): `action-recorded`
with the round and the action after a command that records the hunter's action,
and `command-refused` with the command and the rule's text after a command the
rules refuse. Relic keys its players by session, so each event names the session
that sent the command (`playerId`): the browser reads it through a typed room
channel, and only that session shows a refusal's text where the command's
error shows; the hunter's other sessions are other players and drop it, and the
locked-plan card stays the display of the plan a session submitted. No other
hunter receives it. This closes D72's lost rule text for the acting session
without a correlated reply (D168).

## Current validation baseline

The existing B06 three-browser suite exercises `messages.rtc`; its coverage is
anchored by
[`live-rtc-three-browser-coverage.test.ts`](../../packages/tests/rallar-black-box/live-rtc-three-browser-coverage.test.ts).
The current browser workload is a base for extending ALM storage and lifecycle
instrumentation, not evidence that those completion requirements already pass.
The conformance lane (roadmap F1) is the acceptance authority for carrier
conformance: one scenario catalog run over `ws`, `rtc` and
`rtc-with-ws-fallback`. Its `smoke` scope is the required `alm-smoke` lane of
the Release Gate, on the in-memory API. Its `full` scope runs on the PostgreSQL
API over all three carriers as the Release Gate's `alm-full` lane, which every
pull request the lane selects waits for (D794, D1236). Hosted runs are guidance,
not acceptance (D434); the
[first hosted campaign targets](./alm-first-hosted-campaign-targets.md) state
what the first hosted campaign must show (D643).

## Product completion criteria

ALM is product-complete when all of the following are true. Every capability is
in scope by roadmap decision D5.

Each criterion carries a mark read on `e8620c06c` (`main` after PR #944) on 2026-11-27. **Met**:
every clause has evidence in the tree. **Partial**: the mark names evidence for part of the
criterion and what it found unevidenced; it is not a clause-by-clause reading. **Open**: there is
no evidence either way. The roadmap's
[requirement matrix](./alm-improvement-plan.md#requirement-to-evidence-matrix) holds the evidence
by release.

1. The same scenario suite runs over RTC and WS and produces equivalent logical
   admission, ordering, reliability, ACK, repair, expiry, and terminal outcomes.

   **Met.** Evidenced: one scenario catalog runs over `ws`, `rtc` and
   `rtc-with-ws-fallback` and asserts the same logical outcome on every carrier a scenario names
   (`tests/playwright/rallar-black-box/full-stack-alm-conformance.spec.ts`), and its `smoke`
   and `full` scopes are required over every carrier (D702, D794, D1236). The 3 proofs of the carrier matrix that were `unproven` on 2026-11-27, each for a sender that left before it sent, are closed since #1173; none is left (`packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts`).
2. Every live/persisted envelope and control message is bounded, decoded, and
   identity-bound before admitted-state mutation. Pure compute/validate and
   immutable write/send candidates preserve the same decisions across carriers.

   **Partial.** Evidenced: one envelope decoder with the resource ceilings at every ingress
   (`decodeALMessageValue`), the control decoder (`decodeALControlMessage`) and the
   persisted-envelope decoders on every stored row, and the origin of every RTC room send:
   each carries its origin's publisher proof, which every hop verifies before it forwards or
   delivers, and an RTC copy that is no room send must come from its sender's own channel
   (D791, #1005).
3. At-least-once cannot be selected without an effective receipt strategy, and
   data-channel drops cannot be reported as successful sends. Partial progress
   and non-delivery uncertainty remain visible, including after cancellation.

   **Partial.** Evidenced: the handle lifecycle (S1, #570), receipted audiences (S2c, #591 and
   #595), the purpose's receipt and the fallback inside the deadline (S3a to S3c-ii, #597 to
   #606). Not evidenced: an explicit at-least-once send with `ack: 'none'` is accepted and
   retried without a receipt ("At-least-once", above). A granted unicast whose grant holder the
   room authority does not admit is refused at the sending page since #992 (D789); one that
   takes `receiver` from a provider default is not judged, a stated limit.
4. Volatile ALM send/receive/retry performs zero AL-owned IndexedDB work on the
   common path, including reliable volatile policy when selected, and a
   `local-checkpoint` send performs none on its send path.

   **Met.** A volatile send and a volatile inbound message spend 0 `al-admission` and 0
   non-probe `al-work` operations, and a `local-checkpoint` send spends none on its send path,
   pinned in `packages/tests/shared/alm/al-indexeddb-operation-counts.test.ts`; the required
   `volatile-default` scenario reads the same zero for a receipted send on both pages of every
   carrier. Stated beside the zero: the durable owners' idle probes, and a room send that names
   an ordering key, which is sequenced on the durable lane whatever its durability (D529).
5. Durable messages have one existing QueueBox/ResourceInbox work owner and bounded indexed queries;
   transaction/row/byte budgets do not grow with unrelated messages or old
   sessions, and each durability tier meets its recorded storage budget.

   **Met**, by the ruling of 2026-11-28. Evidenced: one work owner per side on the QueueBox port
   (`packages/shared/alm/work/al-work-queue-port.ts`; F2, #559) and one durable owner per
   session (`packages/shared/alm/work/al-durable-work-ownership.ts`; I2a-ii, #630); index-range
   reads bounded by `maxToRead` (`packages/shared/queuebox/indexed-db-queue-box-store.ts`); an
   ended session's rows purged
   (`packages/tests/shared-web/al-runtime/browser-al-runtime-stores.test.ts`); and each tier's
   storage cost pinned as an exact count
   (`packages/tests/shared/alm/al-indexeddb-operation-counts.test.ts`). The durable send's
   `al-admission` pin is 11 since #869, one above the 10 that D87 recorded; the maintainer
   accepted 11 as the budget on 2026-11-28 ("Accept 11 with a decision row", recorded as A2 of
   [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-v1-production-readiness.md)). Stated beside it: no store orders RESERVED rows by
   lease end, so past one page a lapsed lease is advertised late (`plans/backlog.md`); and "do
   not grow with unrelated messages" rests on the bounded reads, with no pin of its own.
6. Room multicast requires matching server-provided room authority, preserves
   bounded evidence catch-up/bootstrap and optimistic room progress, enforces
   authoritative membership fencing on every room send, respects required
   snapshot floors, and freezes the reliable intended audience at admission.

   **Partial.** Evidenced: a reliable room send's audience is frozen at admission on both
   carriers (S2c-ii, #595), and every room send carries the roster fence and is refused
   `membership-fenced` past it (R2, #642); and a room send whose `contextId` names another
   room is refused at the call on every carrier (#943) and by the WS server (#937, D788), read
   at `5593e6a7a`. Not evidenced: no RTC receiver checks that context, so a frame that did not
   pass the refusal at the call, a modified client's or one an earlier release stored and this
   one retries, is still delivered over RTC; that is a stated limit (#943).
7. Every target/ACK mode, including principal, world, all, and fixed audiences
   and the group-leader mode, has one documented semantic proven by the
   conformance lane over both carriers and exercised by one of the two games. A
   guarantee a carrier cannot provide rejects explicitly.

   **Partial.** Evidenced: principal, fixed-list and `world` sends run in the lane over three
   carriers (the `same-principal` family, D161), the leader ACK over three (the `leader-ack`
   family, D169), and the games send to a principal and to the group leader (D162, D167,
   D168). Not evidenced: no game sends a `world` broadcast, and a client's `all` is refused at
   the call, which unit tests pin and no lane cell witnesses (row D161 lists an `all-refused`
   cell; the tree holds none).
8. Ordering, diagnostic, control, retry, repair, and storage work is bounded and
   has clean resync/terminal behavior, aggregate memory bounds, and bounded
   audience/snapshot paging without an accidental room-size restriction.

   **Partial.** Evidenced: the browser session's four bounds and bounded retention (V1a, #649),
   backpressure as a congestion input (V1b-i, #650), the 15, 30 and 50 agent runs (V1c, #652
   to #694) and the 75-minute run (V1d, #698). Not evidenced: bounds on the WS server, whose
   memory pair is unbudgeted (`packages/shared/alm/inbound/README.md`) and for which no
   per-topic or per-sender rate limit is marked built ("Resource and abuse limits", above).
9. One message identity and lifecycle spans transport fallback; correlation,
   tracing, staged outcomes, and payload-safe observability work across retry,
   repair, restart, and every carrier attempt.

   **Partial.** Evidenced: one envelope, identity, deadline and trace across a fallback (S3b,
   #604; I1b-i), and reply correlation on the handle (I1a). Since T1, a handed-over message keeps
   one ordering and supersedence track across both carriers (#1006), and a resumed `local-outbox`
   message with a WS fallback hands over after a reload (#1122), as does a resumed
   `local-checkpoint` one (#1142). A recipient the WS dequeue drops from a handed-over send reads
   the omission on the next RTC send once the report lands within that send's 1 s wait (T1 slice
   5b, #1204, D1119; T1 is closed by #1204). Not evidenced: that
   recipient, when the report is later than 1 s, lost or absent, still reads a gap; and replies
   travel over WS only (D441 to D446).
10. Runtime disposal, multi-tab claims, quota/eviction, blocked upgrades, and
    restart are deterministic and externally observable. Recovery reports its
    outcome and freshness, and no tier degrades without a typed outcome or a
    note on the handle.

    **Met.** Evidenced: one durable owner per session, typed storage outcomes and one
    recovery outcome per store per connect (I2a, #629 and #630), and the checkpoint restore
    (I2b, #640). A browser store whose schema differs is emptied at a page's first open, which
    states the count on the `storage` port's `reset` (C2-a, #1146), and the reclaim is checked
    across two pages of one real browser (C2-b, #1197). A typed residual remains: on a database
    with other store names, a closing write on a store other than the admission store is still
    refused as `open-failed` on Chromium and WebKit, and a retry reclaims; CI runs the real-browser
    spec on Chromium only.

## Complete-product summary

The complete ALM product is one semantic protocol with two first-class carrier
adapters. RTC remains fast because volatile traffic is not forced through
IndexedDB and because data-channel backpressure is a protocol outcome. WS remains
authoritative and durable where required. Durable RTC and WS share bounded,
indexed QueueBox/ResourceInbox execution and ALM policy/validation. Each
durability tier has a recorded, falling storage budget. A channel chooses its
tier by the loss and replay it can accept. Every supported
contract field has a runtime owner, every promised receipt has observable evidence,
and preferred capabilities can negotiate without silently downgrading required
guarantees. Normal uncertainty leads to bounded recovery and useful progress.
