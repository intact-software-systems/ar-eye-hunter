# Shared-server runtime navigation

This document answers two questions: where is a callback registered, and what
invokes it at runtime? Follow the concrete owners below instead of searching for
a generic service or repository directory.

## API-v1 construction timeline

```text
apps/api-v1/src/main.ts
  1. readApiV1Configuration
  2. createApiV1DatabaseLifecycle
  3. createDefaultRallarServer
       -> createApiV1Runtime
            -> createApiV1MutationRuntime
            -> createApiRtcTopologyRuntime
            -> createApiV1TopologyServices
            -> createRallarMiddleware
       -> createApiV1AdminServices
       -> createApiV1SystemInstallers
       -> createApiV1RouteInstallers
       -> createRallarServer
            -> createRallarServerApplication
  4. installSystemTopics
  5. installWebSocketLifecycle
  6. mountWebSocket
  7. mountRest
  8. startApiProcess
       -> bind HTTP
       -> await runtime readiness
       -> start QueueBox workers when enabled
```

`create-default-rallar-server.ts` is the application-specific composition root.
It supplies every runtime, repository, app-data, WebSocket, system-installer,
and route-installer dependency to the reusable
`rallar-server/rallar-server-application.ts` owner.

`RallarServerApplication` is deliberately small. Its public operations expose
the lifecycle directly:

- `installSystemTopics()` installs current system features and the router;
- `installWebSocketLifecycle()` registers close handling;
- `mountWebSocket(app)` registers the WebSocket upgrade route;
- `mountRest(app)` registers REST routes in composition order;
- `start()` starts the already-complete queue engine.

## Middleware construction barrier

`rallar-system/middleware/create-rallar-middleware.ts` has four visible phases:

1. `rallar-middleware-queue-registration.ts` creates the single queue
   registration owner but exposes no engine to start.
2. `create-rallar-middleware-infrastructure.ts` creates the WebSocket QueueBox
   service, inbox/outbox readers, resilience values, and pub/sub readiness.
3. `create-rallar-middleware-inbox-services.ts` invokes all configured domain
   factories. Each service constructs its queue client and registers its exact
   typed handlers synchronously.
4. `rallar-middleware-queue-registration.ts` registers the WebSocket inbox,
   WebSocket outbox, application inbox, and application outbox task families.
   `assemble-rallar-middleware-runtime.ts` consumes the owner-bound single-use
   registration handle and only then exposes the queue engine.

The first possible `qboxEngine.start()` invocation is
`RallarServerApplication.start()`, called from `main.ts` through
`startApiProcess`. No inbox dependency or handler is installed after that
point.

## HTTP read timeline

```text
main.ts
  -> RallarServerApplication.mountRest
  -> create-api-v1-route-installers.ts selected installer
  -> route boundary authenticates and decodes request
  -> explicit query/repository owner
  -> route translates current typed result to HTTP
```

Client and group snapshot reads enter through
`routes/state-snapshot-read/create-state-snapshot-read-route-registrars.ts`.
Topology reads enter through `routes/graph-topology-routes.ts`. Administration
reads use the named owners built by `create-api-v1-admin-services.ts`. A read
route does not acquire a mutation capability merely because its response comes
from the same domain.

## HTTP and WebSocket mutation timeline

Registration and invocation are separate:

```text
construction
  domain inbox service constructor
    -> createAppInboxHandlerRuntime
    -> AppInboxTransactionWriter
    -> AppInboxHandlerRunner
    -> AppInboxHandlerRegistry
    -> AppInboxHandlerRegistry.registerHandler
    -> InboxQueueReader.onInboxMessageDo

runtime
  HTTP route or mutating WebSocket topic
    -> authenticate and decode current command
    -> domain inbox service
    -> AppInboxReservationClient for materialized commands, when required
    -> AppInboxQueueEntryWriter writes the durable queue entry
    -> AppInboxCommandClient waits for ordinary command completion
    -> QueueBox application-inbox task
    -> InboxQueueReader invokes the registered callback once per reserved attempt
    -> AppInboxHandlerRunner.run
    -> validateAppInboxCommandIdentity
    -> registration.decodeCommand(JsonWireValue)
    -> domain handler read/compute/validate
    -> AppInboxTransactionWriter
         -> runInPSqlTransaction
         -> domain write(transaction, computed)
         -> registration.encodeResult
         -> durable typed result
         -> reservation-fenced finalization
    -> commit
    -> AppInboxResultWaiter reads and decodes the durable result
    -> caller translates success or AppInboxFailure
```

The QueueBox retry controller may reserve the entry again under the current
attempt policy. Each attempt re-enters the registered handler and therefore
re-reads current authority. Terminal classification persists one typed
`AppInboxFailure`; retryable failures return to QueueBox without manufacturing a
terminal result. Initial retry exhaustion and finalization recovery both invoke
the single `createAppInboxRetryFinalizer` transaction owner.

Domain entry owners are located here:

| Domain           | Queue client and registration owner        | Read/compute/validate/write owner                              |
| ---------------- | ------------------------------------------ | -------------------------------------------------------------- |
| Auth             | `rallar-system/auth/inbox/`                | `auth/mutation/` and `auth/persistence/`                       |
| Client           | `rallar-system/client-state/inbox/`        | `client-state/mutation/`                                       |
| Group            | `rallar-system/group-state/inbox/`         | `group-state/mutation/`                                        |
| CRDT             | `rallar-system/crdt/inbox/`                | `crdt/mutation/` and `crdt/persistence/`                       |
| Admin            | `rallar-system/admin-operations/inbox/`    | named use-case and PostgreSQL owners under `admin-operations/` |
| Topology config  | `rallar-system/topology/inbox/`            | `topology/config/mutation/`                                    |
| RTC-RTT          | `rallar-system/rtc-rtt/inbox/`             | `rtc-rtt/mutation/`                                            |
| Dead-link report | `rallar-system/topology/dead-link-report/` | `topology/dead-link-report/`                                   |

## PostgreSQL queue storage

Start at `queuebox/postgres/create-p-sql-resource-inbox-repository.ts`, which
constructs the entry, reservation, finalization and result owners used by
`p-sql-queue-box.ts`. The [common QueueBox map](../../shared/queuebox/README.md)
connects these storage calls to reader registration, lanes and browser/memory
adapters.

| Boundary                | Concrete owner                                                                            | Result or failure path                                                                                                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Durable enqueue/read    | `p-sql-resource-inbox-entry-repository.ts`, `p-sql-resource-inbox-entry-reader.ts`        | Exact persisted tuple and decoded current row; `resource-inbox-row-codec.ts` rejects corruption. Conditional insert/replace helpers preserve observation identity.                            |
| Work advertisement      | `read-resource-inbox-work-presences.ts`                                                   | Batched lane booleans; `p-sql-queue-box.ts` coalesces only identical type, policy and topic selections.                                                                                       |
| Reservation             | `p-sql-resource-inbox-reservation-repository.ts`                                          | Selected supported rows and attempt observations; topic predicates apply before context heads and each claim lane. `resource-inbox-reservation-write.ts` owns the guarded reservation update. |
| Work-page cursor        | `resolve-resource-inbox-work-position.ts`                                                 | Exact timestamp/positive bigint position or a typed decoding error before SQL. This is cursor protocol validation, not message decoding.                                                      |
| Completion/finalization | `resource-inbox-results-repository.ts`, `p-sql-resource-inbox-finalization-repository.ts` | Durable typed result and reservation fence; lost reservation fails the existing transaction.                                                                                                  |
| Expiry/cleanup          | `resource-inbox-maintenance.ts`                                                           | Bounded storage maintenance; independent from the supported-topic claim inventory.                                                                                                            |

Application handlers register through public `RallarServerAppInbox` before
`start()`. `AppInboxHandlerRegistry` registers platform topics plus each local
application topic, and seals the reader inventory before its worker starts.
`QueueMessageReader` passes the selection to every probe and claim; a worker
with no application operation leaves that operation's rows for an owning
worker, without consuming attempts or finalizing them. Supported malformed
messages still reach the existing validation/failure owner.

After a claim, `AppInboxTransactionWriter` remains the sole transaction owner
for domain changes, result and reservation finalization. A retryable conflict
returns to the existing QueueBox retry policy and a fresh read; no storage
adapter retries domain writes locally. The native PostgreSQL selector includes
`resource-inbox-topic-selection.test.ts`, while claim-order tests exercise the
actual database ordering/fences.

## WebSocket registration and invocation

`create-api-v1-system-installers.ts` installs features in this exact order:

1. topology AppOutbox work;
2. chat;
3. RTC-RTT;
4. CRDT;
5. `RallarServerWsRouter.install()`.

An RTC signal takes none of the path below: `create-api-v1-runtime.ts` gives its topic a direct handler
(`rallar-system/communication/install-rtc-signal-delivery.ts`). The WebSocket service hands it an authorized signal
in the turn the frame arrived, with no inbox and no task. `DirectMessageDelivery` first asks `DirectMessageRoomCheck` whether
sender and recipient are both current members of the room the signal names; each API process
reads the room once a second at most while the signals are between members, and the signals of a room wait for that read
together (D1279). Then it asks the session route, writes
the recipient's socket when it is here, else sends the signal over every replica link. A signal a link brought goes to
the socket here by the session route, without a room read. What cannot be delivered then is dropped and counted (`rtcSignals` in the admin realtime
read).

A message a page sent with `reliability: 'fast'` goes the same way (`rallar-system/communication/install-fast-message-delivery.ts`,
D1426), for all its recipients at once and with no turn behind another message. `RallarServerWsRouter` refuses it first when its
topic does not allow it or it asks for more than that path does, which needs no room read; the delivery then uses the same
remembered room, and the topic's own listeners run after the write, not awaited. It is counted in `fastMessages`.

A live value, which is a best-effort, volatile, latest-wins message, goes the same way without a permission (D1518). The router
decides it in `is-rallar-server-ws-direct-live-value.ts`; a value that the topic, a proxy rule or its own settings need handled
first takes the path below.

The WebSocket upgrade route is registered separately by
`create-api-v1-route-installers.ts`. At runtime:

```text
WebSocket frame
  -> JsonWebSocketServer / WsQueueBoxServerService inbox
  -> QueueBox WebSocket-inbox task
  -> registered system handler or RallarServerWsRouter.route
  -> state-sync/system/reserved-topic classification
  -> exact JSON decoding
  -> room and topic authorization
  -> topic validation and handler dispatch
  -> optional proxy transformation
  -> live-only send, durable WebSocket outbox enqueue, or no fanout
```

The WebSocket inbox carries two admission lanes, chosen by the envelope's
durability (`resolve-al-inbound-store-durability.ts`). A `local-inbox` message is
admitted to the shared PostgreSQL inbound store. On a single instance every other
message is admitted and delivered in memory and issues no SQL statement. Its memory holds about the arrival rate times
each message's retention (its deadline plus the receipt grace and dedup window), plus
up to one 60 s sweep interval (`AL_VOLATILE_STORE_EVICTION_INTERVAL_MS`), and each
sweep scans every key. On a PostgreSQL pub/sub cluster api-v1 creates no memory pair
(`inboundVolatileStores` is `undefined`): every message but an RTC signal, a fast message and a live value keeps the shared store, because another instance proves an acknowledgement's sender and reads
an oversized live notice's message from that store. Every instance counts a
receipt's confirmations in the receipt record they all share, so an
acknowledgement is counted on whichever instance it enters.

`rallar-system/state-sync/state-sync-payload.ts` gets first refusal on state-sync
messages before ordinary user-topic routing. It performs one exact decoder
boundary; unsupported or malformed data does not hydrate caches.

`rallar-system/websocket/targets/` owns client, group, fixed-topology, and
CRDT-principal recipient resolution. The router does not duplicate target
policy. For durable delivery, `publish-rallar-server-ws-message.ts` enqueues the
WebSocket outbox and wakes the engine; the outbox worker resolves recipients
from committed authority.

## Topology work and replay invocation

Topology changes are two related but distinct flows:

```text
committed group/config/RTT mutation
  -> APP_OUTBOX topology work
  -> install-topology-app-outbox.ts handler
  -> topology read/compute/validate/write
  -> immutable topology publication + delivery log append
  -> local-commit and notification wakes

replay startup, poll, notification, or local-commit wake
  -> RtcTopologyReplayService single-flight turn
  -> RtcTopologyReplayDrain bounded pages
  -> RtcTopologyReplayPageStep
  -> validate durable entry
  -> reload current topology when publication is relevant
  -> WebSocket delivery or current-state hydration
  -> transactionally advance consumer/publisher cursor
```

Replay does not make an old publication authoritative. A retention gap invokes
current-state hydration before its cursor can advance beyond the missing range.
Reconnect hydration also reads current durable membership, presence, expiry,
and socket generation before sending.

## Background work and shutdown

`createApiV1BackgroundTaskLifecycle` owns registered stop operations. Runtime
construction registers database notification, replay, delivery, expiry, and
other background owners. WebSocket lifecycle adds its stop operation during
installation.

SIGTERM/SIGINT, startup failure, and topology-delivery health failure converge
on `runtime.backgroundTasks.stop()`. Stops run in reverse registration order so
workers and listeners release their database dependency before the database
lifecycle closes.

`serveApiApplication` registers the signal stop through
`process/init-server-process-shutdown.ts`, which every Bun server (API-v1, the
games that embed it, and the black-box control server) shares. The first signal
runs the server's ordered stop through `process/stop-server-process.ts` and
exits 0, or 1 when a step failed; the same
signal repeated within a second (Ctrl+C under npm delivers SIGINT twice) is the
same request, and a later signal exits 1 at once. A stop still running at
`RALLAR_SHUTDOWN_DEADLINE_MS` (default 60 s) exits 1; the hosted units set that
variable and their `TimeoutStopSec` from one number.

For API-v1 the order on a signal is: a graceful `server.stop()` that refuses new connections
while in-flight requests (including mutations awaiting their AppInbox
completion) finish; the JSON WebSocket server stops accepting connections, closes
every socket with 1001, stores their closes to run 20 s later
([Ordered stop](./persistence-and-replay.md#websocket-connection-holders)) and
refuses any connect that commits afterwards; the
drain, force-closed once the grace (the deadline less 15 s, never shorter than
the HTTP idle bound) runs out; queue workers; then background tasks.

A topology health failure, such as a lost delivery lease or a failed replay,
stops API-v1 through `stopApiAfterHealthFailure` with the same exit codes and,
but for the unreachable database below, the same deadline, in another order:
cluster notices; the HTTP listener, which refuses new connections while the
drain runs beside the next steps; every socket with 1012; queue workers;
background tasks; then the requests still open, which nothing in the process can
complete any more. A step that fails is logged by name and the next one runs;
the process then exits 1.

The sockets close at the start, so the players reconnect to another server,
where there is one, without waiting for the stop. A step can wait for a database
that does not answer: after its players have moved, the server is then missing
for up to the deadline (60 s by default) plus its restart. A server that stops
because its database cannot be reached waits 5 s at most, since no step that
needs the database can finish while it stays away: when every server lost it,
one is ready soon after it returns (D1404). The hosted units restart a server 5
s after any exit.

## Navigation probes

Use these when a call path becomes unclear:

```bash
rg -n "createDefaultRallarServer|createApiV1Runtime|createRallarMiddleware|createRallarServerApplication" apps/api-v1 packages/shared-server
rg -n "registerHandler|onInboxMessageDo|writeMutation" packages/shared-server/rallar-system
rg -n "installSystemTopics|installWebSocketLifecycle|mountWebSocket|mountRest" apps/api-v1 packages/shared-server
rg -n "installTopologyAppOutbox|RtcTopologyReplayService|hydrateGap" apps/api-v1 packages/shared-server
```
