# Rallar Server API V1

`apps/api-v1` is the generic Rallar Server shell. It owns auth, rooms, presence/lifecycle, dynamic
WS topics, RTC signaling/topology, CRDT, app data, and route mounting. It should not become a
concrete game server.

## Server composition

Production callers use
[`createDefaultRallarServer`](./src/composition/create-default-rallar-server.ts). Reusable tests or
explicit hosts that already own every dependency use the required-input
[`createRallarServer`](./src/composition/create-rallar-server.ts). The full construction,
registration, invocation, and shutdown map is in the
[`composition` README](./src/composition/README.md).

## Database Mutation Ownership

**AppInbox is mandatory for incoming database mutations.** Every HTTP and WebSocket database
mutation uses it, including client/group/topology, authentication/session/ticket, CRDT append/admin,
and mutating admin operations. AppInbox owns the transaction and retry boundary; waiting for a
synchronous result never falls back to direct mutation. The only other path is the transport
admission path: an ALM transport store that `docs/app-inbox-direct-write-registry.md` holds as
`approved`, under the requirements of "The transport admission path" in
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

The `read` phase loads the repository decision surface outside the write transaction. Only `compute`
and `validate` are pure. Computed persistence data is not called a plan. The service
`write(transaction, computed)` applies it: service write receives the transaction and never opens,
commits, replaces, or retries one. It writes final `APP_OUTBOX` and `WS_OUTBOX` rows directly
through `ResourceInboxRepository` in the same transaction as state, event, receipt, and result.
There is no intermediate mutation outbox. Logical WebSocket audience resolution happens only after
commit; queue workers are then woken or poll.

Resource inbox allows 20 total processing attempts: 1, 2, 4, 8, and 16 ms for attempts one through
five, increasing seconds capped at 30 seconds with jitter, and a separate best-effort fairness lane
for retries more than 30 seconds overdue. Queue locks are coordination-only. Domain row, table,
advisory, and CRDT document locks are not queue-claim exceptions. Authoritative persisted and shared
contracts use mandatory fields by default.

## Production Profiles

Set `RALLAR_API_CONFIGURATION_PROFILE=prod` for the default production snapshot. It keeps
PostgreSQL and PostgreSQL pub/sub, exact HTTPS/WSS public URLs and CORS origins, strict state-read
authorization, Metered TURN, and the explicit black-box operator-token issuer. A new account needs
the invitation code or an administrator, and the server accepts no bundled demo login and no session of
a bundled client ([hosted accounts](../../docs/hosted-accounts.md)). It starts without an administrator;
`AUTH_ADMIN_CLIENT_IDS` names one ([how](../../docs/hosted-accounts.md#name-the-administrator)), and neither that list nor the operator list may hold a bundled identity.

Set `RALLAR_API_CONFIGURATION_PROFILE=prod-hardened` for forced production hardening: it does not start
without a named administrator, Metered TURN and exact HTTPS origins. Both profiles require a stable
`RALLAR_AUTH_CREDENTIAL_SECRET` of at least 32 characters and keep secrets outside committed JSON.
Set the six `RALLAR_REPLICA_LINK_*` variables, also for one process: both profiles use PostgreSQL
pub/sub, and the server does not start without them
([Replica Links](../../docs/environment-variables.md#replica-links)). The hosted deploy scripts set them.
API-v1 reads the selected profile, allowlisted overrides, and environment-only secrets once,
validates the complete object, freezes it, and injects its owned sections into runtime consumers.
There is no environment-name alias or separate hardening reader.

See [Production Env Hardening Checklist](../../docs/production-env-hardening-checklist.md) and
[Environment Variables](../../docs/environment-variables.md).

## REST snapshot point reads

Client point reads accept one optional canonical non-negative safe-integer `minStateRevision`. Group
point reads accept `minGroupRevision` and `minPresenceRevision` only as a complete pair. Malformed
floors return typed `400` responses; authorized durable shortfall or causal incomparability returns
typed `409 state-revision-floor-not-satisfied`. Repeated floor conflicts do not trip the
infrastructure circuit breaker.

Tokenless point reads observe durable current state. Eligible tokened reads may use a presence-fresh
cache entry that satisfies the requested floor, while strict authorization always uses durable
state. Group policy, floor validation, and the successful response reuse one durable snapshot. Graph
and topology authority reads also use one durable current snapshot per request; mutation prechecks
remain advisory because AppInbox revalidates before commit.

Successful point responses use `Cache-Control: no-store` and authoritative source and revision
headers. CORS exposes those Rallar headers. Client response metadata carries one scalar revision;
group metadata carries the group and presence revisions, while the compatibility scalar revision
remains body-only. See [the API reference](../../docs/rallar-api-reference.md) for exact paths,
headers, status codes, and OpenAPI shapes.

## Rallar Game

Browser-director games use the normal Rallar browser facade. `api-v1` already provides the needed
server primitives for rooms, director state, WS, RTC, and relay support; no Rallar Game topics are
installed by default.

Server-authoritative games opt in with Rallar Game Authority through the existing `.ws` facade. The
game owns simulation, command legality, payload validation, persistence, scoring, AI, and rendering.

Use room-scoped topic IDs such as `room.cash-chase.authority`. The dynamic WS router intentionally
supports user topics under `app.*` and `room.*`; `game.*` is not a supported namespace.

```ts
import { installRallarGameAuthorityServer } from '@shared-server/game/install-rallar-game-authority-server.ts';
import { createDefaultRallarServer } from './src/composition/create-default-rallar-server.ts';

const rallar = await createDefaultRallarServer({ configuration, databaseLifecycle });

installRallarGameAuthorityServer<CashChaseCommand, CashChaseSnapshot, CashChaseEvent>({
    rallar,
    protocol: 'cash-chase.authority.v1',
    topicId: 'room.cash-chase.authority',
    decodeCommand: cashChaseService.decodeCommand,
    nowEpochMs: Date.now,
    decideCommand: cashChaseService.decideCommand,
    readSnapshot: cashChaseService.readSnapshot
});

rallar.installSystemTopics();
rallar.installWebSocketLifecycle();
rallar.mountWebSocket(app);
rallar.mountRest(app);
await rallar.runtime.readiness;
rallar.start();
```
