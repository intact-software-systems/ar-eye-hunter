# Immediate live delivery in Rallar and ALM

An application should be able to send a time-sensitive event once, learn immediately whether
its local transport accepted it, and move on. A game may instead want to keep its newest pose
until the next tick. Both use the same delivery code once a value is released. Neither should
wait for a worker, a session lookup or a reconnect.

This is a design for implementation. Of it, slice 1 is built, in two parts. The session handover between API
processes changes how every API-v1 cluster on PostgreSQL ends a session's old socket. A client can see that: a tab
whose session connected again on another process is now disconnected, a socket can be closed with the new `1012`
`replacement-not-open`, and an older connect that used to open can be refused with `409`. The unicast rule (#1229,
D1254) changes which process writes a live unicast to a session that connected again, and makes no database read for
it. Neither part changes a request or message format, a schema or a default; the admin realtime read gains one
counter. Slice 1 is not declared done yet ("Two pull requests" says what is owed). Of slice 3, the links between API
processes are built, and they carry the first traffic: every RTC signal goes straight from its arrival to its
recipient's socket, here or over the links, and through no inbox. Each API process reads its room from the
database once a second at most while its signals are between members ("Step 1, as it is built"). The notices that a session has moved go
over them as well (D1420). A message an application sends as fast takes the same way in rooms of any size
("Step 4, as it is built"). Nothing else of the design runs.
The binding decisions cover [delivery](../../docs/decisions/alm/d962-onwards.md#d1121),
[ownership](../../docs/decisions/alm/d962-onwards.md#d1122),
[replica transport](../../docs/decisions/alm/d962-onwards.md#d1123),
[qualification](../../docs/decisions/alm/d962-onwards.md#d1124),
[slice 1's lease reliance and reconnect bound](../../docs/decisions/alm/d962-onwards.md#d1132) and
[what a signal does while a handover is unanswered](../../docs/decisions/alm/d962-onwards.md#d1254).
[#1219](https://github.com/intact-software-systems/ar-eye-hunter/pull/1219) is the record of slice
1's rulings and baseline. The implementation goes in two pull requests (slice 1, "Two pull requests"). [#1194](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194)
holds the investigation. The diagnostic work landed on `main` in
[#1208](https://github.com/intact-software-systems/ar-eye-hunter/pull/1208) on 2026-12-19.
Reproduce measurements with those instruments present on both sides of a comparison, so
both revisions must include `d879dbef0d`.

**Scope.** Ruled on 2026-12-19: this is its own track after ALM 1.0. The maintainer on 2026-12-28: "I think we
should go ahead with the ready PRs once the evidence is clear and the branches are green. We don't have to wait for
1.0 cleared." So its pull requests merged when they were ready, before 1.0 too (1.0 since 2026-12-29). It changed none of the exit criteria in [the readiness plan](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-v1-production-readiness.md). Until a slice here lands, an RTC
signal that expires in the server's queue under load stays a stated limit of 1.0. Each slice that
ships adds its own rows to the carrier matrix, its cells to the conformance lane and its entries
to the limits page and the developer guide. For slice 1: the takeover adds its limits and the two-tab paragraph of
the API reference. It adds no matrix row, no lane cell and no guide entry: the carrier matrix and the lane cover
capabilities whose send ends differently on each carrier, and the guide covers what an application calls. The
takeover adds no send mode and no call; it closes the old socket a signal used to reach. #1229 changes a delivery, so
the three were checked again for it on 2026-12-24, with the same result. No matrix row: the rule decides which API
process writes a WS unicast, and no send ends differently on a carrier for it. No lane cell: a cell states what a
send's application sees on a carrier, and the rule changes that only for a session that connected again on another
API process, which the session ownership cluster proof exercises and no cell of the matrix names. No guide entry: no
call, option or result changes. What it costs is on the limits page (Carriers) and in the WS server README's limit 17.

## Why change this path

An RTC signal used to wait in the volatile inbox for a worker, and then for a database notice when its
recipient was on another process, and in the recipient's page in that page's inbox; the measurements below
are of that path. Slice 1 (#1229) took the database
read out of it ([D1254](../../docs/decisions/alm/d962-onwards.md#d1254)), and step 1 of the
traffic sequence took the inbox, the worker and the notice out of it
([D1270](../../docs/decisions/alm/d1270.md#d1270)). A signal names its room and passes only between
current members of it ([D1256](../../docs/decisions/alm/d962-onwards.md#d1256)). The sender's process reads the room
for that and remembers it for one second ([D1278](../../docs/decisions/alm/d1278.md#d1278)); the signals that
arrive meanwhile share the read ([D1279](../../docs/decisions/alm/d1279.md#d1279)). The recipient's page hands it
to its connection in the socket's turn since step 3 ([D1424](../../docs/decisions/alm/d1424.md#d1424)).
A message an application sends as fast takes the same way since step 4 ([D1426](../../docs/decisions/alm/d1426.md#d1426)).
Everything else live still takes the old path: any other application message goes through the shared inbox, a worker and a PostgreSQL notice.

```text
RTC signal, since steps 1, 2 and 3; an application's message sent as fast, to one member or the room, since step 4
Browser's socket in the calling turn → WS ingress → room of the last second, else one read → route decision in memory
  here      → socket of each recipient
  elsewhere → every replica link → route decision in memory → socket of each recipient
Recipient's socket → its callback in the same turn

Other live messages, today; a unicast as the example
Browser outbox → WS ingress → shared inbox → worker → router
  local  → socket
  remote → PostgreSQL NOTIFY → receiving replica → route decision in memory → socket

Target
Event ─────────────────┐
Latest value → pacing ─┴→ immediate ALM admission → chosen carrier
  WS  → ingress → local route and permission checks → socket
                  or one replica handoff → destination checks → socket
  RTC → established data channel → receiving endpoint checks
Both → receiver ALM validation → invoke callback in this turn
```

### Evidence and limits

Two natural 75-agent local PostgreSQL 17 recordings used three API processes, 25 Chromium
processes with three contexts each, staggered logins and concurrent formation. Values below are
means from the retained API journals for the failed and passing repeat in
[the investigation](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194#issuecomment-7865774100).
These measurements cover signaling of all three kinds. They are neither ICE-only nor hosted.

| Measurement                                        |           Failure | Passing repeat |
| -------------------------------------------------- | ----------------: | -------------: |
| Queue age at dequeue, excluding unclaimed messages |          9,452 ms |       3,835 ms |
| Local relay, including the post-write check        |          311.1 ms |        84.6 ms |
| Local generation check alone                       |          309.1 ms |        84.1 ms |
| Cross-replica publisher relay                      |          178.3 ms |        75.0 ms |
| Unclaimed expiries                                 |               301 |              0 |
| Mean excess timer interval on A / B / C            | 162 / 151 / 75 ms |  7 / 7 / 10 ms |

All 211 local and 569 remote relay records in the failure reported one query each. Local socket
work averaged 2.1 ms. Remote publication averaged 177.4 ms. These are application durations,
including driver and scheduling waits. They do not establish PostgreSQL execution time. Compute
mean excess tick interval per process from complete windows between first and last relay,
dividing total elapsed milliseconds by total samples and subtracting the 50 ms tick. Preserve
individual lag distributions separately. Averages of window maxima cannot recover them.

[Replay](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194#issuecomment-7867140822)
reproduced 117 unclaimed expiries and 27 readiness timeouts by holding dispatches to observed
duration floors. That establishes a sufficient mechanism, not the root cause of every slow
handler. The control delivered 294 directed messages twice but changed layout. Keep delivery,
layout stability and reciprocal connectivity distinct. The [hosted authentication experiment](https://github.com/intact-software-systems/ar-eye-hunter/issues/1194#issuecomment-7867322014)
lost ten logins at the browser deadline before RTC. Keep login capacity separate from relay results.

## Application contract

| Choice             | What happens                                                                                                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Immediate event    | Each event has independent meaning. Attempt it now or terminate locally. Never replace one ICE candidate with another.                                                                                                                                |
| Paced latest value | Keep the [existing live channel](../../examples/room-live-channel/README.md) cadence, per-stream identity, retention, supersedence, cancellation, expiry and drain budgets. Only the sender stages values. At release, use the same one-attempt path. |

Expose explicit mode selection through existing Rallar channel APIs. Preserve existing paced
semantics and handles. Do not reinterpret every best-effort envelope as an immediate event.
The application requests a mode and the effective topic policy must permit it. Enforce the
same rules independently at ingress and receipt. Reject conflicting guarantees such as ACK,
durable delivery, ordered tracks, outbox fan-out or authoritative mutations before attempting.
Retain ordinary commands, notifications and durable ALM paths for their independent purposes.

An immediate send produces its local result without waiting for a queue, a worker, readiness or
any answer from the network. Ruled on 2026-12-19: an immediate RTC room send stays signed, as
every ordinary RTC room send is since #1005, and signing in the browser is asynchronous
(`packages/shared/signature/ecdsa-p256-signature.ts`). So the send returns a promise on both
carriers, as every send does today (`packages/shared-web/browser/messages/browser-rallar-message-sender.ts`).
Over WebSocket it is decided in the calling turn. Over RTC it settles when the signed copy is
handed to the data channel. Nothing else may sit between the call and that hand-over.

Suggested result names describe semantics. Slice 2 starts with the fit check against the existing
send results and handle. One vocabulary is kept; the maintainer is asked before a new public name
is added (see "Still to be asked").

| Local result | Meaning                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------ |
| `accepted`   | Local carrier accepted this attempt. Neither server admission nor peer receipt is implied. |
| `dropped`    | No usable route, uncertain authority or exhausted capacity.                                |
| `expired`    | Original deadline already passed.                                                          |
| `rejected`   | Invalid envelope, denied scope or topic, incompatible policy or size violation.            |

A downstream drop is counted at its owner. Never send a delivery receipt, retry a failed
attempt, wait for readiness, ask for retransmission or silently redirect to a queue.
One attempt means at most one submission per selected hop and recipient. Preserve the message
ID and original deadline across hops. No ordering guarantee. Deliver in arrival order without
waiting for gaps. Use the existing [live ID rules](../../docs/decisions/alm/d852-d961.md#d902)
where applicable. Scope bounded in-memory markers by authenticated sender and message identity
within the correct tenant and recipient domain. Reject conflicting reuse. Suppress duplicates
within the retained window. Do not promise exactly-once delivery across restarts. In the browser
the retained window is the per-tab at-most-once record that
the ordered delivery plan added in #1195 (`AtMostOnceRuns`, used by
`BrowserMessageHandOvers`), on `main` since `e8f724671`: reuse it, and add no second record.

Invoke the registered callback directly after validation. Reserve capacity before invoking,
handle synchronous throws and observe asynchronous rejection without awaiting completion.
Release capacity once on return, throw or settlement. At the limit drop new work. A synchronous
handler can still block its thread. Applications must keep that work short. On the server, a
topic's handler on a topic that allows immediate delivery runs after the write and is not awaited
([D1251](../../docs/decisions/alm/d962-onwards.md#d1251)).

### Boundaries and pressure

Validate sender identity, application, workspace, topic, target, room scope where applicable,
expiry, freshness and capacity without an asynchronous authority read. RTC signals are the one
exception, for their room: the sender's process reads it from the database, and signals wait for that
read in a bounded line in its memory
([D1256](../../docs/decisions/alm/d962-onwards.md#d1256),
[D1273](../../docs/decisions/alm/d1273.md#d1273),
[D1278](../../docs/decisions/alm/d1278.md#d1278),
[D1279](../../docs/decisions/alm/d1279.md#d1279)). The exception also covers an
application message sent with the "fast" level, on a topic whose server policy allows it
([D1425](../../docs/decisions/alm/d1425.md#d1425)), and no other application event. Derive identity from the
authenticated endpoint. Enforce rate and byte budgets at the sender and per session at server
ingress. Bound recipient count, fan-out work, per-link outstanding bytes, outbound socket
buffers, duplicate memory and outstanding callbacks. Reuse existing ALM budgets and refusal
reasons. Do not create a fresh unbounded map for each stream.

Expose the effective maximum for a route. Apply the tightest topic and carrier limits to the
complete encoded envelope, including relay overhead. Recheck at each hop. For PostgreSQL a
notification must fit strictly below 8,000 UTF-8 bytes. Reject oversize before submission.
No fragments, stored references, database spill or queued fallback. A route whose full limit
cannot be known at the sender must enforce its own limit downstream.

Immediate means no application-level inbox, outbox, scheduled worker, pending-send list or
promise chain that serializes future events. RTC signals are the exception named above: the signals of
one sender to one recipient take turns, so that the wait for the room read does not reorder them (D1273).
It does not extend to application events. A "fast" message (D1425) waits for no other: it shares the remembered room read,
waits for it less than a second, and those that wait for one read leave together in the order they arrived
([D1426](../../docs/decisions/alm/d1426.md#d1426)). One more exception, for RTC signals alone: a signal that met a closed socket waits in the page's memory, at most 64 for a
connection, and is sent once when the socket opens (D1427). Network I/O still runs through the runtime and OS.
Bound native buffers and reserve headroom for the largest allowed frame. Observe each adapter's
actual acceptance semantics. A buffered write already accepted by the runtime must never be
sent twice. Refuse subsequent writes under pressure and discard expired frames on receipt.

## Who owns what

| Owner                                                          | Responsibility and reuse boundary                                                                                                                                           |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared` ALM and contracts                            | One policy decision and outcome vocabulary. Reuse envelope validation, topic policy, limits, identity and expiry. No database or replica technology in this layer.          |
| Shared WS and RTC carriers                                     | Implement immediate admission using existing transport primitives. Expose availability, capacity and size. Keep RTC negotiation separate from generic routing.              |
| `packages/shared-web`                                          | Expose the modes in the existing facade, reuse the sender's publication machinery and endpoint authority, invoke application handlers.                                      |
| Rallar Server connection lifecycle in `packages/shared-server` | Own socket generations, handover, revocation of ownership and reconciliation. Reuse existing session and topology lifecycle owners.                                         |
| Rallar Server authorization                                    | Project authoritative group membership, grants and revocations into scoped, versioned views. No transport selection.                                                        |
| Rallar Server live routing                                     | Validate in-memory eligibility, choose local targets or group by replica and submit once. No lease management or independent permission cache.                              |
| Rallar Server replica transport                                | General capability for authenticated peers, discovery, link health, bounded send and receive. No ICE, application or membership logic. Live delivery is its first consumer. |
| `apps/api-v1`                                                  | Decode configuration and compose existing Bun, database, lifecycle and transport adapters. Keep business policy in shared libraries.                                        |
| `packages/shared-test`                                         | Own reusable fixtures, distributed observations and comparative reports. The black-box app runs and presents them.                                                          |

Use existing libraries first. No new package, alternate protocol stack or second implementation
of the same policy. Extract shared synchronous decisions from current admission owners where
needed. Never call an asynchronous authorizer without awaiting it and treat that as approval.
If safe local evidence is unavailable, decline delivery. No new incoming database mutation
is authorized. Existing authoritative changes remain subject to AppInbox.

## Connection ownership and authorization

PostgreSQL owns durable truth. The connection lifecycle maintains an in-memory route from
scoped session to owner instance, incarnation and generation. The separate authorization view
answers whether the sender and recipient may participate. A route is never a permission.
Move all fresh socket currentness reads outside live delivery, including paced release, remote
receipt and fan-out. Keep a cheap final local generation and eligibility check at the write.

1. **Startup.** Discover peers and build each view from authoritative snapshots. Subscribe and
   reconcile across the snapshot boundary so concurrent changes cannot be lost. Keep affected
   routes unavailable until coverage is known. Apply committed changes monotonically using the
   order of one session's connections (`generationVersion`, D1137) and authoritative revisions, never
   lexical ID or arrival order. Room presence still orders its generations by process clocks.
2. **Handover.** Serialize competing claims at the existing authority boundary. Mark the affected
   route uncertain. The predecessor stops accepting and delivering for the old generation before
   acknowledging that specific handover. A late close or stale acknowledgement cannot retire a
   newer connection. The new owner activates only after that acknowledgement or safe expiry.
   Built: the connect claims the session from every other process that holds a record of it, not only
   from the direct predecessor; the predecessor closes that socket and then answers; an unanswered
   claim is repeated with a growing delay, also after the new connection closed, until the old
   connection's record is gone or the lease lapses. A process past its own lease deadline registers no
   new connect and answers no claim. It writes no live unicast to a connection it holds and publishes
   none for it; for a session whose socket it does not hold, it still publishes, as any process does.
   The details stand in
   [WebSocket connection holders](../../packages/shared-server/docs/persistence-and-replay.md#handover-between-api-processes).
   Built in #1229 as ruled ([D1254](../../docs/decisions/alm/d962-onwards.md#d1254)): the four places
   that write a live unicast ask the route and read nothing. They are the RTC signal relay, the
   server's own unicast, the local copy of a client's unicast, and the subscriber of a published
   unicast. A stored unicast sent from the outbox, the router's NACK, a view resync and topology
   replay do not ask it. A process writes to the session's newest connection it holds, also while it
   still awaits another holder's answer, and drops only a unicast for a connection it holds while its
   own lease is not valid. Where it holds no such connection the sender's process publishes, and a
   process that receives the publication writes only to a connection it holds. So for a signal the
   new connection does not wait for the acknowledgement or the expiry.
3. **Partition.** Safe expiry requires evidence that the old owner cannot still serve. Require a
   local fail-closed deadline checked even on resume from a stalled process, and authoritative
   expiry with the existing safety margin before takeover. If these cannot be established, keep
   the successor inactive. A missed heartbeat, elapsed local guess or disconnected link is
   insufficient. The reconnect delay this rule can cause is ruled: slice 1 measured on `main`,
   with the old owner reachable, paused and gone, how soon the old owner is proven stopped (see
   "Baseline, recorded"). The browser's wait is modelled from that, and the bound was ruled as
   today's lease, about 2 minutes ([D1132](../../docs/decisions/alm/d962-onwards.md#d1132)).
   [D1254](../../docs/decisions/alm/d962-onwards.md#d1254) amends it: a signal is not held back for that
   time. Fencing still relies on the existing lease, and a process whose own lease is not valid
   writes nothing to a connection it holds.
4. **Delivery.** Stamp the intended generation and scope before routing. A stale route can only
   drop. The destination verifies active ownership, authorization and deadline again. Never
   broadcast on a cache miss or redirect a frame to a replacement session.
5. **Recovery.** Invalidate affected views on a detected gap, loss of freshness or reconnect.
   Reconcile at startup, after interruption and periodically. Reconcile without holding the
   live call open. Discard delayed updates and never replay dropped events.
   Built for connection ownership: every 15 s each process closes a socket whose session the
   database names a newer WebSocket connection of, whether or not a claim was ever heard. Startup
   needs none, since a new process holds no socket. The times are in the linked section above.

A missed invalidation can be invisible until reconciliation. Prove a bounded validity mechanism
and a revocation barrier before relying on cached permission. Disable affected access at all
relevant enforcement points before reporting revocation effective, or wait until earlier grants
are provably unusable. A stale or partitioned participant cannot extend its own authority.
Keep membership revocation separate from socket replacement.

Both endpoints validate direct WebRTC traffic with fresh local grants. Topic policy must
explicitly permit peer delivery. A server cannot enforce cooperation by hostile peers or recall
bytes already sent. Keep sensitive topics on server-mediated routes. Select a ready RTC channel
or permitted WS fallback before the first attempt. Never wait for ICE or switch carriers after
attempting a send.

## Replica transport

RTC signals and messages sent as fast use the direct links between the API processes only; the stored levels go by PostgreSQL. No setting
chooses between them: the maintainer dropped `RALLAR_LIVE_TRANSPORT`, which was never built, on 2026-12-31
([D1496](../../docs/decisions/alm/d1496.md#d1496), which amends D1123; [D1271](../../docs/decisions/alm/d1271.md#d1271) had ruled it for signals).

Reject unusable identities, unsafe endpoints and inconsistent peer capabilities at startup. There is no automatic fallback.

**Discovery and links.** Use PostgreSQL for automatic discovery outside delivery. Evaluate the
existing lease owner for publishing an authenticated internal address and instance incarnation
before adding any state. Reuse it if its identity, lifetime and scope fit. Do not widen a lease
or add a direct write by assumption. One persistent, bidirectional native Bun WebSocket per
unordered replica pair. Both ends derive the same dialer from stable identity order. Resolve
simultaneous dials deterministically and reject superseded incarnations. Three replicas need
three links. Browser count does not determine mesh size. Measure connection and fan-out costs as
replica count grows.

**Trust and health.** Use private endpoints isolated from public browser routes. Automate
certificate issuance, renewal, overlapping trust rotation and retirement. Verify mutual TLS,
trust chain and expected peer identity against discovery on both ends. Test wrong identities,
expired credentials and live rotation against the deployed Bun version. No plaintext downgrade.
Use configurable transport ping intervals, missed-heartbeat thresholds and bounded reconnect
backoff with jitter. Measure RTT. Stop accepting live sends on unhealthy links. Restore service
only after authentication and reconciliation. Link health cannot revoke a server lease or
activate a replacement owner.

**One handoff.** A remote delivery goes over every link that is up, and each receiving replica
decides whether it holds the session's connection and writes
([D1258](../../docs/decisions/alm/d962-onwards.md#d1258), "Every other server (Recommended)"): the
route view knows whether a session is here, not which replica holds it elsewhere. Validate the authenticated
peer, capability, scope, sender, intended generation and frame bounds at receipt. No forwarding
loops. For explicit multicast and room broadcast resolve an authorized audience in memory,
and submit one envelope per link where it fits: no replica knows which other replica holds a
session, so the envelope goes to every other replica (D1258). Bound the work
and reject an oversized group envelope without fragmentation. Isolate slow recipients and
report partial outcomes independently. Use scoped room identity throughout.

## Ruled on review, and still to be asked

Ruled by the maintainer on 2026-12-19, in a review of this plan. The answers are quoted in
[D1121](../../docs/decisions/alm/d962-onwards.md#d1121) and
[D1124](../../docs/decisions/alm/d962-onwards.md#d1124).

| Question                                                                   | Answer                                               |
| -------------------------------------------------------------------------- | ---------------------------------------------------- |
| An immediate send over RTC: signed, and then not synchronous, or unsigned? | "Keep signing, result a moment later (Recommended)". |
| Is immediate live delivery part of ALM 1.0?                                | "After 1.0, own track (Recommended)".                |

Ruled on 2026-12-21 from slice 1's measurements, quoted in
[D1132](../../docs/decisions/alm/d962-onwards.md#d1132):

| Question                                                                        | Answer                                      |
| ------------------------------------------------------------------------------- | ------------------------------------------- |
| May fencing rely on the existing topology delivery stream lease?                | "Yes, rely on it (Recommended)".            |
| How long may fencing hold back live messages when the old server froze or died? | "Today's lease, about 2 min (Recommended)". |

Ruled on 2026-12-23 from an unmerged experiment, quoted in
[D1254](../../docs/decisions/alm/d962-onwards.md#d1254) with its figures: a signal for a player who
reconnected on another API process, while the new process does not know whether the old one stopped,
goes to the newest connection, "yes, deliver to the newest connection, continue". A process drops it
only when its own lease is not valid. This amends the second answer above: the hold of about 2 min
becomes no hold. The first answer stands.

Ruled on 2026-12-22 from prototypes, quoted in
[D1149](../../docs/decisions/alm/d962-onwards.md#d1149): the view's claim and release notices between
API processes go by PostgreSQL NOTIFY, "NOTIFY only (Recommended)". Lost and reordered notices are
tested before the view is called done.

Ruled on 2026-12-27, quoted in [D1420](../../docs/decisions/alm/d1420.md#d1420) with its figures: these notices go
over the replica links as well, "Also over the links (Recommended)". This amends D1149.

Ruled on 2026-12-24 from browser runs, quoted in
[D1255](../../docs/decisions/alm/d962-onwards.md#d1255) with its figures: a session whose second
tab's API process is killed between the stored connect and the open socket is left with no connected
tab until an application connects one again, "yes, state it as a limit, continue". It is a stated
limit on [the limits page](../../docs/rallar-alm-limits.md), no longer "not ruled". Letting the
older tab reconnect by itself is not ruled out; it needs evidence first that the older tab's process
can tell a dead newer connection from a live one.

Ruled on 2026-12-23 and 2026-12-24 for slice 3, each quoted in its entry with the question and
every option:

| Question                                                                              | Answer                                           | Entry                                                   |
| ------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------- |
| May the lease row carry the process's internal link address?                          | "yes, one column on the lease row, continue"     | [D1250](../../docs/decisions/alm/d962-onwards.md#d1250) |
| Where does slice 2's path run before slice 3 links the processes?                     | "Build slice 3 first"                            | [D1257](../../docs/decisions/alm/d962-onwards.md#d1257) |
| Which processes does a sender's process send to when the recipient is elsewhere?      | "Every other server (Recommended)"               | [D1258](../../docs/decisions/alm/d962-onwards.md#d1258) |
| The link to another process is down: what happens to a message for a recipient there? | "Drop and count (Recommended)"                   | [D1259](../../docs/decisions/alm/d962-onwards.md#d1259) |
| Which deployment are the links built for?                                             | "Separate hosts are coming"                      | [D1260](../../docs/decisions/alm/d962-onwards.md#d1260) |
| Do old and new API processes run side by side during a rollout?                       | "Yes, one after another"                         | [D1261](../../docs/decisions/alm/d962-onwards.md#d1261) |
| How long may a frozen process go unnoticed on a link?                                 | "1,000 ms for now, then measure"                 | [D1263](../../docs/decisions/alm/d962-onwards.md#d1263) |
| Who issues and renews the link certificates?                                          | "Private CA in the deploy scripts"               | [D1264](../../docs/decisions/alm/d962-onwards.md#d1264) |
| How does the rollout run that switches from database notices to links?                | "Stop all, start all, as today"                  | [D1265](../../docs/decisions/alm/d962-onwards.md#d1265) |
| May the lease row carry the link address? Asked again with options                    | "Yes, one column on the lease row (Recommended)" | [D1267](../../docs/decisions/alm/d962-onwards.md#d1267) |
| Which RTC signals take the direct path in step 1? Ruled on 2026-12-25                 | "All three at once (Recommended)"                | [D1270](../../docs/decisions/alm/d1270.md#d1270)        |
| Do signals keep the database notices as a second transport? Ruled on 2026-12-25       | "Direct links only"                              | [D1271](../../docs/decisions/alm/d1271.md#d1271)        |

The choices below are the orchestrating session's, on the maintainer's standing instruction
("choose recommended option for me if it is based on evidence and clearly the correct way"). The
maintainer has not ruled on them and can overrule them:

| Question                                                                  | Choice                                                    | Entry                                                   |
| ------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| How does the accepting end learn which certificate the dialing end holds? | A signed hello                                            | [D1268](../../docs/decisions/alm/d962-onwards.md#d1268) |
| Are slice 3's traffic steps built on the queue box?                       | No: straight from arrival, in one sequence with slice 2's | [D1269](../../docs/decisions/alm/d962-onwards.md#d1269) |
| May a process on PostgreSQL pub/sub start without the link settings?      | No: all six are required                                  | [D1271](../../docs/decisions/alm/d1271.md#d1271)        |
| How does one pair's order survive a step that waits before delivery?      | A chain for each sender and recipient, capped at 512      | [D1273](../../docs/decisions/alm/d1273.md#d1273)        |
| How does the room check work on the direct path?                          | A shared read, 30 s wait at most (building session)       | [D1279](../../docs/decisions/alm/d1279.md#d1279)        |

How a link bounds and paces signals ([D1272](../../docs/decisions/alm/d1272.md#d1272)) is the building
session's, within its task. Another choice on that instruction, the cap of 500 ms on the redial wait of a link that was never up,
is a tuning value and has no entry; it is under "Slice 3: send between API processes", with its figures.

Two more answers of 2026-12-24 are one-off process rulings, which the decision record leaves in
their pull request (slice 3, steps 1 to 3), quoted there with every option: where step 1 is merged,
"Merge with step 2 together", and whether a hosted, paid measurement of a link is run now, "Not
yet, ask again at step 3".

Two answers of 2026-12-24 were given after the links were built and measured without a hosted run.
Each is asked again at the point it names, so neither has an entry in the decision record.

1. The hosted measurement. Asked: "Should we pay for a hosted two-machine measurement of the server
   links now? We already tested the real link code for free, over a simulated network on this
   machine. With nearby servers (40 ms round trip) the 1,000 ms timeout gave no false 'down' reports
   at up to 1% packet loss (4.8 link-hours). A dead or cut-off server was noticed in about 1 second.
   What this cannot show is how often the real network drops out for more than 400 ms. The links
   carry no real messages yet. The repository states no machine prices, so I cannot give you the
   cost." Options: "Not now, after real traffic (Recommended)", "Not now, plus a free ping", "Yes,
   two new machines now", "No hosted run for this track". Answer: "Not now, after real traffic
   (Recommended)". Asked again on 2026-12-28, with step 1 live and its five hosted recipes green: "shall
   we rent two machines to measure the link between servers over a real network?" Options: "When servers
   separate (Recommended)", "Yes, measure now", "Never for this plan". Answer: "When servers separate
   (Recommended)": it is asked again when the place of separate servers is decided, and measured there. Until
   then all links stay inside one machine.
2. The regions. Asked: "Where will the separate API servers be? The free test showed that a link
   never comes up when the round trip between two servers is about 200 ms or more (0 of 6 links at
   200, 240 and 300 ms). At 160 ms it still connects, but needs almost the full 1 second allowed.
   Connecting shares its time limit with the 1,000 ms heartbeat. Your two regions today are
   Falkenstein (API) and Helsinki (games)." Options: "Same region or within Europe (Recommended)",
   "Several continents", "Not decided yet". Answer: "Not decided yet". Asked again on 2026-12-28, before step
   1 merged. Options: "Near each other (Recommended)" (one data centre or nearby places, for example all in
   Europe), "Different continents", "Not decided yet". Answer: "I haven't decided, but most likely A." It is
   asked again before separate servers are set up. The links stay made for nearby servers.

D1257 answers the order of slices 2 and 3: slice 3's link is built first. D1250 answers whether the
lease may carry an address; the incarnation needs no column, the row's key is one.

Still to be asked, each when its slice has the evidence:

1. Slice 2: the public result names, after the fit check against the existing send results.
   Answered in part on 2026-12-23, under delegation
   ([D1252](../../docs/decisions/alm/d962-onwards.md#d1252)): no new public result name; an
   immediate send returns the `RallarMessageHandle` every send returns, read through states that
   exist. How an application asks for an immediate send was answered on 2026-12-28: "App picks, server
   allows (Recommended)", a delivery level for each message
   ([D1425](../../docs/decisions/alm/d1425.md#d1425)). Its form is
   `reliability: 'fast'` ([D1426](../../docs/decisions/alm/d1426.md#d1426)).
2. Slice 3: the questions listed under "Slice 3: send between API processes", "Still open".

## Where this meets other work

- **#1195, ordered delivery in the browser.** It rewrote the browser send path
  (`packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts`) and added the
  at-most-once record. It is on `main` (`e8f724671`), so slice 2, which touches the same files, may start.
  Slice 1 is server-side and does not wait for it.
- **The sender's slow resend** (branch `claude/alm-sender-resend`). The ALM work loop runs its
  claims one at a time (`packages/shared/alm/work/al-work-loop.ts`), which is the same shape as the
  signaling worker here. The recorded baseline does not answer whether one cause serves both: it measured the incoming
  lane only.
- **The lane.** A page that sends only unstored, unordered traffic must make no admission-store
  operation; the `volatile-default` cell checks it. Immediate delivery keeps that cell green.
- **#1225, a fenced process's stale socket (D1136).** When topology delivery health fails, the
  process now drops incoming QueueBox cluster notices and closes its sockets before it joins queue
  work, so once the close succeeds a fenced process writes no frame to an old socket after its
  fence. The send-time connection check, D1136's part (a), is two pull requests (the maintainer,
  2026-12-22: "Split 1225", then "Readers first, two steps (Recommended)", D1140). First the
  readers: the WS outbox producer proof and the captured outbound policy accept an optional
  `admittedConnections` field that nothing writes (#1230). Then the writer, in three steps (the
  maintainer, 2026-12-22, D1154: "Client rows now, room next (Recommended)" and "Hold it
  (Recommended)"):
  1. **Client rows (step 2).** Merged as #1291. Client-state and personal CRDT rows name each WebSocket session's
     connection from the client rows their producers already read. The live send refuses a socket
     whose id differs from the named one and whose number is smaller; a refused row waits for a
     connection of that session still opening here. It merged after #1230 and after
     slice 1's takeover, which closes a session's older socket on another process: without that, a
     second tab there would stay open and miss these rows without being told.
     Done when the send, producer and hold tests are green and the old socket takes no client-state
     frame created after the reconnect. Measured on 2026-12-23 on three processes, 10 reconnects,
     before the takeover was on this branch (its code as of `0a8f64327`): 1,036 before and 0 after,
     with none missing on the new socket. With the takeover the old socket closes within
     milliseconds, so that count cannot be measured that way again. The `lost-notices` scenario of the
     session ownership proof stands for it: there the old socket stays open about 14 s because its
     process is not told. A member of the session's room renames its principal once through that
     process, and then the session renames its own three times. A rename stores a co-member view for
     the sessions of the room's other principal, so the member's is stored for the session, and it
     names the new connection as the session's own rows do. Only the rows that process takes from the
     queue itself can reach the old socket, so the two other processes are paused for the renames and
     the scenario reads from its log how many rows it sent. With the refusal switched off the old
     socket took 6 frames of the session's own rows and that view; with it, none of either. Every
     rename reached the new socket before the old one closed. Since #1229 the same scenario then
     has a second sender on that process send until the close (D1254). The renames come first, because
     those batches run until the close and the renames need the socket open.
  2. **Room presence learns the number (step 3, first release).** Group presence accepts an optional
     connection number on its session rows, and nothing writes it. It is not presence's own
     `generationVersion`, which is a connect time. Done when old and new rows both decode.
  3. **Room rows (step 3, second release).** Presence writes store the number, and room rows, room
     CRDT rows among them, name connections from presence without an extra read; the repair request
     `al-outbound-repair-admission.ts` builds for a room message then carries them too. A row written
     before presence knows the new connection names none or the older one, so it is not refused (15
     of 512 in a test with a 300 ms delay). Done when the same measurement counts only those.

  Room chat and live notices carry no producer proof, and view-invalidation rows (friends, parties,
  sessions) name no connection, so no step covers them. Until step 3 lands, room rows also still reach
  a session's old socket while it stays open.
- **#1236, a relay that fails after its local send (D1142).** Closed by step 1: no copy of a signal is
  handed on again, so the memory of written sockets and its tests are deleted with the relay.
- **Decision numbers.** D1118 is #1207's, D1119 #1204's and D1120 #1195's. This plan holds D1121
  to D1124, D1132, D1136, D1140, D1149, D1154, D1250 to D1252, D1254, D1255, D1257 to D1261, D1263
  to D1265, D1267 to D1273 and D1420 (D1262 and D1266 hold no decision). [D1253](../../docs/decisions/alm/d1253.md#d1253) records the
  maintainer's "Promise no order" ruling on inbound arrival order.
  D1142 is #1236's.

## First two implementation slices

### 1. Prove single ownership without a per-message read

**Baseline first, no product change.** When the baseline was taken the relay wrote to the local
socket and then awaited the currentness read, which #1229 deleted, and awaited the publication for
a recipient elsewhere, which step 1 deleted. Record, on three API processes
with PostgreSQL, how long the worker is held per signal and how queue age follows from it. Then
measure the same schedule with the worker's concurrency bounded above one, as an experiment that
is not merged. The result does not reopen the decisions. It says how much of the queue age is the
serial wait, and it is the comparison the replacement has to beat.

**Baseline, recorded.** The description of
[#1219](https://github.com/intact-software-systems/ar-eye-hunter/pull/1219) holds the protocol,
every run and the run and summary scripts; the two queue-analysis scripts are not kept. None of it is in the repository. All runs were local, on one machine:
three API processes, PostgreSQL 17, 75 agents. Nothing was hosted, and no run was repeated on
another machine.

- The serial worker is busy almost only with relays: 92 to 95 % of its signal batch time in nine
  natural runs. The local send with its currentness read is 21 to 33 % of that time, 64 to 86 ms
  mean per local signal. The cross-replica publication is 60 to 73 %. So slice 1's target is the
  local relay alone, and queue age stays limited by the publication until slice 3.
- Identical runs differ by −13 % to +24 % in mean queue age. Differences inside that range are not interpreted.
- Worker concurrency of 4 (unmerged experiment): mean queue age 3,006 ± 360 ms against
  4,421 ± 696 ms, three runs each, and each relay took about 2.3 times as long. Most of the serial
  wait turned into waiting for the API's 5-connection database pool.
- The currentness read removed without fencing (unsafe, unmerged experiment): queue age
  3,528 ± 322 ms against 3,544 ± 788 ms, three runs each, not separable. The publication rose from
  54 to 77 ms. The read's removal alone did not show up as queue age.
- Queue age is one connect burst behind a serial worker, not sustained overload: about 108 signals
  per process in the first 2 s against a service rate of about 13 per second.
- Reconnect delay, measured on `main` with today's lease: 65 to 71 ms with the old process healthy;
  its lease is seen lapsed 111.0 s after renewals are withheld, 113.5 to 121.0 s after a kill and
  120.9 s after a freeze. Ruled in D1132; a signal does not wait for it (D1254).

**What the view waits for.** Two findings of the design are separate work, and the
ownership view is built on both rather than repeating either:

- The order of one session's connections across processes
  ([#1224](https://github.com/intact-software-systems/ar-eye-hunter/pull/1224), D1137). A client
  session's connections are ordered by the number its ticket was issued with, not by a process's
  clock. The view applies changes by that order. Group presence has the same misorder and gets its
  own pull request.
- A fenced process must be silent
  ([#1225](https://github.com/intact-software-systems/ar-eye-hunter/pull/1225)). A process resumed
  past its lease wrote frames to its old sockets after fencing itself. Safe expiry may activate a
  successor only once that is closed.

Ruled on 2026-12-22, the maintainer's words: "1219 option B2". Option B2, as it was put: #1219
lands as the record it is (this plan, D1132 and the baseline), and the three-process proof
scenarios start on a separate branch as the first commit of the implementation pull request, "so
they exist and fail for the right reason when the view arrives". The question and all four options
are in #1219's description. The view waited for the order of connections that #1224 adds and the
close-before-queue-work sequence that #1225 adds. Both are on `main`, and the view is built on them.

**Two pull requests.** The first, the takeover, holds the ownership view, the takeover between
processes, its recovery without a notice, a lapsed lease read at each decision, and the proof
scenarios. The second, #1229, holds what changes a delivery:

- The relay's read of the session's current connection after its local send
  becomes a question to the view, and the read is deleted.
- So does the second read of that kind: a unicast the server itself publishes is written locally
  first, and the session's row is read uncached to tell whether that socket was current
  (`publishLocalFirstOrLiveWsNotice` in `publish-rallar-server-live-ws-notice.ts`, wired in
  `create-api-v1-ws-live-publication.ts`).
- The ruled rule at each place that writes such a message ([D1254](../../docs/decisions/alm/d962-onwards.md#d1254)):
  a process writes to the session's newest connection it holds, also while another holder's answer
  is awaited, and drops and counts a signal only for a connection it holds while its own lease is
  not valid.

Two more things were listed under #1229, and its diff holds neither:

- The 75-agent comparison with the baseline. Owed: one trial pair was made on a machine it overloaded and does not count ("Step 6, as
  it is built"). It needs three API processes, one PostgreSQL version for
  both sides, 75 agents in Chromium, and the protocol and the run and summary scripts that #1219's description
  holds and the repository does not. The slice is not done until its result is recorded here.
- An owner for "no unauthorized receipt". Step 5 has since shown it for a membership that ends; the row for topics with
  grants stays open. Slice 1 is not declared done by merging #1229 while that row is open.

Which of the two meets each condition of "Done when" below:

| Condition                                                    | Met by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline recorded                                            | #1219.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| No overlapping active owners                                 | The takeover, for the view: it answers "here" on at most one process. #1229, for delivery: the four places that write a live unicast ask the view. A process that has not heard of a reconnect still writes its old socket, for 15 s at most: a sender on that process reaches the old socket alone, and a sender on a third process reaches both sockets, as on `main` before the rule (the limit D1254 states; `lost-notices` holds the bound, `rtc-signal-delivery.test.ts` the third process). |
| No send to an obsolete socket after fencing                  | #1225, on `main`. The evidence here is pause-past-expiry alone, which waits out the lease, is run by hand and is in no lane.                                                                                                                                                                                                                                                                                                                                                                       |
| No unauthorized receipt                                      | After a logout: #1234, on `main` (D1141). The takeover adds nothing to it. Both revocation scenarios pass, but "relay after logout" is not exercised: the server has closed every socket first. After a membership ends: step 5 on three processes (`rtc-signals`, "A removed member"): one second after the answer the member gets and sends nothing more, signals and fast messages alike. The row for topics with grants stays open.                                                            |
| No database lookup during resolution                         | #1229. The view answers from memory and both reads are deleted. `rtc-signal-delivery.test.ts` ("follows the session by each process's own view, and reads nothing") fails with any decision but the view's; the black-box pool harness lost its mode for the deleted read (run by hand on a hosted fleet, not run here).                                                                                                                                                                           |
| Eventual recovery after reconciliation                       | The takeover (the four recovery scenarios).                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Drops counted while uncertain                                | #1229. A unicast is dropped only where the process holds the session's connection and its own lease is not valid (D1254), counted as `wsUnicastRefusedLeaseLapsedCount` in the admin realtime read. No cluster run reaches it (the fence closes the sockets first); unit tests hold it at the view and at each place.                                                                                                                                                                              |
| Reconnect delay measured in the three cases, its bound ruled | #1219 and D1132. D1254 amends the bound: a signal is not held back for it.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| #1224 and #1225 on `main`                                    | Both are.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Medium-scale PostgreSQL gate and topology replay, unweakened | Each of the two, on its own final revision.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Slice 1 is not done by merging both. It is done when both are merged, the 75-agent comparison is
recorded and the open row of "No unauthorized receipt" is answered.

**What dropping while uncertain would cost.** Measured on 2026-12-23 at `86e8a0785`, on three API
processes on one busy 4-core machine, the session's old connection on B and its new one on C:

| B at the reconnect | The new connection opens             | 5 of 5 relayed signals on it, from its opening | C certain that B stopped                     |
| ------------------ | ------------------------------------ | ---------------------------------------------- | -------------------------------------------- |
| Healthy            | median 260 ms, at most 471 ms (n 20) | 75 to 131 ms (n 10)                            | median 7.5 ms after the claim, at most 23 ms |
| Frozen             | at most 1.36 s (three runs of 20)    | 26 to 110 ms (n 10)                            | 113.6 to 119.1 s after the freeze            |
| Killed             | at most 1.36 s (three runs of 20)    | 50 to 81 ms (n 10)                             | 113.6 to 118.4 s after the kill              |

The signals were counted in a separate, quieter run; none reached the old connection. So a
reconnected browser waits for no proof that its old server stopped, neither on `main` nor with the
takeover. The step that drops while uncertain would make it wait: about 8 ms after a healthy server,
nearly two minutes of dropped signals after one that froze or died. D1132's question did not say so.
The maintainer weighed it on 2026-12-23 ([D1254](../../docs/decisions/alm/d962-onwards.md#d1254)): that
step is not built. A process delivers to the newest connection it holds and drops only when its own
lease is not valid. D1254 holds the figures of the three rules that were compared, and the one cost:
a sender on a process that has not heard of the reconnect reaches only the old connection until
that process notices, measured 3 to 8 s and bounded at about 15 s by the comparison with the
database.

Start with the [stale-socket regression](../../packages/tests/shared-server/rallar-system/communication/rtc-signal-delivery.test.ts),
the [authorized socket registry](../../apps/api-v1/src/runtime/rtc-topology/authorised-ws-connection-registry.ts)
and the [durable snapshot boundary](../../packages/shared-server/rallar-system/client-state/snapshot/cached-client-state-service.ts).
Map every current live caller, including receiver callbacks and paced publication. Identify
existing lifecycle signals, generation comparison, recovery and grant boundaries before adding
anything. Prove the stale-cache counterexample first. Leave existing production checks intact
until the replacement proves the same safety property.

Build and test the lifecycle-owned view and local eligibility decision against three real API
processes sharing isolated PostgreSQL. Force simultaneous reconnects, stale sockets, delayed
close, lost or reordered notices, partition, process pause past expiry, restart and revocation.
Prove no overlapping active owners, no send to an obsolete socket after fencing, no unauthorized
receipt, no database lookup during resolution and eventual recovery after reconciliation.
Count drops; a signal is dropped only where the process's own lease is not valid (D1254). Stop if safe expiry or authority freshness cannot be established.

Done when the baseline is recorded, the properties above hold in tests that fail without the
view, the reconnect delay is measured in the three cases and its bound is ruled, #1224 and
#1225 are on `main`, and the medium-scale PostgreSQL gate and topology replay pass unweakened.

### 2. Prove immediate WebSocket unicast with ICE

#1195 is on `main`, so this slice may start. The fit check of result names and handle is done
(D1252); the question it leads to is in "Still to be asked".

Trace one candidate from the [browser signaling adapter](../../packages/shared/webrtc/ws-rtc-signaling-transport-using-ws-q-box.ts)
through [WS ingress](../../packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts)
and the server relay to the receiving callback. Record actual work before changing it. Prove
that a blocked worker delays the old path, then prove the replacement submits before the
originating callback yields at each hop. Guard against hidden enqueue, async authorizer waits,
retry timers and SQL. Include one application-defined event to prevent an ICE-only shortcut.
The room read of D1256 stays on this path for RTC signals (D1279).

Slice 3's link is built before this slice's product code
([D1257](../../docs/decisions/alm/d962-onwards.md#d1257), "Build slice 3 first"). The steps of this
slice keep their order and are merged with slice 3's traffic steps into one sequence
([D1269](../../docs/decisions/alm/d962-onwards.md#d1269); the table is under "Traffic: one sequence
for slices 2 and 3" in slice 3), and the question of where its first step runs is closed.
Sender and recipient are on the same replica in this slice's own proofs. A recipient on another
replica is reached over a link; where the link is down it is dropped and counted (D1259). Nothing
falls back to the old path for it. Exercise unknown
ownership, expiry, invalid scope, duplicate IDs, unauthorized topics, oversize envelopes, slow
consumers, full buffers and thrown or rejected callbacks. A rejected send must produce zero later
attempts; the one exception is an RTC signal that met a closed socket (D1427). Test the composed browser and API, including the actual RTC state machine accepting a
candidate. Keep protocol-required pending ICE handling for remote descriptions separate from ALM
scheduling. Offers and answers take the same path as candidates (D1270); the browser sends an unanswered offer
again (RTC3).

Slice 2's own unit proofs are on one replica. The production signaling path on a cluster is replaced in
the merged sequence: its first step sends over the links straight from arrival (D1269). The session reads the run on one replica
that this slice first asked for as three processes, following D1269, which names three for the statement count. Not ruled by the maintainer.

Done when the paired 75-agent local run on three processes shows zero expired unclaimed immediate
messages and zero database operations on the path, and the public API snapshot, the browser
bundle check and the new lane cell are in the same change. For RTC signals "zero database operations"
means none but the room read, one a second at most for each room and API process (D1279).

#### What slice 1 left, and the steps of slice 2

Read and run on #1229's code on 2026-12-24. #1229 removed the per-signal database read; step 1 then took
RTC signals off the queue and the worker. A client's application unicast still publishes its notice
before it writes the addressee's connection here (`publishUnicastLiveWsNotice` in
`packages/shared-server/rallar-system/websocket/router/publish-rallar-server-live-ws-notice.ts`).
Such an event costs the queue box 23 SQL statements on the shared store and one notice. That count
leaves out what API-v1 adds: its three room authorization probes and the notice's `NOTIFY`.

What still queues or awaits, with what the baselines record. Each baseline names, in its file, the
step that deletes it:

| Hop               | What queues or awaits                                                              | Recorded today                                                                                              | Deleted by step                                        |
| ----------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Server, app event | The shared store, three room authorizations, the topic's handlers, then the notice | 23 SQL statements and one notice; waits behind a handler, dropped by the work queue at the end of its 30 s  | stays for stored messages (D1428); a fast one skips it |
| Recipient browser | An application event: inbound admission and work loop                              | Handed on after the socket's message turn, before any timer; a later message waits behind a running handler | stays for stored messages; a fast one skips it (4)     |

The steps in the last column are those of the one sequence under "Traffic: one sequence for slices 2
and 3" (D1269), which are not this slice's own numbers. Step 1 is built
and deleted the three server rows of a signal: it is delivered in the turn its frame arrived. Step 3 is
built and deleted the recipient browser's rows of a signal. Step 2 is built and deleted the table rows that the sender's outbox kept for a signal: the
frame is in the socket when `send` is called, before it is awaited. What is left between the socket and the native
connection is that connection's own chain of native calls, which no longer holds back another peer's.

No baseline records a number of microtask turns. The count differs from one message to the next on
the same path (on the server it alternates between about 22 and about 50 after the ingress has
returned; at the recipient it was between 110 and 157 from the socket's message before step 3), and it changes with
where the count starts. The baselines assert the two things that hold: the call returns before the
write, and the write happens before any timer runs. After slice 2 the claim is a different one and
is asserted as such: the frame is in the socket when the call returns, with no `await` between.

The statement baseline tells its statements apart by the start of their SQL
(`toStatementKind` in
`packages/tests/shared-server/rallar-system/middleware/rtc-signaling-relay-lane.test.ts`), so
unrelated work on the store's statements can break it. This slice's step 5 (6 in the one sequence)
deletes it once the comparison is recorded.

A message still being handled within 15 s of its end is handed over a second time (the stated
at-least-once limit, `docs/rallar-alm-limits.md`, "Delivery and repeats"). The browser baselines
and the relay's notice baseline show it. The server's application event baseline does not: its
handler runs once.

Facts the build must respect:

- With the socket closed, a send does not read `failed` today. A candidate's send is accepted,
  nothing is written, its rows wait and are gone when its 30 s end
  (`packages/tests/shared/webrtc/ws-rtc-signaling-transport.test.ts`). `no-route` is answered in
  three places, none of which a closed socket reaches: a fresh dispatch that is not durable, does
  not complete its receipt at admission and whose plan holds no prepared message; a repair with no
  prepared recipient attempt; and a plan that carries `no-route` as its own drop reason
  (`packages/shared/alm/outbound/compute-al-outbound-dispatch.ts`). An immediate send has no
  fallback, so it must read the socket in the calling turn, as `sendLive` does
  (`packages/shared/services/ws-queue-box-client-service.ts`), and end `failed` with `no-route`
  there.
- A room message is authorized by a read three times: at socket admission, again at dispatch and in
  the router (`authorizeRallarServerWsIngress` in
  `packages/shared-server/rallar-system/websocket/router/decode-rallar-server-ws-ingress.ts`). In
  API-v1 each is a version probe of the current room snapshot, one statement at least
  (`packages/shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts`).
  A message that names no room returns without it. The room list a process holds in memory answers
  without a read and is what room fan-out resolves its receivers from, but it can lack a session
  that joined and can name one that left until a lease ends (D1235, D1243). Whether an immediate
  room event may be authorized from it is answered: the list in memory is ruled out, and a room read answers for one
  second (D1425).
- A candidate that overtakes its offer is kept when its peer is admitted: it creates the
  connection, waits in it and is applied to the offer. From a peer the creation policy holds for now, the
  page that answers keeps every signal in memory itself, because an immediate hand-over has no queue (D1424;
  `packages/tests/shared/services/web-rtc-connection-service-held-signals.test.ts`).
- Messages that wait behind a running claim are not handed on in arrival order. Observed on
  2026-12-24 in the browser, on its memory store: eight events received 10 ms apart behind a held
  handler were handed on close to the order of their message ids, which are random. Not observed
  on PostgreSQL. No baseline asserts arrival order among queued messages.

Steps, each its own pull request, a test red first:

1. Server: an eligible ICE candidate whose recipient is connected here is written in the ingress
   turn, with no stored admission and no work row. The checks socket admission makes today stay,
   before the write: the origin (an open, authenticated connection whose peer is the sender), the
   scope, the protocol authorization, the application's own authorization and the installed
   authorizer (`readSocketAdmission` and `readScopedSocketOrigin` in
   `packages/shared/services/ws-queue-box-server/ws-queue-box-server-inbound-authority.ts`). Two of
   them are awaited today; the step's first red test shows which of them settle without a read for
   a candidate, and the plan's rule ("without an asynchronous authority read") decides the rest.
   The per-session rate and byte budget of "Boundaries and pressure" applies at this ingress. The
   frame and send admissions that exist (`packages/shared/services/ws-queue-box-server/capacity/`)
   are read first; whether they are that budget is not established. `not-here` goes over the links
   of slice 3 (see "Where step 1 runs before slice 3" below).
2. Browser sender: every RTC signal goes straight to the socket, past the outbox and the outbound
   chain. A closed socket reads `failed`, `no-route`, in the calling turn. All three kinds, as on the
   server ([D1270](../../docs/decisions/alm/d1270.md#d1270)); ruled by the maintainer on 2026-12-28.
   Built ([D1427](../../docs/decisions/alm/d1427.md#d1427)); see "Step 2, as it is built" below.
   Merged (`3186fe442`) and live: on the servers since 2026-12-30 16:35 UTC, on the pages of all six applications
   since 17:47 UTC.
3. Recipient browser: an immediate frame is validated and handed to its callback in the socket's
   turn. Duplicates are suppressed by the at-most-once record that exists. A candidate whose peer
   is held is kept until the peer is admitted or the candidate ends.
   Built for RTC signals ([D1424](../../docs/decisions/alm/d1424.md#d1424)); see "Step 3, as it is built" below.
   Merged (`fd638060e`) and live since 2026-12-29.
4. The application event, once its questions below are answered: on an immediate topic the
   router writes first and runs the handler without awaiting it (D1251). The direct path keeps no receipt, no order and
   no stored copy, so it must refuse a message that asks for a receipt, an order or durability.
   Built (D1425, D1426); see "Step 4, as it is built" below.
5. The composed proof and the measurement. This step owns what "Done when" and Scope ask for in
   the same change: the new lane cell, the public API snapshot, the browser bundle check, the
   carrier matrix row, and the entries of the limits page and the developer guide. Steps 2 to 4 run
   the snapshot and the bundle check whenever they touch `packages/shared-web`. The fault list
   above (unknown ownership, expiry, invalid scope, duplicate IDs, unauthorized topics, oversize
   envelopes, slow consumers, full buffers, thrown or rejected callbacks, a rejected send with zero
   later attempts, but for an RTC signal that met a closed socket, D1427) is owned by the step whose hop meets the fault: ownership, scope, topics, size
   and expiry at ingress by step 1; the sender's refusals and the rejected send by step 2;
   duplicates, expiry at receipt, slow consumers and callbacks by step 3; the handler's throws and
   rejections by step 4. Step 5 checks that none is left unowned.

To be decided before code. Each is named here, not decided:

- **Where step 1 runs before slice 3.** Closed on 2026-12-24 by
  [D1257](../../docs/decisions/alm/d962-onwards.md#d1257), "Build slice 3 first". The three
  readings put to the maintainer were "Merge now, production in slice 3", "Same server at once, else
  old path" and "Build slice 3 first". Slice 3's link is built before step 1's product code, so
  step 1 runs where a recipient on another process is reached over a link, and its `not-here` case
  is sent over the links (D1258), or dropped and counted where a link is down (D1259).
- **How a frame is known to be immediate.** Decided for RTC signals in the recipient's page: by the topic and the
  type of the envelope that exists, as on the server, and no field is added
  ([D1424](../../docs/decisions/alm/d1424.md#d1424)). For the application event of step 4: by the message's own
  `reliability: 'fast'` ([D1426](../../docs/decisions/alm/d1426.md#d1426)).
- **Where "dropped and counted" is read.** Slice 1 added its counter to the admin realtime read. A
  new counter there changes a public read surface and is named in the step that adds it.
- **D1251's premise, before step 4.** The question the maintainer answered said of the five
  server-side handlers "None checks or changes the message". Three of them check it. D1251 records
  the correction. Answered on 2026-12-24: put again against the corrected sentence, the maintainer
  answered "Ruling stands (Recommended)"
  ([D1251](../../docs/decisions/alm/d962-onwards.md#d1251)). Step 4 builds on it as recorded.
- **How an application asks for an immediate send, and how it is authorized.** Closed on 2026-12-28 by
  [D1425](../../docs/decisions/alm/d1425.md#d1425): a "fast" level that the app picks for each message and
  the server's topic policy allows, with the room read remembered for a second. The room list a process holds
  in memory is ruled out: it still named a member about 107 s after they had left.
- **How "zero database operations on the path" stands beside D1256.** Closed on 2026-12-26 by
  [D1279](../../docs/decisions/alm/d1279.md#d1279), chosen by the building session: the read stays. The
  condition reads "one room read a second at most for each room while its signals are between members, and no other
  database operation". Each API process
  does so for itself. Reads of one room never overlap. The other
  option, the room list the process holds in memory, needs no read, and it can name a session that left until a
  lease ends (D1235, D1243), so a leaver would pass for much longer than the second that is ruled (D1278).
- **`dropped` for uncertain authority.** D1252's table maps `dropped` with no route and with no
  capacity to the handle's states. It does not map `dropped` for uncertain authority. Since D1254 a
  unicast is dropped for that reason only on the server, where the process's own lease is not
  valid, so no sender's handle reads it in slice 2; the table is completed before one can.

No step of slice 2 as listed adds, moves or widens a database write: steps 1 to 4 each remove
writes from a path (the stored admission, the work row, the outbox rows) and add none. A step that
finds it needs one stops and puts the question as the mutation doctrine requires.

What slice 2 can be measured by here, without PostgreSQL 17 or the 75-agent rig: whether the frame
is in the socket when the call returns, the statements of the application event (23 today), the
outbox rows of a signal (3 before step 2, none now), the wait behind a blocked worker, and repeated
hand-overs. The queue age of the paired 75-agent runs is measured on three processes, where the
publication is most of the worker's time, so slice 2 alone is not read against it. Queue age and
time to connected need the rig, on three processes as well (D1269).

For every slice use strict red/green tests for fixes, observed baselines for new behavior,
independent review and focused package tests and type checks before broad gates. Run the
unweakened API medium-scale PostgreSQL gate for server changes, topology replay for lifecycle
changes and the repository state-write comparison if mutation concurrency changes. Distinguish
controlled failure reproductions from passing qualification. Never use an in-memory database
for these experiments.

## Slice 3: send between API processes

Built before slice 2's product code ([D1257](../../docs/decisions/alm/d962-onwards.md#d1257)). The
rulings are D1123, D1250, D1257 to D1261, D1263 to D1265, D1267 to D1273, D1279 and D1420, listed under "Ruled on
review, and still to be asked".

### What the code does today

- An RTC signal for a recipient on another API process goes over the links (D1270), and so does a message sent as fast (D1426). Every other unicast
  awaits a database notice
  ([router](../../packages/shared-server/rallar-system/websocket/router/publish-rallar-server-live-ws-notice.ts)).
- The notice is one `pg_notify` on the application pool, bounded at 8,000 bytes; a larger unicast
  is stored and sent by key, and the receiver reads it from the database.
- The notices that a session has moved go over the links and as a database notice; either copy is
  enough (D1420).
- The receiver decides with the session route view whether it writes (D1254). The view knows
  whether a session is here. It does not know which process holds a session elsewhere, which is
  why D1258 sends to every other process.
- Each process registers one lease row at start and renews it every 10 s; every process reads all
  lease rows once a second.

### Measured locally, 2026-12-24

One machine with 4 cores, PostgreSQL 16, three API processes, sender on A. One ICE candidate per
message, 1,450 bytes as a notice. Latency is from the sender's socket write to the recipient's frame.
Every message arrived once. These figures do not reproduce the 75-agent baseline above: publication
here takes 1 to 4 ms, there 54 to 77 ms.

| Load on the machine | Path | Rate    | n per run | Runs | p50 (ms)     | p99 (ms)      | max (ms)      |
| ------------------- | ---- | ------- | --------- | ---- | ------------ | ------------- | ------------- |
| quiet               | A→B  | 1/s     | 200       | 3    | 5.02 to 6.42 | 7.75 to 13.37 | 9.85 to 13.50 |
| quiet               | A→B  | 20/s    | 400       | 3    | 4.79 to 5.43 | 11.0 to 45.9  | 19.9 to 238   |
| quiet               | A→A  | 20/s    | 400       | 3    | 3.35 to 3.72 | 6.47 to 8.92  | 10.1 to 26.7  |
| quiet               | A→B  | 200/s   | 2,000     | 3    | 3.28 to 3.65 | 11.6 to 30.7  | 31.9 to 83.1  |
| quiet               | A→A  | 200/s   | 2,000     | 3    | 2.17 to 2.42 | 9.65 to 13.7  | 13.8 to 37.2  |
| 4 CPU hogs          | A→B  | 200/s   | 2,000     | 1    | 51.4         | 1,076         | 1,409         |
| 4 CPU hogs          | A→A  | 200/s   | 2,000     | 1    | 6.67         | 71.6          | 145           |
| quiet, burst        | A→B  | 2,000/s | 1,000     | 2    | 1,386, 1,641 | 2,349, 2,640  | 2,443, 2,716  |
| quiet, burst        | A→A  | 2,000/s | 1,000     | 2    | 632, 790     | 1,329, 1,607  | 1,353, 1,626  |

- The awaited notice took 0.93 to 1.97 ms on average when quiet and 3.59 ms under the hogs. The
  worker relays one signal at a time, so under load the wait became queue age: 148 ms on average,
  1,059 ms at p99.
- Order across processes was not kept under load: 486 of 1,000 messages in the burst and 353 of
  2,000 under the hogs arrived before the message sent just before them. On one process none did.
- A fourth quiet run, with the server's timing logs switched off, is not in the table because its
  setting differs; it gave the same picture (A→B p50 6.34 ms at 20/s and 3.05 ms at 200/s; A→A 3.65
  and 2.14 ms; n as above).
- Per cross-process signal the sender's process ran one `pg_notify` and about 12 reads of
  `resource_inbox`; a local signal ran about 8 reads. No insert or update per signal.
- None of those reads concerns the signal. This is the orchestrating session's read-only breakdown
  of the same statement log, 2026-12-24 (recount at 5/s: 11.9 across processes, 7.9 on one); the
  building session checked the code references and did not rerun the count:
  - The signal is in memory from ingress to socket.
  - Each read belongs to a pass of the shared queue engine: 3 page reads of the durable WebSocket
    inbound lane (NEW, RETRY, RESERVED; `readinessMemoryMs: AL_WORK_PROBE_EVERY_ROUND` in
    `packages/shared/alm/inbound/lane/al-inbound-store-lane.ts`) and 1 work probe of AppInbox and
    AppOutbox. That is 4 statements per pass.
  - A signal causes passes only through `commitWork` in that file, which wakes the engine
    (`committed` in `packages/shared/alm/work/al-work-loop.ts`), and through the wake at the end of
    a batch: 2 passes on one process, 3 across processes, because the awaited `pg_notify` keeps the
    batch open across a timer turn (the relay step 1 deleted).
  - The results cannot change what is delivered. They are inferred to be empty polls; that was not
    observed row by row.
  - The count depends on the rate. Estimated from the commit counts, not measured: about 23 and 18
    reads per signal at 1/s (across, one process), 9.7 and 4.1 at 20/s, 4.3 and 3.5 at 200/s.
  - A link removes the notice and at most the third pass. Only a signal that never enters the
    volatile inbox removes the rest
    ([D1269](../../docs/decisions/alm/d962-onwards.md#d1269)).

A prototype outside the product code, two Bun processes on loopback, frames of 1,430 bytes:

| Transport             | One way p50 (ms), 1 / 20 / 200 per s | p99 (ms) at 200/s | Open and first answer p50 (ms) |
| --------------------- | ------------------------------------ | ----------------- | ------------------------------ |
| WebSocket             | 0.26 / 0.25 / 0.16                   | 0.31              | 0.87                           |
| WebSocket, mutual TLS | 0.30 / 0.27 / 0.17                   | 0.30              | 2.84                           |
| TCP                   | 0.29 / 0.27 / 0.15                   | 0.28              | 0.59                           |
| TCP, mutual TLS       | 0.30 / 0.30 / 0.18                   | 0.31              | 2.44                           |
| fetch keep-alive      | 0.53 / 0.48 / 0.31                   | 0.55              | 1.31                           |
| HTTP/2                | 0.72 / 0.55 / 0.30                   | 0.46              | 2.60                           |

n is 200, 400 and 2,000 for the three rates, and 50 for the opens.

- A killed peer was seen in 1.8 to 3.3 ms on every transport, with one frame lost.
- A frozen peer gave no sign on a WebSocket or a TCP connection. At 200 frames a second, every one
  of 1,000 sends to a peer stopped for 5 s was reported as written, and all arrived up to 5 s late.
  The kernel took about 4 MB before Bun reported a queued frame, which is about 14 s at that rate.
  Only a heartbeat finds a frozen peer there. The request transports differ: fetch and HTTP/2 saw
  the stopped peer after about 1 s, when requests timed out, and lost frames (fetch delivered 514
  of the 1,000, HTTP/2 201).

### The write outside AppInbox

Slice 3 as planned needs one database write, the one D1250 answers: the link address in a new
nullable column of `rtc_topology_delivery_stream`, written by the insert that registers the stream
at process start, and on no path a request, a WebSocket frame or a peer message can start. The
address does not change while a process lives, so the lease renewal stays as it is. Writing the
address at renewal, or a row that says which process holds a session, would each be a new write
and a new question; neither is planned (D1258 needs no such row).

`npm run check:direct-writes` passes on `main` with 199 surfaces. With the insert widened by one
column in a trial that was not committed, it passed with no surface added, removed or changed. The
check does not see the wider insert; a pass is not evidence that nothing is written outside
AppInbox, so the pull request that adds the column carries the disclosure and D1250's wording.

### Deployment and rollout, as the repository shows them

- The three API processes run on one machine, bound to `127.0.0.1` ports 8080 to 8082, behind Caddy
  ([role script](../../scripts/hosted-rallar/controller/rallar-controller-role.sh)). Separate hosts
  are coming (D1260): the published address must then be one another host reaches, and the links keep
  mutual TLS. Until there is a second host the scripts publish `127.0.0.1` (D1274).
- Caddy obtains the certificates of the public hosts. The certificates between API processes come
  from the deploy scripts, as "Link certificates and the check before the stop" below describes.
- The controlled rollout stops every API process, applies the migrations, starts them all and then
  waits for their health ([rollout script](../../scripts/hosted-rallar/controller/08-rollout-controller.sh)).
  Old and new processes do not run side by side in it today. In its two logged runs with three
  processes, none served for about 9 s (2026-11-26) and about 98 s (2026-11-08, when one process
  did not stop on SIGTERM and was killed after 90 s). A process took 3 to 4 s from start to
  listening.
- A rollout that restarts one process after another (D1261) does not exist in the scripts yet. Its
  overlap would be the start time of a process, 3 to 4 s, times the processes restarted, plus
  whatever the script waits between them. The rollout that switches from database notices to links
  runs as the script does today, all stopped and then all started (D1265), so old and new processes
  never meet in it. After it both sides of a rollout speak links, and a link refuses only a peer
  that states another protocol version.
- **Merging rolls out the API and the game servers by itself.** The API goes first and does not wait for
  the Release Gate (`.github/workflows/hetzner-supported-distributed-manifests.yml`, on every push to
  `main` that its risk selection takes): in three runs of 2026-12-25 its rollout ended 18 to 28 minutes
  after the merge. The game servers follow once the Release Gate and the pages are green
  (`.github/workflows/deploy.yml`, job `games-server`). The repository variable
  `GAMES_SERVER_AUTOMATIC_UPDATE` set to `off` holds back the games only; nothing but disabling the first
  workflow holds back the API. Each rollout stops all processes of its host and then starts them all
  (D1265). The two hosts have separate databases, so they need not change together. Both have had the
  certificates and the six settings that step 1 requires (D1271) since 2026-12-26, with #1402.
- **Going back.** The API: run "Deploy Hetzner Controller" with the commit before. The next push to `main`
  that is selected rolls it forward again, so revert the change on `main` as well. The games: set
  `GAMES_SERVER_AUTOMATIC_UPDATE` to `off`, then run "Deploy Hetzner Games" with the commit before. Both
  stop all and start all, which two protocol versions need in both directions, as they make no link
  with each other: while a process of each runs, signals and fast messages between them are lost both ways. The settings may stay; the build before takes them too. There is no schema or
  stored-data change.

### Link certificates and the check before the stop

This part must run on the live servers before a build that requires the six settings
([D1264](../../docs/decisions/alm/d962-onwards.md#d1264), "Private CA in the deploy scripts"). With
it the API processes hold their links and send nothing over them before step 1 of the traffic below.

What the live scripts did before it, read in the code and shown by a run of the whole script with
recorded commands: they gave no server any of the six settings, and a rollout stopped every server
of the role, migrated and started the new build without asking it anything. A build that refuses its
configuration was seen only then, as a unit that restarts every 5 s while nothing serves.

**Certificates** ([D1274](../../docs/decisions/alm/d962-onwards.md#d1274),
[script](../../scripts/hosted-rallar/controller/rallar-replica-link.sh)):

| What               | Choice                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authority          | One per controller host, made by the first rollout: EC P-256, may issue leafs only, 3,650 days. `/etc/rallar/replica-link-ca`, folder `0700`, key `0600`, root. Never copied, never printed.     |
| Leaf               | One per host, shared by its processes: EC P-256, `CA:FALSE`, `serverAuth` and `clientAuth`, 730 days. `/etc/rallar-replica-link`, folder `0750` `root:rallar`, key `0640` `root:rallar`.         |
| Identity           | A subject alternative name for the host of the advertised address, which is what the link checks on both ends: `IP:127.0.0.1`.                                                                   |
| Addresses          | Listen and advertise on `127.0.0.1`, at the HTTP port plus 100: 8180 to 8182 on the API host, 8190 and 8191 on the games host. Nothing outside the host reaches them.                            |
| Second run         | Changes no file.                                                                                                                                                                                 |
| When it is live    | Prepared in a folder beside the live files, checked there, and put in place by renames only when the new build accepts. A refusal or a full disk leaves the present files.                       |
| Renewal            | Any rollout with less than 365 days left issues a new leaf. A leaf that names another host, does not match its key or is of another authority is replaced too, as an interrupted run leaves one. |
| The authority ends | An authority that would end before a new leaf is replaced together with the leaf. All processes of the host restart in that rollout, so no overlap of two authorities is needed on one host.     |
| Seeing it expire   | Every rollout prints the end dates. `07-status-controller.sh` warns below 180 days or when there is no certificate.                                                                              |

The leaf is not under `/etc/rallar`, which only root can enter: the servers run as `rallar`. The long
life is deliberate. A process does not start with an expired certificate, so a short life would turn
"no rollout for three months" into an outage at the next restart, and it would protect little: the
key is on the same host as everything it opens. What it guarantees is a little over **one** year after
the last rollout, not two, because a rollout keeps a leaf that has 366 to 729 days left. The warning
is seen only by someone who runs the status script; without a rollout nothing else looks.

**Separate hosts later.** The folders, the six settings, a port per process, the renewal and the check
stay, and no stored data changes, because a process publishes its address anew at each start. Three
parts are replaced, and nothing of this is built:

- The authority per host. One authority must sign for all hosts. Its key stays off the API hosts, and
  only leafs and the authority's certificate are copied to them.
- The one constant `RALLAR_REPLICA_LINK_HOSTNAME`. It is the listen address, the advertised address
  and the name in the leaf at once; each host then has its own private address.
- The byte comparison of `ca.crt` with the host's own authority. Replacing a shared authority needs a
  file with two certificates for a while (D1264). Given such a file, today's script replaces it with
  one certificate and issues a new leaf.

Outside these scripts, a rollout must stop all and start all across hosts (D1265), and the database
must be one that every host reaches.

**Game servers** ([D1275](../../docs/decisions/alm/d962-onwards.md#d1275)). Each is one process with a
database of its own, so its link has no peer. Measured on one Relic Hunter server, 200 room
creations a run, three runs each, on a machine with other load:

| Setting                                 | Room creation p50, ms | p99, ms       | Database connections | Transactions per second at rest |
| --------------------------------------- | --------------------- | ------------- | -------------------- | ------------------------------- |
| `RALLAR_DB_PUBSUB=postgres`, no link    | 48, 48, 47            | 122, 106, 123 | 7                    | 5 to 6                          |
| `RALLAR_DB_PUBSUB=disabled`             | 47, 51, 37            | 95, 114, 92   | 6                    | not separated from other work   |
| `postgres`, with a certificate, no peer | 41, 48, 38            | 90, 111, 73   | 7                    | 7 to 8                          |

The three do not differ beyond the noise. `disabled` would save the certificate, but it
moved RTC signals from memory to the database inbox when this was chosen, `prod-hardened` refuses it, and a second
process beside the first would silently reach none of its sessions. So the game servers get a
certificate that serves no link. The reason about RTC signals ended with step 1, which takes
signals out of that inbox. The maintainer was told that a server that runs alone may turn the
pub/sub off instead, except on `prod-hardened`, so that choice stays open to them.

**The check before the stop** ([D1276](../../docs/decisions/alm/d962-onwards.md#d1276),
[script](../../scripts/hosted-rallar/controller/rallar-configuration-check.sh)). Each of the three
servers has `src/check-configuration.ts`, which runs the server's own configuration reader and the
link's own certificate checks and opens no database and no port. The rollout writes the units and the
API's environment file beside the live ones, and `systemd-run` runs the check with the properties of
each written unit, so user, sandbox, file rights and the order of environment files are the unit's.
A refusal ends the rollout with the build's own reason; the services, units, environment file and
certificates are as they were. A build that has no check is refused before anything changes.
Going back runs the scripts of the commit it goes back to, so an older build never meets this script
on a supported way (D1276).

Shown locally with three API processes on the files and units the scripts wrote, on Bun 1.4.4 and
1.4.5: every process has its 2 links up; a second run leaves all five files byte for byte the same; a
leaf with 100 days left is replaced and the links are up after stop all, start all; an expired leaf,
one for another host, one of another authority and a missing setting are each refused by the check;
two running processes refuse a third that has another authority. The check took under 0.2 s a
process.

What stays open:

- The check cannot see a port that is taken, a database that is down or a migration that fails.
- The check reads the unit the scripts write, not the drop-in files (`<unit>.d/*.conf`) a server may
  have besides. systemd adds those at the start, so a setting that only a drop-in changes is not
  checked. The log of a live rollout shows two on the first API process, `10-metered-turn.conf` and
  `deno-runtime.conf`.
- After a rollout the leases of the stopped processes stay valid for up to 120 s. Before step 1 each
  process listed them until then as links that are down and counted `hello-refused`, because a new
  process listens at the same address. Since step 1 a process reads the newest row of each address only
  (D1270), so a stopped process that was started again is not listed.

### Each build in its own folder

**A slice of its own, to merge before the first traffic step**
([D1277](../../docs/decisions/alm/d962-onwards.md#d1277)). Built in its own pull request.

**The problem.** Before this slice there was one checkout per host. A rollout moved it to the new commit and
replaced its packages while the old servers still ran from it, and only then built, checked and stopped. So
until the stop, and after every rollout that ended before it, a process that restarted by itself
(`Restart=always`, 5 s after its end) or with the host did not come back as the build that was running:

- When the build refused its configuration, that process ended and restarted every 5 s. With one API
  process down Caddy uses the other two; with one game server down that game is down; after a reboot
  everything is.
- When the check itself failed, the new build started with the old unit, on a database that was not
  migrated, and stated the old build id.
- While the packages were being replaced, which took 45 to 50 s on the API host on 2026-12-25, a
  process could not start. Measured with real API processes: it ended at once with "Cannot find
  package", again and again until its packages were back.
- The first traffic step raises the link protocol from 2 to 3. One restarted process then has no link
  to the two old ones: that step's own measurement saw 0 of 50 signals arrive from new to old. D1265
  says that old and new never meet, and nothing would report that they did.

It was so before the check as well, but the check adds a reason to stop there, and it turns a loud
failure into a quiet one. A restart in that window is not likely: PostgreSQL on the API host has been
up since 16 October, so the host was not rebooted in over two months. How often a process crashed was
not counted.

**The design** ([script](../../scripts/hosted-rallar/controller/rallar-build-folders.sh)).

- **Layout.** `/opt/rallar/ar-eye-hunter` stays the host's one clone. Each rollout adds a git worktree of it
  at `/opt/rallar/releases/<commit>-<six characters>`, and installs, builds and checks there. The folder is
  always new, also for a commit that ran before, so no rollout installs into a folder a server runs from
  and no folder needs a mark that it is complete.
- **The unit names the folder.** `WorkingDirectory` is the only record of which build runs: there is no
  `current` link that could say something else. Status, headless workers and the rollout itself read it
  there.
- **What changes when.** Up to the stop nothing but the new folder and the clone's `.git` changes, and the link
  certificates in the year they are renewed, which the old build accepts too. After
  the stop come the units, the environment file, the migration and the start. The units used to be
  written before the stop.
- **Nothing starts on a store that is not migrated.** Each unit has the condition that its store failure
  file is absent. The rollout writes that file before the unit that names the new build, and the
  migration removes it when it has succeeded. Each game's unit changes right before that game's own
  migration, so when the first game's migration fails, the second goes on as the old build.
- **A unit is whole or unchanged.** The new units are written to a folder beside the live ones and put in
  place by renames, and every failed write ends the rollout. The API's environment file changes the same
  way: writing it in place could lose the database address and the secrets on a full disk.
- **First rollout.** The old units name the clone, so the clone is simply the running build's folder. The
  new build gets its own folder like any other. Nothing is moved or converted.
- **Going back to a commit from before this slice.** The workflows run that commit's own rollout
  scripts. They know only the clone, which is still a clean checkout: they move it, install there and write units that
  name it. The build they replace is in its own folder, so it is untouched until they stop it. They have
  the old weakness only for a rollout that follows while the clone is the running folder.
- **Forward again.** The same as the first rollout. Going from a new commit to a new commit is a rollout
  like any other, with its own install of about 45 s.
- **Removal.** At the start of a rollout, before the new folder is made. Kept is every folder that a unit
  file of the host names and every folder in which a process runs; the rest goes, by
  `git worktree remove`, which by itself refuses the clone and anything that is not a worktree of it. A
  removal that was killed leaves a folder without its `.git` file, which git refuses too; so
  `git worktree repair` runs first, which writes that file again for the worktrees git knows. It also does
  so when somebody replaced a build by hand with a worktree of another repository at the same path, and
  that one would go. The script has no `rm` of its own for a build folder. When the units cannot be read nothing is removed.
  Nor is it when a living process does not show its folder: a rollout is root, which normally sees every process, so
  that is a state nobody foresaw, and a folder too many is the cheaper mistake. A process that ended says
  nothing and hides no other. The clone's own `node_modules` goes when nothing runs from it.
- **Disk.** One build is about 1 GB (0.7 to 0.8 GB packages, 155 MB files; the history is shared). A host holds the
  running and the previous build, one more when the headless workers' unit names an older one. The hosts
  have 17 (API), 27 (games) and 30 GB (control server) free.
- **Owners.** The build folder belongs to `rallar`, as the checkout did. The servers' sandbox keeps it
  read-only for them.

**A rollout that is killed**, by step:

| Killed                                                   | What runs              | After a crash or a reboot                                                                                |
| -------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Before the stop, at any step                             | The old build          | The old build. The next rollout removes the rest                                                         |
| Between the stop and a server's store failure file       | Nothing                | The old build, on its database                                                                           |
| Between that file and the server's new unit              | Nothing                | Nothing: the old unit has the same condition. The next rollout brings it up                              |
| Between a server's new unit and the end of its migration | Nothing                | Nothing: its store failure file is there before the unit, and only a migration that succeeded removes it |
| The same, for the other game                             | Nothing                | The first game: the new build, migrated. The second: the old build, on its database                      |
| After it                                                 | The new build, in part | The new build                                                                                            |

**The followers.** The games change detection and the build-id check ask the running servers for their
build id, so they need no change. The workflows of the games and of the control server
([D1371](../../docs/decisions/alm/d962-onwards.md#d1371)) also state the commit that is installed; they read it
from the folder that the server's unit names, because the clone no longer says anything about what runs. The readiness check reads the packages' hash and the
Playwright version from the commit, not from a folder. The headless workers run from the servers' build
and lose their `npm_ci` option, which would have replaced the running servers' packages. The migration runs
from the new folder.

**The control server** is on a host of its own, with its own clone, and is rolled out by the same script in
its role. It had the same defect (its first rollout, on 2026-12-26, ran `npm ci` for 26 s in the folder it runs
from), and gets the same folders with no rule of its own. It has no database, so no
store failure file: a kill between the stop and its new unit leaves the old build, and after the unit the new
one. An old build may not read runs that a new one stored (D1371), so the copy of the stored runs still comes
before the stop. The headless workers of that host go on from the folder of the build they were started with.

**The smaller alternative** was to put the checkout back after a failed rollout and run `npm ci` again. It
does not meet "Done when": during the install, 34 to 44 s on the hosts, no process can start, and the
repair adds a second such time. Two fixed folders used in turn would need no removal, but the headless
workers' unit can hold the one while the servers hold the other, and then there is none left.

Done when: a rollout that is refused, or that fails in `npm ci`, leaves a host on which killing a
server's process starts the old build again, and a restart during `npm ci` succeeds.

### Steps

| # | Behaviour                                                                                                                                                           | Deleted | Done when                                                                                                                     |
| - | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1 | A link that carries nothing: listener, dialer, one link per pair, hello, heartbeat, redial, clean stop                                                              | nothing | A killed peer is down within 50 ms, a frozen peer within the heartbeat timeout, and the link is up again after the thaw.      |
| 2 | The API starts the links: configuration, the address on the lease row at registration (D1250), peers read with the peer read, link state in the admin realtime read | nothing | A new process is linked within 2 s of its registration; the direct-write check passes; the disclosure is in the pull request. |
| 3 | Mutual TLS; no certificate, a certificate of another authority, a certificate that does not name the host dialed, and a stream id with no valid lease are refused   | nothing | Each refusal is shown by a test, and those the service sees are counted; nothing is dialed or accepted in the clear.          |

Steps 1 to 3 are the link, its discovery and mutual TLS; they carry no traffic and stand as built.
The traffic steps this table held (a bounded send, the RTC signal over every link, other unicasts,
the lease fence on the receive side, the cutover) are not built on top of the queue box. They are
merged with slice 2's steps into one sequence, "Traffic: one sequence for slices 2 and 3" below
([D1269](../../docs/decisions/alm/d962-onwards.md#d1269)).

Steps 1 to 3 reach `main` in one pull request. Step 1 is not merged alone (the maintainer's "Merge
with step 2 together", quoted in that pull request), and a listener the API starts before mutual TLS would let anything that reaches its
port hold connections and, knowing two stream ids, take a peer's place, so step 3 comes with them:
the API never starts a link in the clear.

Built so far, steps 1 to 3: [the replica link](../../packages/shared-server/rallar-system/replica-link/replica-link-service.ts)
with [its socket port for Bun](../../apps/api-v1/src/runtime/create-bun-replica-link-socket-port.ts),
over mutual TLS only, and [its start in the API](../../apps/api-v1/src/runtime/start-api-replica-links.ts).
These steps carried no traffic; step 1 of the one sequence below puts the RTC signals on the links.

- **In the API.** Six settings turn the links on (`RALLAR_REPLICA_LINK_*` in
  [the environment reference](../../docs/environment-variables.md)): the listener's host and port,
  the advertised address, and the paths of the certificate, its key and the authority. With none,
  the process starts no links and logs one line saying so; with some but not all, it does not
  start. With `RALLAR_DB_PUBSUB=postgres` all six are required since step 1 of the one sequence (D1271). There is no setting for a link in the clear. A configured process that cannot hold links
  does not start either: it checks its own identity once (below), and its listener must listen.
  The order is listen, then register, then peers. The registration insert waits for the listener
  and then writes the advertised address into the lease row (D1267); nothing updates it, and no
  row names an address nobody listens on. Once registered, the process reads once a second the
  other streams that hold a valid lease and an address, and keeps one link to each.
- **An extra read, which the approved question did not say.** The question of D1250 and D1267 says
  peers read the address with the read of the lease rows they already make every second. As built it
  is a `select` of its own: one per process per second, and one more on each end of each handshake.
  The existing read is the topology replay's `discoverPublishers`
  (`packages/shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-replay-repository.ts`):
  a transaction that writes the consumer's cursors, answers them joined to every stream row, expired
  or not, and runs in the replay's own turn. Carrying the address there would make the links depend
  on the replay, so it was not done. It is a read of at most one row per API process and writes
  nothing. While it fails the links stay as they are, new handshakes are refused, and the first
  failure and the recovery are logged, once each.
  `GET /api/admin/operations/realtime` shows the links and the refused connections under
  `replicaLinks`.
- **Handshake, protocol version 2, which step 1 of the one sequence raised to 3
  and step 4 to 4 ([D1268](../../docs/decisions/alm/d962-onwards.md#d1268), D1272, D1426).** The
  end whose stream id sorts first dials. Its hello names both ends and the protocol version. The
  accepting end answers a known peer with a nonce. The dialing end sends its certificate and a
  signature, by the certificate's key, over the protocol version, both stream ids and the nonce.
  The accepting end checks them, asks its verifier, then answers with its own hello; the dialing
  end asks its verifier and the link is up. The whole exchange shares one bound, the heartbeat
  timeout. A frame out of turn, a frame over 1 KiB and a frame that is not of the protocol end the
  connection; a second challenge on one connection is out of turn, so the dialing end signs one
  proof per connection. An unknown frame kind is a frame that is not of the protocol, so a step that
  adds a kind raises the protocol version, and two processes of different versions do not link. A
  hello that claims a stream id the accepting end was not told about is refused without a challenge
  and without a database read.
- **What each end knows of the other.** Both ends require a certificate of the link authority. The
  dialing end has TLS check that the accepting end's certificate names the host it dialed.
  `Bun.serve` does not show a client's certificate to its handlers (observed on Bun 1.4.5), so the
  accepting end learns the dialing end's certificate from the signed hello. On both ends the
  verifier reads the peer's lease row at that moment: no valid lease is refused, and so is a
  certificate that does not name the host of the row's address.
- **Checked at start.** A process proves its identity to itself once, with the check a peer makes,
  and does not start otherwise: the key is the certificate's and can sign, the certificate is of a
  configured authority, within its dates, and fits one frame, names the host of the process's own
  advertised address, and may be used on both ends of a TLS connection. The message names which.
  The name check is one function for the start, the dialing end's TLS and the verifier: DNS names
  compare without regard to letter case, IPv6 addresses by value, and neither a wildcard name nor
  the common name counts. A certificate whose key usage excludes signatures cannot listen on Bun at
  all. What only another host can show is not checked: that the address reaches the listener, that
  the others trust the same authority, that the clocks agree.
- **A listener that dies later goes unnoticed.** After the start the code never looks at it again
  (`listen` answers only a `stop`): the process stays up and keeps its lease, and its peers list the
  link as down once it is lost. No such death was seen and no check was built.
- **Limits of that identity (D1268).**
  - The proof is not bound to the TLS session, because the native WebSocket exports no keying
    material on either end. What remains, as the review worded it: whoever holds the certificate
    and key of the host a dialer's lease row names can relay that dialer's proof to the real
    accepting end inside the 1 s bound, and such a holder can already claim any stream id of that
    host.
  - Processes on one host share a certificate (D1264), so one can claim the stream id of another
    on the same host, and by opening connections for a link that is up it can take that link down
    and up again and again: the review counted 217 state changes in 10 s.
  - Host certificates must be `CA:FALSE`. A certificate that a host's certificate issued is
    refused, also when that certificate says `CA:TRUE` (a test shows it); the host holding it is
    admitted like any other.
  - The code compares the certificate's dates with the process's clock, inclusive at both ends,
    because Bun's `X509Certificate` compares none.
  - What must fit one 1,024-byte frame is the certificate in DER, as base64: at most 738 bytes of
    DER. Measured with one IP address as the name: EC P-256 422 bytes and EC P-384 453; RSA 2,048
    bits signed by an EC authority 626 (the review: 619), which fits; signed by an RSA authority
    819 (the review: 809), and RSA 3,072 bits 755, which do not.
  - Key types, by test: EC P-256, EC P-384 and RSA 2,048 bits are taken. An Ed25519 key cannot sign
    the proof, and a process with one does not start.
  - The dialing end cannot bound a frame before delivery: Bun's client `WebSocket` has no option
    for it. A 64 MiB frame from the accepting end was delivered whole, with resident memory from 23
    MB to 156 to 159 MB (5 runs); the link ends the connection at that first frame.
- **Renewing the authority.** The authority file may hold several certificates, and a certificate
  of any of them is taken. One rollout gives every host the old and the new authority; a host that
  trusts the new one alone refuses every host of the old (tests show both, in both orders).
- **A stopped process stays a peer until its lease expires.** A process that is killed leaves its
  lease row valid for up to the lease's 120 s. The others see its link down at once, keep dialing
  it with the backoff (at most 2 s between tries) and list it as down until the row expires. A
  process that restarts has a new stream id and is linked as a new peer. When it registers with the
  same address, the old row is no peer any more: of the rows with one address, only the newest is.
- **A second connection for a link that is up replaces it.** The dialing end opens a new
  connection when it lost the old one, and the accepting end may not have noticed. The link is
  reported down as superseded and up again.
- **Refusals** are counted by cause where the service sees them. A refused proof is also counted
  by what was wrong with it (`proofRefusals`: no certificate, wrong authority, not yet valid,
  expired, bad signature) and logged once on the accepting end, so the operator of a host with an
  expired certificate reads why on its peers. A connection TLS refuses never reaches the service.

Measured with two real processes on loopback, before the handshake was reworked and before TLS,
while other work held the machine at a load of 6 to 8:

| Event                                    | This end dials (ms)       | This end accepts (ms)     | n per end |
| ---------------------------------------- | ------------------------- | ------------------------- | --------- |
| Peer killed, until the link is down      | 0.13 to 6.25, median 0.26 | 0.15 to 4.43, median 1.92 | 20        |
| Peer frozen, until the link is down      | 772 to 983, median 820    | 799 to 998, median 899    | 10        |
| Peer thawed, until the link is up        | 1.3 to 5.3, median 1.9    | 53 to 98, median 84       | 10        |
| Peer listens again, until the link is up | 42 to 86, median 63       | 1.2 to 3.2, median 1.8    | 20        |

The heartbeat's round trip was 0.04 to 1.6 ms (n = 20). The process test keeps the bounds over
mutual TLS: a killed peer is reported as closed by the peer within 50 ms, a frozen one at the
heartbeat timeout.

Three managed API processes on PostgreSQL with links configured, one machine, 2026-12-24
(`npm run test:api-v1:black-box:postgres:replica-link`), read through the admin realtime read every
25 ms. Twelve runs in a row on the tree that has no read on an unknown stream id, at a load average
of 1.5 to 12.7:

| Event                                                             | Measured                       | n   | Bound in the test |
| ----------------------------------------------------------------- | ------------------------------ | --- | ----------------- |
| Newest process registered, until every process lists two links up | 210 to 1,767 ms, median 793 ms | 144 | 2,000 ms          |
| One process killed, until the two others list its link down       | 2 to 8 ms                      | 12  | 2,000 ms          |
| One process killed, until it leaves the two others' lists         | 119.1 to 120.1 s               | 12  | 130 s             |

- The n of the first row is, per run, the first start, ten restarts of one process in order, and
  one start after a kill. The longest of each run: 1,353, 1,417, 1,327, 965, 1,155, 1,362, 1,767,
  1,168, 1,443, 1,423, 1,234 and 1,466 ms. All twelve runs passed; the smallest margin to the
  bound was 233 ms.
- These twelve runs were made before the redial cap below. The longest wait between two dials was
  then 1,600 ms within the bound, and a link could come up about 2,600 ms after the registration.
- **The 2,000 ms bound is held by construction since the cap.** While a link has never been up, the
  wait between its dials grows to 500 ms at most, of which half to all is taken; a link that was up
  keeps the backoff to 2 s. A process that starts dials at once the peers that sort after it, and
  each refuses it until it has read the new row. The peer has read it after at most two reads and
  the 1,000 ms between them. The next dial follows within 500 ms, and its handshake holds one read
  per end. That is 1,500 ms, four database answers and the handshake itself (a few ms): 1,520 ms
  with answers of 5 ms, 1,700 ms with 50 ms, and under 2,000 ms while an answer takes less than
  about 120 ms. A process that must be dialed is dialed at the others' next read, which is sooner.
  The bound does not hold while a process's peer read fails or its event loop stands still.
- Simulated by the review, 6,000 starts each, for answers of 5 and 50 ms: at worst 2,555 and 2,790
  ms without the cap, 1,505 and 1,665 ms with it. A second model, written apart from it, gave 2,556
  and 2,709 ms, 1,466 and 1,626 ms, and no start over 2,000 ms with the cap (51 and 77 of 6,000
  without).
- Measured again with the cap, twelve runs in a row at a load average of 1.9 to 5.8: 58 to 1,373 ms,
  median 657 ms (n = 144). The longest of each run: 1,044, 1,232, 1,085, 1,268, 1,208, 1,173, 1,373,
  1,117, 1,154, 1,133, 1,258 and 977 ms. All passed; the smallest margin to the bound was 627 ms. A
  killed process was listed down after 2 to 15 ms and gone after 118.9 to 120.1 s (n = 12). The only
  refusals were of a stream id the refusing process had not read yet.
- Its cost: a row whose process died before this one was ever linked to it is dialed about 318 times
  in its 120 s, against 84 (the second model: 322). A refused connect costs under 1 ms.
- Who chose it: the orchestrating session, on the maintainer's standing instruction ("choose
  recommended option for me if it is based on evidence and clearly the correct way"). The maintainer
  can overrule it. The other options were a peer read every 500 ms, for twice the reads, and a longer
  bound. The bound in the test was not changed.
- Until it was deleted in review, an accepting end that refused an unknown stream id read the peers
  at once, which let any holder of a certificate cause database reads. With it the same proof
  measured 124 to 980 ms (n = 24 in two runs).
- A process that must be dialed is found at the others' next read, up to 1 s later.
- The killed process stays listed, down, for the rest of its lease: 120 s by default, nothing
  shortens it here.
- The session-ownership short set passes 9 of 9 with the links configured, as every managed process on
  PostgreSQL pub/sub has them.

False "down" reports, counted as D1263 asks, locally, at an earlier commit and over links in the
clear (before mutual TLS and the signed hello): two healthy processes per timeout, their link
idle but for its pings, 10 minutes per cell, the three timeouts side by side. The hogs are busy
loops at the same priority as the link processes, on 4 cores; other work loaded the machine as well
(load average 4.6 to 9.1).

| CPU hogs | 500 ms | 1,000 ms | 2,000 ms | Longest event-loop delay in a link process | Longest heartbeat round trip |
| -------- | ------ | -------- | -------- | ------------------------------------------ | ---------------------------- |
| 0        | 0      | 0        | 0        | 32 ms                                      | 11 ms                        |
| 4        | 0      | 0        | 0        | 32 ms                                      | 20 ms                        |
| 8        | 0      | 0        | 0        | 36 ms                                      | 28 ms                        |

The table counts heartbeat timeouts: 0 in every cell (18 link ends, 10 minutes each). The result
file (`false-down/results.jsonl` of the run) also shows one "down" with the reason `closed-by-peer`
on 7 of the 18 ends. Those are the ends of the cells: both processes of a pair exit after their 10
minutes, and the one that exits second sees the other close first. The cell with 0 hogs was not
quiet: it began at a load average of 4.62 from other work. The link processes do nothing else, so
this bounds the scheduler's part and not an API process's own long turns; those and a real network
are not measured.

Measured again over a simulated network, with mutual TLS and the signed hello: the link code of
`989c1a3cf` between two network namespaces of one machine, with a relay that delays, drops or cuts
whole IP packets. False "down" reports of six idle links per timeout for 8 minutes, 0.8 link-hours
per cell:

| Round trip  | Loss each way | 500 ms         | 1,000 ms  | 2,000 ms  |
| ----------- | ------------- | -------------- | --------- | --------- |
| 2 ms        | 0 / 0.1 / 1 % | 0 / 0 / 0      | 0 / 0 / 0 | 0 / 0 / 0 |
| 40 ms ± 8   | 0 / 0.1 / 1 % | 0 / 1 / 7      | 0 / 0 / 0 | 0 / 0 / 0 |
| 160 ms ± 32 | 0 / 0.1 / 1 % | never connects | 0 / 0 / 4 | 0 / 0 / 0 |

- With 1,000 ms, a path that vanished for up to 400 ms never took a link down (n = 20 per length);
  500 ms did in 2 of 20, 700 ms in 18 of 20, 800 ms in all.
- A path cut without a close was seen after 0.96 s in the median, 0.997 s at most (40 ms round trip,
  0.1 % loss, n = 20 per end).
- **A link needs a round trip clearly under 200 ms.** `dial` gives the connect, the peer's hello and
  the verifier's answer one bound, `heartbeatTimeoutMs` (`endLateHandshake`), and together they take
  about five round trips. First "up" after 223 to 292 ms at 40 ms and 845 to 943 ms at 160 ms (n = 12
  each); at 200, 240 and 300 ms 0 of 6 links came up, each ended as `handshake-timeout`. With a bound
  of 2,000 ms the same links came up after 1,014 to 1,533 ms. Servers within one region or within
  Europe are not affected; servers on several continents would be, and then the handshake needs a
  bound of its own.
- Not covered: how a real network drops out, an API process under its own load, and real messages.

### Traffic: one sequence for slices 2 and 3

The maintainer, 2026-12-24: "The point of the live lightweight plan is to not go through an inbox".
The reads per signal measured above come from the queue engine's passes, which a signal starts by
entering the volatile inbox. So no traffic step puts a live message on a link from the worker. The
orchestrating session chose this order on the maintainer's standing instruction
([D1269](../../docs/decisions/alm/d962-onwards.md#d1269)); the maintainer can overrule it. D1257
("Build slice 3 first") stays true for the link. "Each build in its own folder" above merges before
step 1, because step 1 raises the link protocol.

| # | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                         | From                                                      | Deleted                                                                                                       | Done when                                                                                                                                                                                                                                                                        |
| - | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 | Every RTC signal (offer, answer, ICE candidate; D1270) is sent straight from its arrival on the sending process: to the socket when the recipient is here, else over every link (D1258) with a bounded send that never waits and drops and counts (D1259). Before that it waits for one thing only, the read of its room (D1256, D1279). The receiving process writes it straight to the socket. No `commitWork`, no engine wake. | slice 2 step 1, for all three signals; slice 3 steps 4, 5 | for every signal: the stored admission, the work row, and the awaited publication in the relay with its cases | A local run of three processes carries real signals from ingress over the link and is compared with today's figures above: statements per signal (zero database operations on the path but the room read, D1279), latency, order. A frozen peer never holds more than the bound. |
| 2 | Browser sender: every RTC signal (offer, answer, ICE candidate) goes straight to the socket. Built (D1427)                                                                                                                                                                                                                                                                                                                        | slice 2 step 2                                            | as slice 2 says                                                                                               | as slice 2 says                                                                                                                                                                                                                                                                  |
| 3 | Recipient browser: an immediate frame is handed to its callback in the socket's turn. Built for RTC signals (D1424)                                                                                                                                                                                                                                                                                                               | slice 2 step 3                                            | as slice 2 says                                                                                               | as slice 2 says                                                                                                                                                                                                                                                                  |
| 4 | The application event on an immediate topic (D1251), sent as fast (D1425, D1426). A stored message keeps its notice between API processes ([D1428](../../docs/decisions/alm/d1428.md#d1428)). Built                                                                                                                                                                                                                               | slice 2 step 4                                            | nothing                                                                                                       | A message sent as fast causes no `pg_notify`, no stored row and no receiver read. A stored message keeps its one notice.                                                                                                                                                         |
| 5 | The lease fence and D1254 on the link's receive side; failed links in the cluster proofs. For RTC signals step 1 did this: the receiving process asks its session route and its lease, the RTC signal proof has a frozen, a killed and a stopped process, and the ownership scenarios send RTC signals. For fast messages step 5 did ("Step 5, as it is built"). Built                                                            | slice 3 step 7                                            | nothing                                                                                                       | The session-ownership scenarios pass with traffic on the links.                                                                                                                                                                                                                  |
| 6 | The composed proof and the measurement. Built, and compared with 30 agents ("Step 6, as it is built"); the comparison with 75 is owed                                                                                                                                                                                                                                                                                             | slice 2 step 5                                            | as slice 2 says                                                                                               | Slice 2's "Done when".                                                                                                                                                                                                                                                           |
| 7 | Cutover: defaults, documents, and what is no longer reachable. The clean-up and the measurement are made ("Step 7, as it is built"); the plan stays until what it still holds has a place                                                                                                                                                                                                                                         | slice 3 step 8                                            | as the cutover rule says                                                                                      | The objectives are met on the agreed measurement.                                                                                                                                                                                                                                |

- **To settle in step 1: a message in the first moments of a link breaks it.** The accepting end is
  up when it sends its hello (`acceptSocket` in
  `packages/shared-server/rallar-system/replica-link/replica-link.ts`), while the dialing end still
  asks its verifier. Until that answer the dialing end takes a ping or a pong, and ends the link as
  `protocol-error` on any other frame (`readFrame`). Today only pings are sent then. A message the
  accepting end sent in that window would take the link down, so step 1 must close the window: for
  example, the accepting end carries traffic only once it has heard from the dialing end, or the
  dialing end keeps such frames until its verifier answers. Reproduced on 2026-12-24 on the in-memory
  link network of the tests, with a verifier that answers after 200 ms and one message each 50 ms: in
  1 s the link ended four times as `protocol-error`, 0 of 20 messages arrived, and at the end it was
  down. With the first of the two remedies, and a ping the dialing end sends as soon as it is up, the
  same run kept one link: 4 messages were dropped and counted before the first ping, 16 arrived.
  Step 1 closes the window that way ([D1272](../../docs/decisions/alm/d1272.md#d1272)).
- Step 1's measurement replaces two of the old table's criteria, which stay its targets: at 200/s
  under 4 CPU hogs, A→B p99 within twice A→A (measured before: 1,076 ms against 72 ms), and none
  out of order in the 1,000 burst (486 before).
- Step 1 takes all three signals, not candidates only as first planned, ruled by the maintainer on
  2026-12-25: "All three at once (Recommended)", with #1382 merged first
  ([D1270](../../docs/decisions/alm/d1270.md#d1270)). It is built ("Step 1, as it is built").
- The questions slice 2 lists under "To be decided before code" stand, each before the step it
  names. Those of step 1 are closed.

#### Evidence for step 1, 2026-12-24

A throwaway prototype, not in this repository's history: after every gate and authority check of
today's ingress, a signal goes to the session route view and then to the socket, or over every link,
and never into the inbound runtime. Three API processes on one machine with 4 cores, PostgreSQL 16,
mutual TLS links on loopback, sender on A. Latency is from the sender's socket write to the
recipient's frame. Two runs of each path, so each cell holds two figures.

| Load on the machine | Path | Rate    | n per run | p50 today (ms) | p50 direct (ms) | p99 today (ms) | p99 direct (ms) |
| ------------------- | ---- | ------- | --------- | -------------- | --------------- | -------------- | --------------- |
| quiet               | A→B  | 1/s     | 60        | 8.71, 8.20     | 2.51, 2.70      | 22.2, 18.1     | 5.20, 20.2      |
| quiet               | A→A  | 1/s     | 60        | 5.52, 5.26     | 1.83, 1.73      | 7.86, 13.8     | 10.7, 7.48      |
| quiet               | A→B  | 5/s     | 150       | 6.38, 6.27     | 2.04, 2.30      | 15.4, 15.6     | 6.65, 6.69      |
| quiet               | A→A  | 5/s     | 150       | 4.69, 4.16     | 1.46, 1.52      | 11.9, 7.42     | 3.83, 3.14      |
| quiet               | A→B  | 20/s    | 400       | 6.03, 5.23     | 1.71, 2.02      | 17.4, 11.0     | 3.74, 9.72      |
| quiet               | A→A  | 20/s    | 400       | 3.73, 3.65     | 1.24, 1.19      | 8.68, 8.48     | 4.36, 3.43      |
| quiet               | A→B  | 200/s   | 2,000     | 4.12, 12.6     | 1.01, 1.07      | 18.6, 211      | 3.74, 6.18      |
| quiet               | A→A  | 200/s   | 2,000     | 2.80, 3.95     | 0.76, 0.76      | 17.8, 78.8     | 3.05, 1.59      |
| 4 CPU hogs          | A→B  | 200/s   | 2,000     | 750, 178       | 1.29, 1.34      | 7,737, 3,271   | 10.9, 10.5      |
| 4 CPU hogs          | A→A  | 200/s   | 2,000     | 6.40, 13.3     | 0.69, 0.72      | 129, 104       | 9.13, 9.71      |
| quiet, burst        | A→B  | 2,000/s | 1,000     | 1,852, 1,592   | 3.10, 1.21      | 3,002, 2,604   | 15.3, 17.4      |
| quiet, burst        | A→A  | 2,000/s | 1,000     | 559, 829       | 1.10, 0.69      | 1,352, 1,661   | 16.4, 10.6      |

- Every signal arrived once on both paths. Out of order, counted as arriving after a later signal of
  the same pair: today 939 and 944 of 1,000 in the burst across processes, 1,382 and 1,045 of 2,000
  under the hogs, 0 and 67 of 2,000 at 200/s; on one process none. Direct: none in any run.
- Statements per signal above the idle rate, all three processes together, one run of each path with
  the statement log on:

  | Path        | 1/s   | 5/s   | 20/s  | 200/s |
  | ----------- | ----- | ----- | ----- | ----- |
  | today, A→B  | 21.0  | 13.9  | 9.40  | 3.13  |
  | today, A→A  | 15.6  | 7.13  | 4.32  | 1.22  |
  | direct, A→B | -0.23 | +1.58 | +0.51 | +0.01 |
  | direct, A→A | -0.88 | -0.93 | +0.54 | -0.13 |

  Today's are on the sending process. The direct path's are the difference of two idle samples: they
  fall on all three processes alike, are AppInbox and lane polls, and go to 0.01 at 200/s, where one
  statement per signal would have shown 2,000. The direct path has no statement in its code.
- Large signals (an offer padded by 8,000 bytes; 5/s, n = 100, one run of each path). Today each
  costs 47 statements across processes and 40 on one, and four rows inserted: today a signal over
  6,976 bytes goes through the shared inbound store, also when its recipient is here. **This writes
  outside AppInbox** today, through the transport store the register holds as approved; step 1 would
  remove those writes and add none. Latency p50 27.9 ms today and 2.86 ms direct across processes,
  20.3 and 2.15 ms on one.
- **A bound.** The kernel hides a frozen peer (above), so the prototype bounds the bytes sent since
  the last ping the peer answered: an answered ping proves the peer read all before it. A peer stopped
  for 5 s at 200/s: with a bound of 1 MiB no more than 251,400 bytes were unanswered when the link
  went down at the heartbeat's 1 s; 1,018 of 2,000 signals, all sent while it was stopped or in the
  about 50 ms after, were lost and none came late. With a bound of 64 KiB 65,416 bytes were, 195
  signals were refused as over the bound, and one signal was refused after the peer had recovered:
  64 KiB is about 50 signals, 250 ms at 200/s, which is one ping interval, so it is too small.
  Signals from A to C while B was stopped: 2,000 of 2,000 arrived, p99 4.05 ms. The burst had up to
  643,584 bytes unanswered on a healthy link.

What a browser does when a signal is lost, from the product's `WebRtcConnectionService` on both sides
of one page in headless Chromium, with an in-memory signaling transport on loopback:

| Lost or late                                                           | n  | Result                                                                                                                                            |
| ---------------------------------------------------------------------- | -- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| nothing                                                                | 10 | Open after 23 ms (one 188 ms)                                                                                                                     |
| the first offer                                                        | 5  | Open after 30.06 to 30.07 s, by the establishment timeout                                                                                         |
| the first answer                                                       | 5  | Open after 30.05 to 30.08 s, the same way                                                                                                         |
| the offerer's first candidate, or all of one side's                    | 30 | Open after 22 to 52 ms                                                                                                                            |
| every candidate of both sides for 5 s                                  | 1  | Open after 30.03 s                                                                                                                                |
| nothing, but the offer 300 ms or 2 s after its candidates              | 20 | Open 20 to 38 ms after the offer: the candidates are held                                                                                         |
| nothing, but the answer 300 ms after its candidates                    | 10 | Open 24 to 31 ms after the answer                                                                                                                 |
| nothing, every signal three times                                      | 10 | Open after 23 to 30 ms                                                                                                                            |
| the offer that adds a track to an open connection                      | 5  | **Not recovered in 60 s.** The track never arrives, and a second change on either side does not repair it                                         |
| the answer to that offer                                               | 5  | **Not recovered in 60 s.** That track arrives, the offerer stays in `have-local-offer`, and no later change is negotiated                         |
| an offer or answer, with the unanswered offer sent again at 1 s or 2 s | 40 | Repaired 1.05 to 1.09 s after it, at setup and for a track; at 2 s 2.04 to 2.08 s. Sent again while a slow answer was under way (n = 10): no harm |

On loopback one side's candidates are enough, because the other end learns the address from the check
itself; behind a NAT that may not hold, and it was not measured. The wire sizes: candidates 1,252 to
1,268 bytes; offers and answers 1.7 KB with a data channel only, 6.9 to 7.4 KB with audio and video,
and up to 8.6 KB when a track is added.

**Offers and answers: recommended here; ruled on 2026-12-25 (D1270).** All three signals over the links on one path.

| Option                                                   | Order                                   | A link is down                                                                                   | Statements, rows                                        | Deletes                                                                                                        |
| -------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| All signals over the links (recommended)                 | One order per link; none broken in runs | Dropped and counted (D1259). At setup 30 s; for a track never, unless the offer is sent again    | None                                                    | The relay's inbox topic, its notice, the memory lane for signals, the 6,976 byte rule, the large signals' rows |
| Candidates over the links, offers and answers as today   | None between the two paths; harmless    | Offers and answers still arrive, candidates do not: no connection until the timeout              | Today's for every offer and answer; rows for large ones | The candidate's branch only                                                                                    |
| Links, and today's notice for an offer or answer if down | Two orders, one per state               | Offers and answers arrive by the notice; without candidates the connection waits for the timeout | Today's while a link is down                            | Nothing: both paths stay, against the cutover rule and D1259                                                   |

Order does not decide it: a candidate that overtakes its offer or answer is held (64 for each peer).
The loss of an offer does: it costs 30 s at setup and is never repaired later. That fault exists
today, since a notice is not repeated to a process that missed it. The repair belongs to the browser:
the offerer sends an offer again when no answer came. It has to be a new message with the same offer
id, because the browser drops a message id it has already handed on. It is a step of its own and needs no link.

**The cut of step 1, recommended.** The table's row 1 changes in one point, all signals instead of
candidates.

- It carries: every `rtc-signaling` message from ingress to the route view (D1254), then the socket or
  every link. One frame kind on the link with the deadline, scope, recipient and message; protocol
  version 3, which D1265's rollout covers. The bound above, 1 MiB for each link. The window closed as
  above. Counters in the admin realtime read, which changes that public read: sent here, sent to
  links, link down, over the bound, written from a link, not here, expired.
- The frame bound splits in two. `REPLICA_LINK_MAX_FRAME_BYTES` (1,024) bounds the handshake and the
  certificate (738 bytes); a signal may be as large as the ingress takes, 128 KiB. Bun's listener has
  one bound for both, and it bounds how many connections may wait for their proof.
- It deletes: the relay's inbox topic, its notice, its written-socket memory and their tests;
  `isInstanceLocalRtcSignal` and `keepsVolatileMessageInMemory`. The sender gate's exemption, which
  reads the first of the two, then covers signals of every size; today a signal over 6,976 bytes
  spends the sender's 20 messages a second. It keeps the inbound-key notice and
  the stored copy, which stored application messages use and keep (D1428).
- It does not touch: application messages, AppInbox, the browser, the ingress gates and authority,
  the lease, the registration.
- What the lane gave a signal and is given up: the retry of a failed publication (up to 20 attempts
  inside 30 s), a stored large signal surviving its process, and the removal of a repeated message id
  on the server. The browser removes a repeated id itself, and a signal received three times changed
  nothing.
- Done when three processes carry real offers, answers and candidates over the links and: the
  statement log shows none per signal at 200/s; under 4 hogs at 200/s A→B p99 is within twice A→A
  (prototype 1.2 and 1.1 times); none out of order in the burst; a stopped peer never holds more
  than the bound and does not delay the third process; the window's test is red without its remedy;
  a signal over 8,000 bytes crosses processes with no row written.

#### Step 1, as it is built

All three signals take the path of the recommendation above, over the links only. Both are the
maintainer's rulings of 2026-12-25 (D1270, D1271). Since 2026-12-26 a signal also passes the room check of `main`
(D1256, D1278) in the way D1279 states.

| Task                                                                                                                                                                                                                                       | Proved by                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The link carries a signal: a frame kind, protocol version 3, a bound of its own for that frame, no frame before the dialing end is up, and a bound on the bytes a peer has not answered.                                                   | The in-memory link network: order, the first moments of a link with a slow verifier, a frozen peer, a killed peer, a frame over the bound, a peer of version 2.                                                                                                                           |
| Delivery: the ingress hands an authorized signal to its topic's direct handler and to no inbox. The handler asks the route view (D1254), then writes the socket or sends over every link. One chain for each sender and recipient, capped. | Unit tests with three processes on the in-memory network: once and in order, reconnect elsewhere, no lease, a socket that refuses, an injected delay ahead of delivery, the ingress limits.                                                                                               |
| The room check: a signal goes only between two current members of the room it names. The signals of a room share one read, and wait for it 30 s at most (D1279).                                                                           | Unit tests of the shared read, the member who just joined, late and failed reads, the number of rooms read at once and the bound on waiting signals; reads beside a writer, and with all connections but one busy, on PostgreSQL; the composition test; the cluster proof in a real room. |
| API v1: the handler is installed on the links; the six link settings are required with PostgreSQL pub/sub; the counts are in the admin realtime read.                                                                                      | Configuration tests, the composition test, the admin read's tests, and a cluster proof of three API processes on PostgreSQL with faults, which reads the statements from the database's own statistics.                                                                                   |
| Delete what it replaces.                                                                                                                                                                                                                   | Type checks, and the tests that stay.                                                                                                                                                                                                                                                     |
| Compare `main` with this branch, alternating.                                                                                                                                                                                              | p50, p95, p99, lost and reordered at 20 and 200 signals a second, idle and beside 4 CPU hogs.                                                                                                                                                                                             |

Deleted: the relay's inbox topic for signals, its database notice and the notice's signal branch, its
memory of written sockets, `isInstanceLocalRtcSignal`, `keepsVolatileMessageInMemory`, the queue timing
of signals, and the tests of these. On PostgreSQL the memory lane held signals only, so the API has none
there any more; every other message keeps the store it had.

No database write is added on any path. A signal over 6,976 bytes no longer writes the shared inbound
store.

**Results before the room check, 2026-12-25.** One 4-core container, PostgreSQL 16, managed API processes, one sender and one
recipient session, signals of about 400 bytes; `main` at `54dd1416f` and the branch in turn, two runs of
each, 2,000 signals a cell (1,000 in the burst). Another task's browser tests ran on the machine
throughout, so the figures compare the two sides and are no absolute latencies. Nothing was lost and
nothing arrived twice on either side.

| Load       | Path   | Signals a second | `main`: p50 / p95 / p99 ms                                  | out of order    | branch: p50 / p95 / p99 ms              | out of order |
| ---------- | ------ | ---------------- | ----------------------------------------------------------- | --------------- | --------------------------------------- | ------------ |
| idle       | A to A | 20               | 2.3 / 4.0 / 6.4 and 2.4 / 4.4 / 6.9                         | 0 and 0         | 0.8 / 1.7 / 3.9 and 0.8 / 1.4 / 2.7     | 0 and 0      |
| idle       | A to B | 20               | 3.8 / 7.7 / 11.8 and 3.7 / 7.3 / 10.3                       | 0 and 0         | 1.1 / 2.0 / 3.3 and 1.2 / 4.2 / 6.5     | 0 and 0      |
| idle       | A to A | 200              | 2.2 / 5.4 / 9.0 and 1.8 / 3.8 / 7.5                         | 0 and 0         | 0.5 / 0.8 / 2.5 and 0.5 / 2.1 / 3.8     | 0 and 0      |
| idle       | A to B | 200              | 2.6 / 8.0 / 14.3 and 2.6 / 8.3 / 15.8                       | 0 and 0         | 0.8 / 1.7 / 4.0 and 0.9 / 3.1 / 6.3     | 0 and 0      |
| idle       | A to B | 2000             | 1,216.8 / 1,922.2 / 2,066.2 and 1,213.7 / 1,939.0 / 2,075.7 | 937 and 937     | 3.9 / 20.7 / 35.3 and 1.6 / 7.0 / 15.6  | 0 and 0      |
| 4 CPU hogs | A to A | 20               | 4.6 / 14.6 / 27.1 and 5.1 / 19.1 / 36.8                     | 0 and 0         | 1.5 / 9.4 / 15.8 and 0.9 / 5.5 / 8.5    | 0 and 0      |
| 4 CPU hogs | A to B | 20               | 7.5 / 21.8 / 35.3 and 6.1 / 15.7 / 24.5                     | 2 and 3         | 2.7 / 11.0 / 17.7 and 1.7 / 7.4 / 12.5  | 0 and 0      |
| 4 CPU hogs | A to A | 200              | 673.3 / 1,886.4 / 2,246.5 and 60.1 / 914.3 / 1,171.2        | 0 and 0         | 1.0 / 7.6 / 12.7 and 0.7 / 6.7 / 12.3   | 0 and 0      |
| 4 CPU hogs | A to B | 200              | 1,353.2 / 6,723.2 / 7,712.0 and 330.2 / 3,064.2 / 4,187.0   | 1,540 and 1,298 | 2.5 / 13.3 / 21.6 and 2.8 / 14.1 / 21.2 | 0 and 0      |

- The "Done when" of step 1 holds: beside the hogs at 200 a second, A to B's p99 is 1.7 times A to A's in
  both runs (the bound is 2), and nothing of the burst of 1,000 arrives out of order.
- **Statements**, from `pg_stat_statements` on a cluster of its own, in windows of 11 s with two API
  processes. Idle: 659 statements. With 2,000 signals from A to A: 616, and from A to B: 646; with 100
  signals of 20,000 characters: 637. No `pg_notify` in any. `main`, the same way: 631 idle, 4,140,
  7,572 (2,000 of them `pg_notify`), and 4,383 with 2,420 writes. So a signal cost no statement. These
  figures are from before the room check, which adds one statement a second for a room in which signals are sent, two when
  the room changed. The cluster proof on the code with the check, three runs, made 454 to 467 transactions in the window
  of 2,000 signals and 546 to 591 in the same time without them.
- **Faults**, from the RTC signal cluster proof with three processes: a recipient that moves from B to C
  under 200 signals got 107 on B and 93 on C, each once and in order. With B frozen, 643 signals to it were
  dropped and counted while C got 800 of 800, the slowest in 27 ms, and none of B's arrived late. A
  recipient that stops reading is closed after its socket refused 5 signals; its neighbour's stay within
  16 ms. A connection's own ingress limit refuses the signals above it, and the connection stays open. B
  killed, and C stopped with signals under way, disturb no one else.
- **Upgrade skew**: two processes of the branch and one of `main` on one database. The link is refused
  (`refused-by-peer`). 50 of 50 signals arrived between the new processes, 0 of 50 from new to old, each
  counted as `link-down`, and 50 of 50 from old to new, over the old build's database notice.
- **Found on the way**: the bound of 1 MiB dropped signals of healthy links, and on a link with a longer
  round trip a burst could crowd out other signals. A ping after each 64 KiB sent and a share
  of three quarters for each sender are the answer. D1272 has the figures for each round trip
  and for the ping rules that were tried. Since D1279 the bound is 8 MiB: with 150 members that dial at once, 1 MiB still
  dropped 20 to 39 % of the signals of healthy links.
- **Found in review**: a process that had just started said it was ready about 0.5 s before it had its
  links, and dropped signals meanwhile. It now waits for them, at most 2,000 ms (D1270). That wait first
  took the full 2,000 ms after every normal restart, as the lease of the process just stopped was still
  valid; a process now reads the newest row of each address only. Processes that start together still wait
  about 1 s, and one whose dialing peer is gone the whole 2,000 ms (D1270).
- **Browsers**: the three-browser matrix with each Chromium on an API process of its own passed once
  (`RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER=1`): every peer became ready and the direct sends arrived. Its two
  opt-in scenarios were not run.
- **Existing proofs**, each run again with the room check: replica link, logout, group delta and view push pass, and 11 of
  the 12 scenarios of session ownership. `partition` failed, in 3 of 3 runs: a process cut off from its database still got
  signals over its links and had not heard that the session had moved, so the old socket and the new one both took all 5.
  Since the notice of the move goes over the links too (D1420) all 12 pass, `partition` unchanged and in 4 of 4 runs, and so do
  three new ones. In `lost-notify` and `silent-database` none of about 100 signals was on both sockets, none lost, and the old socket
  closed 2 to 3 ms after the new one was open. (D1420's trial counts from the start of the new connect: 0.07 to 0.16 s.) Without the link copy every one of those signals was on both. In
  `refused-notify` a claim that nobody answers and a database that refuses every NOTIFY do not hold up the claim for
  another session.

**The room check's cost in latency, 2026-12-27.** The table above is from before the check. This one compares the code with
the check and the same code with it switched off: three API processes, 200 signals a second, 2,000 signals a cell, three
runs of each in turn. Nothing was lost and nothing arrived out of order. The runs differ among themselves by as much as
the two sides do, so no cost of the check shows. "Busy" is beside 4 CPU hogs of a lower priority than the servers, a
milder load than in the table above, so do not compare the two.

| Load | Path   | p99 with the check, ms | p99 without it, ms |
| ---- | ------ | ---------------------- | ------------------ |
| idle | A to A | 6.2, 8.2 and 8.5       | 6.2, 7.3 and 9.6   |
| idle | A to B | 3.7, 4.0 and 3.6       | 3.9, 3.4 and 4.2   |
| busy | A to A | 3.7, 3.6 and 3.7       | 5.0, 4.5 and 4.1   |
| busy | A to B | 5.2, 5.9 and 6.2       | 6.7, 8.0 and 6.6   |

**Results with the room check, 2026-12-27.** 750 pairs of 150 members dial at once, "before" is the relay with the room's
one-second memory (D1278). Three alternating runs for each cell; the time is that of the last pair. Where no loss is named,
all 750 pairs came up and no signal was lost. [D1279](../../docs/decisions/alm/d1279.md#d1279) has the conditions and
the figures behind each bound.

| The database                                                                                   | 3 processes, before                 | 3 processes, direct path | 1 process, before              | 1 process, direct path |
| ---------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------ | ------------------------------ | ---------------------- |
| fast                                                                                           | 9.6 to 11.6 s                       | 1.4 to 1.7 s             | 17.8 to 18.3 s                 | 1.7 to 2.0 s           |
| each statement of a read 280 ms longer                                                         | 13.0 to 14.0 s                      | 1.4 to 1.5 s             | 17.9 to 20.6 s                 | 1.5 to 1.8 s           |
| each statement of a read 600 ms longer                                                         | not run                             | 2.0 to 2.8 s             | not run                        | 2.0 to 2.1 s           |
| connections busy, a statement waits about 0.35 s                                               | **64 to 70 pairs, 91 to 92 % lost** | **1.3 to 1.7 s**         | 33.9 to 38.6 s, up to 4 % lost | 1.5 to 2.1 s           |
| connections busy, a statement waits about 1.2 s                                                | not run                             | 1.9 to 2.0 s             | not run                        | 3.4 to 3.7 s           |
| connections busy, a statement waits about 2.4 s                                                | not run                             | 3.0 to 5.3 s             | not run                        | 5.6 to 5.8 s           |
| transactions of 300 ms hold 4 of the 5 connections, and each statement of a read 280 ms longer | 12.5 to 13.4 s                      | 1.2 to 1.6 s             | 17.8 to 19.0 s                 | 1.6 to 1.7 s           |

- **A step back.** The plan's aim is a live path without an inbox, whose cost does not grow with the load of the database.
  For RTC signals that holds on the server now: busy connections delay a burst by the wait of one or two room reads and lose
  nothing, where three processes lost nine of ten signals before. What still ties a signal to the database is that
  one read, because the room list in memory can name a session that has left. Steps 2 and 3 have since taken a signal out
  of the browser's outbox and inbox, and step 4 a message sent as fast; every other live message still takes them.

**A reconnect of the whole room, 2026-12-27.** Three processes, all connections of the room are gone for 25 s and come back at
the same moment. Every pair came up again: the last of 150 members' after 13 to 18 s (three runs), of 200 members' after 19 to
25 s (three runs), of 250 after 24 s and of 300 after 35 s (one run each). Nearly all of that is the members' own return to
the room, which is no signal's work; a pair took about half a second in the median once both were back. In one run with 200
members a link between two processes answered no ping for a second under the load and went down; 352 of 8,088 signals were
lost, and the offers sent again repaired the pairs. No link had more than 1.8 MiB unanswered, and 5.5 MiB when 300 members
dialed at once, so the bound of 8 MiB was not reached.

**A session that moves: the cost, and the repair not chosen** ([D1420](../../docs/decisions/alm/d1420.md#d1420)).
1,000 sessions moved from B to C while A sent 200 signals a second, nine runs of each in turn on one 4-core machine, with real
links and PostgreSQL and without the rest of the API. The figures are the slowest signal while the sessions moved: the median
of the nine runs, and the lowest and the highest. No signal and no notice was dropped.

| Sessions that move       | Notices     | Slowest signal to B | Slowest signal to C |
| ------------------------ | ----------- | ------------------- | ------------------- |
| 1,000 in the same moment | NOTIFY only | 51 ms (21 to 76)    | 31 ms (23 to 77)    |
| 1,000 in the same moment | links too   | 42 ms (26 to 57)    | 57 ms (46 to 73)    |
| 1,000 in 1 s             | NOTIFY only | 11 ms (6 to 18)     | 8 ms (4 to 12)      |
| 1,000 in 1 s             | links too   | 18 ms (13 to 37)    | 10 ms (3 to 16)     |
| 1,000 in 3.3 s           | NOTIFY only | 2.7 ms (1.1 to 5.7) | 2.1 ms (1.5 to 4.2) |
| 1,000 in 3.3 s           | links too   | 3.0 ms (1.9 to 4.5) | 2.9 ms (2.1 to 6.4) |

With 1,000 in the same moment the last old socket was closed after 143 ms by NOTIFY alone and after 79 ms with the links.

Not chosen: that B writes no signal of a link once its database has not answered for 3 s. It lost 27 to 37 of 53 to 62
signals to the session that stayed on B when the database refused, and 1,134 to 1,135 of 1,156 to 1,157 when it did not
answer.

**What step 1 leaves**, for the steps after it:

- The browser sends an unanswered offer again after about 2 s (#1382,
  [RTC3](../../docs/decisions/rtc.md#rtc3)). With a page or a build from before RTC3 a lost offer or answer
  costs about 30 s at set-up, and a later negotiation is not repaired.
- A process so busy that it answers no ping for a second loses its links for a moment, and with them the signals sent
  meanwhile. Seen in one of three reconnects of 200 members on a 4-core machine that ran everything; whether a longer silence should
  be allowed (D1263: 1,000 ms for now) needs a hosted measurement.
- The comparison at 75 agents that slice 1 owes, for the build before slice 1, #1229 and this one.
  `full-stack-rtc-signaling-postgres.spec.ts` keeps its rig and reads each process's `rtcSignals` counters
  in place of the deleted queue's timings, and the treatments that held the first enqueue or an answer in
  the server's queue are deleted. Older builds do not have those counters, so the comparison uses
  browser-side times that every build records: from sent to applied, ready, and peers connected. It needs
  the protocol of #1219 and several alternating runs, as equal runs differed by -13 % to +24 %. The rig runs again
  since step 6. The comparison with 30 agents is recorded there; the one with 75 is still owed.
- A database that takes longer than a second for a statement it was sent lets no signal pass until it is faster again.
  That stays so: a later answer would let a member who left pass for longer than the ruled second (D1278, D1279).
- The 30 s a signal may wait for its room read is a bounded waiting line in memory, not an inbox. It must not become the
  pattern for application events (step 4), which are delivered or dropped at once. A fast message therefore waits for one
  second at most (D1426).
- **Two sockets of one session can still both take a signal**, when the process of the old one misses the notice of the
  move and its link to the process of the new one is down as well: a sender on a third process then reaches both. How long,
  from runs in which the notice came by neither way: 11 to 12 s with a healthy database, 6 to 26 s with one that refuses the
  process and 116 s with one that does not answer, at most the 120 s of the lease. Stated in `docs/rallar-alm-limits.md`
  (D1420).
- An order across two routes: a pair's signals keep their order on one route; when the sender moves to
  another process nothing orders what it sent before and after.

#### Step 2, as it is built

For RTC signals, in the sender's page. [D1427](../../docs/decisions/alm/d1427.md#d1427) has the ruling, all figures and
the limits.

| Task                                                                                                                                                                    | Proved by                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The connection writes each signal to the socket in the calling turn, or the send fails there.                                                                           | Unit tests: the frame is in the socket when `send` returns; a closed or congested socket and an oversized signal are refused, and nothing is stored or written later.              |
| What met a closed socket is kept in memory and sent once when the socket opens: in order, at most 64 for a connection, dropped with that connection.                    | `rtc-signals-over-a-closed-socket.test.ts`: the order, the bound, a removed peer, a late refusal, an interrupted peer, and both steps together with a page that holds the signals. |
| Delete what it replaces: the outbox path of a signal, the 250 ms admission retry, its wake, the outbound chain, and the diagnostic readers of a signal's outbox commit. | Type checks and the tests that stay.                                                                                                                                               |
| Compare main with steps 2 and 3 together in Chromium, in turns.                                                                                                         | 24 pairs, and 12 to 18 tries of each half-lost socket case, on each side.                                                                                                          |

Every pair and link of the completed runs came up on both sides. Without a fault the time until a pair is ready did not change
(1.51 s). When the socket was half lost for 0.5 s after the answer, behind NATs, the pair was ready after 0.8 s where it took 2.2 s
in the median; at the offer it was 2.1 s and 2.2 s, because the server drops the signals of a page that is not back in its room.

A step back: no RTC signal passes an inbox or outbox any more, from the page that sends it to the page that takes it. Application
events still do, unless they are sent as fast (step 4).

Open after this step: a camera switched on while the socket is closed for 5 s is seen by the other player after about
14 s (14.3 to 14.8 s), before this step and after it. The offer that is made meanwhile, or the copy sent at the reopen before
the server has the page back in its room, is repaired only by its next copy, and that copy's wait doubles while the socket
is closed. Not part of this step.

Closed on 2026-12-30 ([D1429](../../docs/decisions/alm/d1429.md#d1429)): a signal was refused while the socket held 256 KiB unsent, and an
application on a slow uplink could fill that. What an application sends now stops at 128 KiB, one largest frame, and signals stop at
256 KiB. On an uplink of 125 KB/s that an application filled right after the offer, a pair behind a NAT was ready after 4.8 s, on main
after 19.2 s (medians of 6). Nothing is written at 256 KiB or more, as "Boundaries and pressure" has it.

#### Step 3, as it is built

For RTC signals, in the recipient's page. [D1424](../../docs/decisions/alm/d1424.md#d1424) has the decision, all
figures and the limits.

| Task                                                                                                                                                | Proved by                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The WebSocket client hands a message of a registered direct topic to its callback before it awaits anything. Known by topic and payload type.       | Unit tests: the callback has run when the socket call returns, a hanging callback holds back nobody, a copy, an expired one, a throw and a rejection, the bounds in flight. |
| The page that answers holds the signals of a peer it refuses for now, in order and bounded, and hands them on when the peer is admitted.            | Unit tests of the order, each limit, the deadline and the close; the composition tests with a late room layout, an attempt cooldown and a full cap; a browser run.          |
| Delete what it replaces: the `retry` answer of the signal handler, the retained delivery's "due now" path, its tests, and the adoption hook for it. | Type checks, the direct-write check, and the tests that stay.                                                                                                               |
| Compare the code before with this one in Chromium, in turns.                                                                                        | 80 pairs each, 12 rooms of 16 pages each, 20 held peers each.                                                                                                               |

In a pair the offer reached the native connection 3.0 ms after its socket message in the median, where it took 7.1 ms. With 16 pages
that dial at once it was 10 ms where it was 205 ms. The time until a room is ready hardly changed (3.8 s, 3.9 s before),
because it is the join and the room layout that take it. Every pair and every link came up on both sides.

A step back: the recipient's inbox is out of the path of a signal. Application events still take the inbox on both sides, unless they are sent as fast: those use the same direct hand-over (step 4).

#### Step 4, as it is built

A message sent as fast, on the server and in the sender's page. [D1425](../../docs/decisions/alm/d1425.md#d1425) is the ruling,
[D1426](../../docs/decisions/alm/d1426.md#d1426) the form, the refusals and the bounds.

| Task                                                                                                                                                       | Proved by                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The level `reliability: 'fast'` and the topic's `allowsFast`, with one refusal rule for the page and the server.                                           | Unit tests of each refusal, of the topic declarations that throw, and of the API's configuration.                                                                                               |
| The delivery of step 1 serves two kinds of message: its room memory, its bounds, its links and its counters are not copied.                                | The tests of the signals, unchanged but for names; for fast messages: whole room and one member, here and over links, nothing stored, order while a room is read, a removed member, each bound. |
| The router refuses before it reads a room, and hands a fast message to the topic's listeners after the write.                                              | Unit tests with a listener that hangs and one that throws.                                                                                                                                      |
| Rallar web sends the level: `reliability: 'fast'` on a send, written once to the open socket in the caller's turn, with the states of D1252 on its handle. | Unit tests of each strategy, a closed socket, a socket that is behind, each refusal, and that the outbox is never asked.                                                                        |
| The recipient's page hands it to the application's listeners in the socket's turn, by the hand-over of step 3, and stores nothing.                         | Unit tests from the socket to the page's listener: once, in the order of arrival, with listeners that never settle, past its deadline, and with no listener.                                    |

Nothing is left of step 4. Stored messages do not move to the links: they keep the PostgreSQL notice, with the stored copy
for large ones ([D1428](../../docs/decisions/alm/d1428.md#d1428)).

A step back: a message sent as fast meets no outbox in the sender's page, no inbox, outbox or database write on the server, and no inbox in the recipient's page, in rooms of any size, and what
ties it to the database is one room read a second, which it shares with the signals of the room. Signals are read first; a read
nobody waits for is skipped. Every other application message keeps the stored path, which is what gives it
its receipts, its retries and its order.

#### Step 5, as it is built

For fast messages, in the two cluster proofs that signals already had. A fast message takes the delivery, the fence and the
links of a signal. The proofs send all three kinds through the same scenarios: a signal, a fast
message to one member and one to the whole room.

| Case                                                          | Proved by                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The recipient on each process, and moved under traffic        | `rtc-signals`: whole, once, in order; during the move on one of the two sockets, never twice on one.                                                                                                                                                                                                                                                                                                                                                                      |
| A process frozen, killed, stopped                             | `rtc-signals`: signals and fast messages are each counted for every link as sent or dropped, others do not wait, and nothing sent while a process is frozen arrives when it runs again.                                                                                                                                                                                                                                                                                   |
| A removed member                                              | `rtc-signals`: one second after the answer it gets and sends nothing more; the others are served. For signals one process alone had this (`rtc-signal-room-members.test.ts`).                                                                                                                                                                                                                                                                                             |
| A new connection or another process, a lease lapsed, a logout | `session-ownership`: every scenario sends five of each kind in a batch, and its streams mix them. For a lapsed lease the cluster shows the outcome: the process closes its sockets before a message meets the fence. The fence itself is held by unit tests (`fast-message-delivery.test.ts`, "is dropped while the lease of its process is not valid"; `rtc-signal-delivery.test.ts`, "is dropped on arrival when the recipient's process does not hold a valid lease"). |
| Links down while both processes run                           | `session-ownership`, `lost-notices`: signals and fast messages each counted on every link that is down, on no socket, also not once the links are up again. New for signals too.                                                                                                                                                                                                                                                                                          |

Not repeated here, because the tests of steps 1 and 4 hold it: the fence itself, one frame for each process, the bounds of a
link, expiry on the way, and that nothing is stored. The fast messages stay within the 20 a second a sender may send.

Found and repaired ([D1488](../../docs/decisions/alm/d1488.md#d1488)): what a link took in the last second before it is down
waited in the frozen process's own socket, signals, fast messages and session notices alike. In 3 of 28 local runs with a freeze of 4 s that
process delivered it when it ran again; in the others its timer ended the link first. Now a link that heard nothing for the
heartbeat timeout is down whichever comes first. The sender's process has counted such a message as sent; what shows is the link's
`heartbeat-timeout`.

#### Step 6, as it is built

The proof is built. The comparison with 30 agents is made. The one with 75 is still owed.

**The lane cell.** `fast-delivery` sends one fast message to the room and one to a single member, between three pages in
Chromium, over each carrier, on a topic the lane's API server lets a fast message pass on. Over `ws` and
`rtc-with-ws-fallback` each is one attempt, and each page gets what names it, once. Over `rtc` the page refuses both. The
lane runs it on one API process with every other cell. `npm run test:rallar:full-stack:postgres:alm:cluster` runs it over `ws` with
each page on an API process of its own, and the `postgres-proofs` lane runs that command. It is the same lane and the same
cell, not a second runner.

- "To a single member" is a send to the room narrowed to one principal (`recipientPrincipalIds`), not a `peerId`.
- Each message names its audience in its payload. So the cell also fails when the message to one member arrives at another page in place
  of the room's, and when one message comes twice and the other is lost. Before, it only counted and passed both.
- On three processes the lane reads `fastMessages.counts` of each process before and after: the sender's process took 2 messages and
  sent 4 copies, the two others received 2 each and wrote to their page those that name it. So what the pages got came over the links. That no
  store holds a fast message is not the cell's to show; `fast-message-delivery.test.ts` does.

Why three processes: with the handling of fast messages from the links taken out, the run on three processes failed with 0
arrivals and the run on one passed. Without the topic's permission both WS carriers fail, refused as `unsupported`.

The run on three processes overlaps with `test:api-v1:black-box:postgres:rtc-signals`. That proof sends fast messages between
three processes from sockets it opens itself, also while a process is frozen, killed or stopped. New here is only the page at both ends: the public
API, the page's direct hand-over and the server's path in one run. Hence `ws` alone, and one cell.

**What "Done when" of slice 2 asks for:**

| Item                                                          | Held by                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The new lane cell                                             | `fast-delivery`                                                                                                                                                                                                                                                                                                |
| The matrix row                                                | `fast-message`, `fast-message-on-topic-without-permission`                                                                                                                                                                                                                                                     |
| The public API snapshot, the bundle check                     | Already in the changes that touched `packages/shared-web`; no change here                                                                                                                                                                                                                                      |
| The limits page, the developer guide                          | Written in steps 1 to 4; the guide said "no lane cell" until now                                                                                                                                                                                                                                               |
| Unknown ownership, scope, size at ingress                     | `ws-queue-box-server-ingress.test.ts`; ownership in `rtc-signal-delivery.test.ts` (this process's lease not valid, the recipient's process's lease not valid, "follows the session by each process's own view") and `fast-message-delivery.test.ts` ("is dropped while the lease of its process is not valid") |
| Unauthorized topics                                           | `rallar-server-ws-fast-topic.test.ts`, `resolve-rallar-server-ws-fast-refusal.test.ts`, `configured-fast-topic.test.ts`, `browser-fast-message-send.test.ts`                                                                                                                                                   |
| Expiry                                                        | `fast-message-delivery.test.ts`, `rtc-signaling-room-read.test.ts`, `rtc-signal-delivery.test.ts`; at the page `ws-queue-box-client-direct-messages.test.ts`                                                                                                                                                   |
| Duplicate ids, slow consumers, callbacks that throw or reject | `ws-queue-box-client-direct-messages.test.ts`, `browser-fast-message-receive.test.ts`                                                                                                                                                                                                                          |
| Full buffers                                                  | `rtc-signal-delivery.test.ts`, `replica-link-signals.test.ts`; at the page `browser-fast-message-send.test.ts`                                                                                                                                                                                                 |
| A rejected send with zero later attempts                      | `browser-fast-message-send.test.ts`, `ws-rtc-signaling-transport.test.ts`; its exception (D1427) `rtc-signals-over-a-closed-socket.test.ts`                                                                                                                                                                    |
| Zero database operations but the room read                    | `rtc-signaling-relay-lane.test.ts` counts the statements of the composed server for signals; `fast-message-delivery.test.ts` shows that a fast message is stored nowhere. The first's baseline of a stored event is deleted when the comparison with 75 agents is recorded                                     |
| The 75-agent comparison, with zero expired unclaimed messages | Owed. Zero expired is shown with 30 agents; the one pair of 75 does not count (below)                                                                                                                                                                                                                          |

No fault was left without a test, so none was added.

**The rig had not run since the replica links.** `full-stack-rtc-signaling-postgres.spec.ts` failed at the start: an API
process opens a server for its links first, and the heartbeat observer attached to that one too. Repaired. It also asked
for proof that an answer was claimed from a page's inbox, which no signal is since D1424; it asked from then on that no signal of any type
was, by a journal of each page's inbox that step 7 replaced. It accepts PostgreSQL 16 and 17 and in its present form has run on 16.
`RALLAR_BLACK_BOX_SIGNALING_AGENTS` takes a smaller cohort: 9 at least, one browser of three agents for each process. The heartbeat
delay holds 15 heartbeats of the third process and refuses any cohort but 75.

**The comparison with 30 agents, 2026-12-31.** Five pairs of runs in alternating order on 4 cores and PostgreSQL 16.16, with the browsers and
three API processes on the same machine (peak load 17 to 24). Before is `31e0b0cf0`, the last build before slice 1; now is `6684cc64c`,
this step on `main` at `ca9e76869`. Later changes of `main` are not in the figures.

Delivery was complete in all ten runs: 57 of 57 pairs connected at both checkpoints, every agent got a message, no signal was lost before the
pages left and none expired. No link went down while signals were sent.

| ms                            | Before, mean of a run | Before, median | Now, mean of a run |    Now, median | Longest, before / now |
| ----------------------------- | --------------------: | -------------: | -----------------: | -------------: | --------------------: |
| Offer, page to page           |        1,765 to 3,915 | 1,061 to 2,272 |         533 to 684 |     440 to 635 |        11,829 / 2,199 |
| Answer, page to page          |        1,431 to 2,400 |   797 to 1,812 |         266 to 621 |     213 to 487 |         9,330 / 2,466 |
| First offer to first answer   |        3,450 to 6,264 | 3,295 to 5,167 |     1,259 to 2,338 | 1,297 to 2,163 |        12,033 / 4,614 |
| Connection set-up at each end |        4,635 to 7,593 | 4,430 to 6,265 |     2,960 to 5,211 | 2,778 to 5,791 |        12,983 / 9,081 |

- Each cell is the lowest and the highest of the five runs, of what began before the first checkpoint. Offer and answer have one time for each one
  sent, a repeated one too. The set-up ranges of the two builds overlap; those of the other three rows do not.
- **The set-up times are mostly the machine and the rig's own recording** (measured later the same day on `main` at `41f50be61`; median of all ends). With 9
  agents a set-up takes 0.4 s. With 30 agents it takes 5.0 s with the detailed RTC recording and 1.5 and 1.9 s without it (one and two runs); the four
  cores are then busy all the time in both cases. One pair alone, without the application, takes 28 ms, and 18 ms in plain WebRTC; with a round trip of
  100 ms it is 593 and 581 ms. So the set-up has no round trip that plain WebRTC does not need. Both builds of the table were recorded in the same way. Why
  the recording costs so much is not known.
- Lost and expired count the signals sent before the first page left the room. Signals sent while the pages leave are lost on both builds.
- The recipe's own word is another matter. It failed at `same-layout` in 3 of 5 runs before and 1 of 5 now (below). The build before ends each run with
  exit code 1, because it asks for a number of dispatches that is for 75 agents.

**The objectives are not met on this machine.**

| Objective                                       | Before, mean of a run | Now, mean of a run | Now, median of a run |
| ----------------------------------------------- | --------------------: | -----------------: | -------------------: |
| Local relay below 1 ms, arrival to socket       |        1,274 to 2,676 |           13 to 39 |                    1 |
| Relay between processes below 5 ms, the handoff |             82 to 112 |           43 to 96 |             28 to 52 |
| API timer lag below 20 ms, each process         |              17 to 44 |           19 to 34 |                    - |

- The clock of the handoff starts at different points: before, just before the notice is published; now, just after the copies went to the links. It ends at
  the write to the socket.
- The gain is the wait in the queue that is gone. The timer lag is of the same size on both builds.
- **Why the relay's mean is high.** 81 to 111 of the 309 to 378 signals of a run took 5 ms or more, and they make 97 to 99 % of the sum. Most
  of that time, about 60 to 95 %, is of signals that came first after a second or while such a one waited; in one run it is 29 to 76 %, by when the second is
  counted from. That fits the room read once a second (D1278, D1279). The journals hold neither that read nor a process that stands still, so the shares
  of the two are not known.
- Statements of a signal: one before. The journals of now do not hold them; `rtc-signaling-relay-lane.test.ts` counts none; there a fixed answer
  stands for the room read.

**One trial pair with 75 agents, which does not count.** Its load was 74 before and 102 now on 4 cores. It is no fair measurement of times and
does not meet the condition of 75 agents, which stays open.

- **Before:** it stopped at the first step that needs a connection. 15 agents had no ready peer after 45 s (`convergence-connect`), so the other 60
  failed at the barrier `connected`. No agent got a message. 171 signals were lost, 37 of them expired in the queue: 33 never claimed, 4 claimed too late.
- **Now:** 147 of 147 pairs were connected at both checkpoints, and 75 of 75 agents got a message. Every agent's recipe passed. The run is still marked as failed,
  because the results of 23 agents had 2.8 to 4.0 MB and the rig's control frame takes 2.0.
- **585 signals were lost now.** The processes stood still for up to 7.0 to 9.1 s, and their links were down for long: 301 signals found no link up, and 284 went
  over the one that was up to a process without the recipient. None expired. The offers were sent again, so every pair connected.

**24 earlier runs** (18 with 30 agents, 6 with 15), made to explain failed recipes, are left out of the figures above. Delivery was complete in 22; two of now lost
signals. They show two things.

**Why the recipe fails at times: the layout, not the delivery.** Each failure with 30 agents, of either build, is every page at the step
`same-layout`: the room's layout at the end of the 30 s of observation is not the one at its start. At each checkpoint every pair of the layout of that
moment was connected.

- Cause: a member's presence came after the first plan of the mesh, so the member was attached to it. A refresh from RTT
  measurements then planned the mesh anew, and the plan differs from one that grew by an attachment. It replaced 2 to 25 of 57 pairs. All 11 failed
  runs of 28 had such a member and such a refresh. No passed run had both, but for one made with a longer minimum age of a
  layout, whose mesh a due reshape had already planned anew.
- Not new: without the four runs with a longer minimum age of a layout, the build before failed 6 of 11, the one of now 5 of 13. The same failure comes out of the planner alone, on both builds, with 29 or 25
  of 30 members in the first plan and simulated round trips; there the slowest path of the new mesh was no shorter.
- Why 15 agents never fail: a room below 16 members has a tree, and a tree is rebuilt only for a path at least a
  quarter shorter (`resolveRttRefinementNextHops`, D230). A mesh is rebuilt without that question.

**What the direct path does lose: signals while a link is down.** In 3 of 11 of the earlier runs of now with 30 agents an API process stood still for
0.6 to 1.0 s and a link fell to its heartbeat timeout of 1,000 ms (D1263, D1488); it was back after 0.3 to 0.7 s where that was recorded.
In two of them signals were lost, 9 and 70. An unanswered offer is sent again after 2, 4 and 8 s, so every pair connected, but one that lost two rounds
waited 15,055 ms for its answer. The longest wait of the build before, which keeps its signals in the inbox, was 12,033 ms.

**What the session chose, on the maintainer's standing instruction** ("choose recommended option for me if it is based on evidence and
clearly the correct way"). The maintainer has not ruled on these and can overrule each.

- **The comparison is with 30 agents, five pairs in alternating order,** both builds on PostgreSQL 16. It does not replace the run with 75.
- **"On one replica" is measured on three processes.** The session reads this as three processes, following
  [D1269](../../docs/decisions/alm/d962-onwards.md#d1269), which names three for the statement count. Not ruled by the maintainer.
- **`same-layout` is reported apart.** "Keep delivery, layout stability and reciprocal connectivity distinct" (Evidence and limits). Delivery is judged by
  connected pairs, times, losses, drops and expiries. Neither the recipe's word nor the rig's exit code is the verdict.
- **The heartbeat timeout stays 1,000 ms (D1263).** With 30 agents it ended a link in 3 of 16 runs, each time after a standstill of a process
  that shared 4 cores with the browser pages. That does not show how often a server stands still, so it is no reason for another value.

Not part of this plan: whether an RTT refresh may rebuild a mesh that gains nothing by it. It is a known limit in the
[backlog](../backlog.md).

#### Step 7, as it is built

The clean-up is made and the server's objectives are measured apart from the browsers. The plan is not deleted yet: "What is left when this plan
closes" says why.

**What went,** as nothing uses it since signals left the inbox:

- **The rig's evidence of how a page's inbox picked a signal:** its probe in the page's build, its journals and their analysis. What the rig still asks, it now asks
  of the page's own diagnostics: every signal a page admitted was handed to its connection in its turn (`signalHandOvers`). Only a direct hand-over
  records that; a queued message records a claim and a dispatch decision instead (`ws-inbox-consumer-observation.test.ts`).
- **The queue timing of the inbound worker** (`queueTimingTypeId`). Since #1460 no product asked for it.
- **The choice of who opens a lane** in `ensurePeerLaneOpen`. Only tests made it. The product's rule is the order of the two session ids.
- **The second copy of the relay's duration** in its timing row (`socketSendMs`).
- **The retry replay** (`RALLAR_BLACK_BOX_RETRY_REPLAY`). It held the second offer and answer of a pair to test how long an answering side waits. No lane,
  script or document named the setting, and with 9 agents it found no pair to hold. Unit tests hold the rule: `rtc-answering-window.test.ts`,
  `rtc-retry-establishment.test.ts` (an answer 0.4 s before and 0.4 s after the deadline) and `rtc-staggered-answer.test.ts`.

The rig asks its question in every run now, no longer only with `RALLAR_BLACK_BOX_SCHEDULING_DELAY=dispatch-control`. The answer comes from the pages' own
diagnostics, which that setting does not touch.

**The objectives, with plain WebSocket clients instead of browsers, 2026-12-31.** Three real API processes with their links and PostgreSQL 16 on
the same 4 cores as in step 6, and 30 sessions in one room, ten on each process.

- **What is sent again:** the signals of six runs with 30 agents, `a30-1` to `a30-6`. They are six of the 24 earlier runs of step 6, not the five
  runs in the column "Step 6, with browsers". Each signal keeps its moment and its two processes. Its content is made up, half of them with a description of 2,000 characters.
- **What is cut:** every silence of more than 1.5 s is cut to 1.5 s. Each run had one or two, about 30 to 40 s in all. So 38 to 49 s became 8 to 12 s.
  A replay has 323 to 379 signals, 72 to 105 in the busiest second.
- **"Three times"** lays three of these replays over each other. **"While 30 more join"** is one replay while 30 further sessions enter the same room within 6 s.
- The two ends of each time are those of step 6. Every signal arrived.

| Mean of a run, ms, 8 runs of each               | Objective | At that rate | Three times the rate | While 30 more join |  Step 6, with browsers |
| ----------------------------------------------- | --------: | -----------: | -------------------: | -----------------: | ---------------------: |
| Local relay, arrival to socket                  |   below 1 | 0.26 to 0.69 |         0.24 to 0.45 |       0.62 to 1.47 |               13 to 39 |
| Relay between processes, the handoff            |   below 5 | 0.52 to 1.04 |         0.52 to 0.79 |       3.10 to 6.82 |               43 to 96 |
| Relay between processes, from arrival to socket |         - | 0.81 to 1.59 |         0.75 to 1.10 |       3.82 to 7.76 |                      - |
| API timer lag, all three processes              |  below 20 | 0.22 to 0.51 |         0.24 to 0.35 |       1.63 to 4.07 | 19 to 34, each process |

- **Signals alone meet all three objectives,** also at three times the rate.
- **While others join, the timer lag does. The two relay times are at the edge:** the local mean was below 1 ms in 2 of 8 runs and the handoff below 5 ms in 4 of 8.
- **Where the time goes, locally:** a signal that asks for the room read, or comes while one is under way, against one that finds the room remembered: 2.4 against 0.35 ms at the
  single rate, 8.0 against 0.44 ms while others join. The first kind is 7 to 8 % of the local signals and a third of their time, and 62 % while others join. The read itself takes 2.6 ms and 7.7 ms on average.
- **Where it goes between processes:** while others join, the processes do 2 cores of other work together and stand still for up to 102 ms at a time. A signal for a busy process waits for
  its turn there. The room read is a smaller part: without the signals that wait for it the mean from arrival to socket is still 5.0 of 5.6 ms.
- **So most of what step 6 measured is not the signals' own cost.** What the pages do besides signals (their requests, and the browsers' use of the 4 cores) was not taken apart further. A page asks the
  API for more than a joining session does here.
- The rule for the runs: thrown out when other programs of the machine used more than 0.6 of a core on average. It threw out the first two boots, whose means at the single rate are
  up to 0.73 ms locally and 1.26 ms for the handoff. The start condition was loosened twice and the bound once, to 1.5 cores, before any time was read; the eight boots shown keep the first bound. The clocks have whole milliseconds, so a mean below 1 ms says how often a signal crossed one.
- **Not repeated yet.** The servers' logs of these runs are gone, so nobody can work out the times again. A repeat on the same day, by the first rule, gave no run that
  counts: in 90 minutes three boots started, and other programs used 1.5 to 3.8 cores in each part of them.

**`RALLAR_LIVE_TRANSPORT` is dropped** (D1496). It was never built.

**The session reads the objectives as answered,** on the maintainer's standing instruction ("choose recommended option for me if it is based on
evidence and clearly the correct way"): signals alone meet all three, also at three times the rate. They are objectives and no gates, and the figures while others join
stand beside them. The maintainer can overrule it.

##### What is left when this plan closes

It can close when each row has its place. The decision records name this plan as their source in plain text, which may stay. One links to it (D1277, to "Each build in its own
folder", in `d962-onwards.md`), and so do two entries of the [limits page](../../docs/rallar-alm-limits.md): they need a link to the last commit that holds the plan, or the new place.
So do the places that name the plan in plain text: four entries of the backlog, `packages/shared-test/black-box-runner/README.md` (session ownership), and the comments of
`session-ownership-scenario.mts`, `rtc-signaling-relay-lane.test.ts` and `ws-queue-box-client-ingress.test.ts`.

| Open                                                                                                                                                         | Where it goes                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| The comparison with 75 agents (slices 1 and 2). When it is recorded, the baseline of a stored event in `rtc-signaling-relay-lane.test.ts` goes               | The backlog, which holds it; its protocol is in #1219's description                                                                         |
| "No unauthorized receipt" for topics with grants (slice 1)                                                                                                   | The backlog                                                                                                                                 |
| Live values over the fast path, then an application without RTC (1 and 2 of "After step 7")                                                                  | A plan of its own: it changes D1425 or D1426 and needs the maintainer's answer                                                              |
| Large rooms (3)                                                                                                                                              | #1380                                                                                                                                       |
| Hosted runs with 75 and 100 agents (4)                                                                                                                       | #1193 and #1194; the run with 50 and 50 is in [mixed-provider RTC](mixed-provider-rtc.md). The table of stages and "Mandatory" go with them |
| An immediate, signed send over RTC (5)                                                                                                                       | The backlog; D1121 stays in force                                                                                                           |
| The link over a real network, the regions, the heartbeat timeout of 1,000 ms, the signed hello (D1268) not ruled                                             | The backlog, as one entry to be asked when servers separate; how often a process stands still is there already                              |
| The connection check for room rows, which the limits page calls "step 3" of this plan ("Where this meets other work")                                        | The backlog; the limits page then names it there                                                                                            |
| API processes on separate hosts: one authority for all hosts, an address for each host, a stop and start across hosts ("Separate hosts later")               | The backlog, which holds it                                                                                                                 |
| What the check before a rollout's stop does not see: a taken port, a database that is down, a failing migration, drop-in files ("The check before the stop") | The backlog, which holds it                                                                                                                 |
| `isInitiator` of `ensurePeerConnectionStarted`, which only tests and one benchmark pass                                                                      | The backlog, which holds it                                                                                                                 |

### Still open

1. Peers come from the lease rows, with the address column (D1250, confirmed by
   [D1267](../../docs/decisions/alm/d962-onwards.md#d1267) in the form the direct-write register
   asks for). They cannot come from configuration: a process's stream id is new at every start, and
   only its lease row names it.
2. What binds the dialing process to its stream id on the accepting end is the signed hello
   ([D1268](../../docs/decisions/alm/d962-onwards.md#d1268)). The orchestrating session chose it on
   the maintainer's standing instruction; the maintainer has not ruled on it and can overrule it.
3. The heartbeat timeout is 1,000 ms for now (D1263). False "down" reports over a real network, and
   in an API process under its own load, are not counted yet.
4. The measurement over a real network: "When servers separate (Recommended)" (quoted with
   its options under "Ruled on review, and still to be asked"). No hosted run is authorized by this document.
5. Settled: the six settings are required with `RALLAR_DB_PUBSUB=postgres`
   ([D1271](../../docs/decisions/alm/d1271.md#d1271)). So no server on the profiles `prod` and
   `prod-hardened` starts without link certificates: the API's processes and the game servers that
   embed the API, both of which a merge deploys by itself. The deploy scripts give each of them the
   certificates and the settings (D1274, D1275). Step 1 merged last, in this order:
   1. #1382, merged (`a0839fefe`) and live on the API and the pages.
   2. #1376, merged (`afc142671`).
   3. #1402, merged (`49f0f4669`) and live on the API and the game servers since 2026-12-26: link
      certificates, the six settings and the check before the stop.
   4. #1429, merged (`ab5be7a19`): "Each build in its own folder" above, so that a process that restarts after
      a refused rollout never runs this build beside the old one.
   5. #1451, the one-second memory of a room (D1278), which step 1 stands on.
   6. Step 1, #1460, merged (`a6312107b`) and live on the API since 2026-12-28.
6. Where the separate API servers will be: not decided, most likely near each other (quoted in the same place). It is
   asked again before they are set up. Regions whose round trip is near 200 ms or more need a
   handshake bound of their own first; the measurement is above.

## Roadmap and qualification

Slice 3's link came first (D1257): authenticated links between the API processes. After it, slice 2 and slice 3's traffic are one
sequence (D1269; "Traffic: one sequence for slices 2 and 3"). Its first step, which sends every RTC signal
straight from its arrival, locally and over the links, is built, measured and live (#1460). Steps 2 and 3, the sender's
and the recipient's page, are live too (D1427, D1424).

### After step 7

Nothing here waits for ALM 1.0 any more (D1463). Each step starts with a measurement. Where it does not support a
step that carries out a ruling (1 and 5: D1121, D1123), the maintainer is asked before it is dropped.

1. **Live values over the server take the fast path.** Today a `live` value sent over WebSocket is paced in the page and
   then stored like any other message. After pacing it takes the path of step 4: no second pacing, no second path.
   Measured on 2026-12-30 on a busy machine with PostgreSQL: one value cost about 31 database statements with one
   recipient and about 59 with three. Counted with one sender, one API process and 40 values at 2 a second, as all
   statements less those of the idle system, at a load of 14 to 16 on 4 cores. Stored messages were measured at 38 to 45,
   to one member and to a room of 30 alike (D1426); the difference is not explained. In Fjordfall with four players for
   60 s on PostgreSQL, the host's page sent 753 room snapshots and 214 of them reached a player. Where the others were
   lost is not traced.
   - To settle, with the maintainer: D1425 lets the app pick and did not choose that a listed topic decides alone, and
     D1426 lets a `live` channel refuse `fast`. So who picks it for a live channel needs an answer, and D1426 changes.
   - To settle too: the "newest value wins" mark; the `onNoneKept` report; channels with an order.
   - Done when a live value over WebSocket stores nothing and arrives sooner than before.
2. **An application without RTC uses it.** Fjordfall sends its live values over WebSocket only. Its topic must allow
   `fast` in the API's configuration. The shared top-up helper of Grumpy Town and Dropworks follows.
3. **Large rooms.** `fast` reaches one member, a chosen set or a whole room. Whole-room sends are measured up to 100
   members. Measure 2 to 300 members, several senders, a slow recipient and more API processes (#1380), and repair only
   the limit that is reached first.
4. **Qualification.** The table below. The local run with 75 agents is step 6. Hosted runs with 75 and 100 agents follow
   the cutover, and each needs the maintainer's yes. Many logins at the same moment are measured apart (#1193, #1194).
   The run with 50 GitHub and 50 Cloudflare browsers belongs to [mixed-provider RTC](mixed-provider-rtc.md).
5. **An immediate, signed send over RTC (D1121) stays a goal and is not started.** `rallar.realtime` writes straight to
   the data channel, and ALM's room messages over RTC are signed. In a local profile of rooms of 7 to 30 pages the
   queue took 14 to 22 % of a room message's processor time over RTC ("CPU profiles" in the unmerged plan of #1373), so
   removing it is not the first gain. It starts when a measurement shows the need.

| Stage                             | Required evidence                                                                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 local PostgreSQL agents         | Correct delivery, local outcome and zero queued work.                                                                                                          |
| 15 agents across three APIs       | Directed handoff, restart, fencing, partition, pressure, reconciliation and revocation.                                                                        |
| 75 local PostgreSQL agents        | Paired before/after runs, identical schedules, hardware and diagnostics.                                                                                       |
| 75 GitHub agents against Hetzner  | Verify deployment and compare staggered and synchronized authentication separately.                                                                            |
| 100 GitHub agents against Hetzner | Verify sustained convergence and delivery at scale.                                                                                                            |
| 50 GitHub plus 50 Cloudflare      | Verify placement from observed regions, direct versus TURN routes, bidirectional receipts and RTT. Provider labels alone do not demonstrate geographic spread. |

Require repeated passes before promotion. Declare repeat count, measurement window, traffic,
timeout policy and budget before dispatch. Stop on a failed prerequisite. Hosted deployment
and paid runs need separate authorization and a verified restoration procedure. No spend or
deployment is authorized by this document.

For each run retain the environment, revision, effective limits, agent placement, authentication
schedule and phase timings. Verify each agent's results and close acknowledgement, including
partial failures. At each checkpoint compare messages received by the intended peers against
the independently expected edge set. Record selected direct or TURN routes and round-trip times.
Missing evidence invalidates the comparison. Compare baseline and candidate in alternating
order on the same hosts. Repeat without detailed traces to estimate their overhead.

**Mandatory.** Require correct fencing and authorization, bounded work and memory, no delayed
retry or worker scheduling on immediate delivery, zero per-message ownership reads and zero
database operations for live traffic over the links, but the room read of RTC signals and fast messages: one a second
at most for each room and API process while they are between members (D1279, D1426). A message waits for that read in the process and
in no queue engine.
In healthy qualification require all expected participants, reciprocal connected topology,
verified directed receipts at both checkpoints, zero expired unclaimed immediate messages and
complete results and teardown. Verify unchanged layout separately when the recipe requires it.
Count attempted, admitted and received messages so dropping more traffic cannot masquerade as
speed. Under injected faults require the specified drops, isolation and recovery.

**Measurement.** Always maintain cheap bounded counters for acceptance, local delivery,
forwarding, bytes, drop reasons, capacity, connections and reconnects. Opt in separately to
latency distributions, event-loop lag and RTT, sampled per-message traces, ownership and
permission changes, and pressure. Never log payloads, credentials or high-cardinality metric
labels. Report missing evidence and instrumentation cost. Report mean, median, p95 and p99
using actual observations. Separate queue residence, publisher submission, peer receipt,
callback invocation and end-to-end receipt. Never equate a fast submission with delivery.

**Objectives.** Require measured improvement against an equivalent prior revision. Initial
targets are mean local server relay below 1 ms, mean same-host cross-replica Bun relay below
5 ms and mean API timer lag below 20 ms. Define matching boundaries before comparison and
measure both sides of asynchronous handoff. These numbers are objectives, not release gates.
For 75 agents require 75 connected under the healthy qualification workload.

**Cutover.** Compare separate Git revisions. Replace each superseded path directly once
proven. Delete dead code, configuration, tests and documentation. Keep independent durable
contracts. What went is under "Step 7, as it is built". RTC signals have one replica transport, the links (D1271); so has an application message sent as
fast, while the stored levels keep PostgreSQL (D1425). No migration, compatibility shim,
temporary switch or parallel live implementation. Verify peer compatibility before activation: a
rollout may restart the API processes one after another (D1261), and a link refuses a peer that
states another protocol version.
Use coordinated deployment and restore the previous revision as a unit if necessary. The
reconnect delay under a frozen or dead owner is ruled (D1132, amended by D1254); cutover does not reopen it. Delete this plan in the PR completing its
outcomes, retaining the decisions in the permanent record.
