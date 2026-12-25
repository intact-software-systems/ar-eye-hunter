import { Temporal } from '@js-temporal/polyfill';
import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { WS_AUTH_TICKETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import { createClientStateService } from '@shared-server/rallar-system/client-state/client-state-service.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import { CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { PSqlClientStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-repository.ts';
import { PSqlRtcTopologyDeliveryRepository } from '@shared-server/rallar-system/topology/replay/postgres/p-sql-rtc-topology-delivery-repository.ts';
import { initWsLifecycle, scheduleWsLifecycleRetry } from '@shared-server/rallar-system/websocket/ws-lifecycle-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { DEFAULT_STATE_APPLICATION_ID, DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { JsonWebSocketServer, type ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';
import { WSContext, type WSEvents } from 'hono/ws';

import { pauseNextAuthorisedWsConnectRead } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/app-inbox-ws-close-test-harness.ts';
import { expireFinishedCommand } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/expire-finished-command.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createSqlAuthInboxTestService } from '../../../../packages/tests/shared-server/rallar-system/auth/create-sql-auth-inbox-test-service.ts';
import { putAuthorisedWsTestTicket } from '../../../../packages/tests/shared-server/rallar-system/client-state/authorised-ws-test-ticket.ts';
import { TEST_WS_CONNECTION_HOLDER_ID } from '../../../../packages/tests/shared-server/rallar-system/client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/client-state/test-disconnected-session-retention.ts';
import { TestWebSocket } from '../../../../packages/tests/shared/websocket/test-web-socket.ts';
import { createApiV1WsConnectionHolderLeases } from '../../src/composition/create-api-v1-ws-connection-holder-leases.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { registerWsRoutes, toAuthorisedWsClientDisconnectInput } from '../../src/routes/ws-routes.ts';
import { hasAuthorisedWsCloseFacts, releaseAuthorisedWsCloseFacts } from '../../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { createApiV1TestQueueResilience } from '../api-v1-test-queue-resilience.ts';
import { API_V1_TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from '../api-v1-test-ws-outbound-admission-namespace.ts';
import { createTestSessionRouteHandover } from '../create-test-session-route-handover.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';
import { waitFor, waitUntil } from '../wait-for.ts';
import { completePGliteAppInboxRetry, createPGliteAppInboxWsCloseHarness } from './pglite-app-inbox-ws-close-test-harness.ts';
import { FUTURE_MS, withPGliteSql } from './pglite-auth-test-harness.ts';

const UPGRADE_TRACE_ID = 'trace-ws-ticket-connect-upgrade';
const OPTIONS = { waitMaxElapsedMsecs: 5_000, waitRetryIntervalMsecs: 1, waitMaxRetryIntervalMsecs: 4, waitJitterRatio: 0 } as const;
const SESSION: IssuedAuthSession = {
    clientId: 'player',
    username: 'player',
    sessionId: 'player-session',
    accessToken: 'player-token',
    issuedAtEpochMs: Date.now() - 1_000,
    expiresAtEpochMs: FUTURE_MS
};

interface WsConnectFixture {
    readonly sql: PGliteSql;
    readonly sessions: AuthSessionRepository;
    readonly auth: AppAuthInboxService;
    readonly client: AppClientInboxService;
    readonly reader: InboxQueueReader;
    readonly socketServer: JsonWebSocketServer;
    readonly clients: ClientStateRepository;
    readonly upgradedSockets: TestWebSocket[];
    readonly upgradeEvents: WSEvents<ConnectionContext.Socket>[];
    readonly app: Hono;
}

interface QueuedRow {
    readonly type: string;
    readonly status: string;
}

/** The fixture's process holds its liveness lease for `holderLeaseMs`, through the production stream registration. */
async function createWsConnectFixture(
    sql: PGliteSql,
    upgrade: () => void = () => undefined,
    holderLeaseMs = 30_000
): Promise<WsConnectFixture> {
    const registered = await new PSqlRtcTopologyDeliveryRepository(sql).registerStream({
        streamId: TEST_WS_CONNECTION_HOLDER_ID,
        leaseDurationMs: holderLeaseMs
    });
    assert.equal(registered.status, 'registered');
    const runtime = new PSqlRuntimeStateRepository(sql);
    const resourceInbox = createPSqlResourceInboxRepository(sql, () => new Date());
    const results = new ResourceInboxResultsRepository(sql);
    const reader = new InboxQueueReader(new PSqlQueueBox(resourceInbox, Temporal.Now.instant), {
        newLaneConcurrency: 1
    });
    const sessions = new AuthSessionRepository(runtime);
    await sessions.putSession(SESSION);
    const events = new PSqlClientStateEventRepository(sql);
    const client = new AppClientInboxService({
        inboxQueueReader: reader,
        resourceInboxRepository: resourceInbox.entries,
        resourceInboxResultsRepository: results,
        database: sql,
        clientStateService: createClientStateService({
            runtimeRepository: runtime,
            clientStateEventStore: events,
            serviceId: 'ws-ticket-connect'
        }),
        holderLeases: createApiV1WsConnectionHolderLeases(sql)
    }, {
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        serviceId: 'ws-ticket-connect',
        wsOutboundAdmissionNamespace: API_V1_TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
        disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS,
        timing: undefined,
        options: OPTIONS
    });
    const socketServer = new JsonWebSocketServer();
    const upgradedSockets: TestWebSocket[] = [];
    const upgradeEvents: WSEvents<ConnectionContext.Socket>[] = [];
    const app = createTracedApiTestApp();
    registerWsRoutes(app, {
        serverPeerId: 'test-server',
        build: null,
        holderId: TEST_WS_CONNECTION_HOLDER_ID,
        readiness: Promise.resolve(),
        socketServer,
        sessionRoutes: createTestSessionRouteHandover(socketServer, undefined).sessionRoutes,
        appClientInboxService: client,
        readWsConnectTicket: async (ticketDigest) => (await sessions.findWebSocketTicketByDigestEntry(ticketDigest))?.value,
        readWsConnectSession: (sessionId) => sessions.findBySessionId(sessionId),
        upgradeWebSocket: async (_context, events) => {
            upgrade();
            upgradedSockets.push(new TestWebSocket('ws://player'));
            upgradeEvents.push(events);
            return new Response(null);
        },
        nowEpochMs: Date.now
    });
    return {
        sql,
        sessions,
        auth: createSqlAuthInboxTestService({ sql, inbox: reader, resourceInbox, resourceInboxResults: results }),
        client,
        reader,
        socketServer,
        clients: new ClientStateRepository(runtime, events),
        upgradedSockets,
        upgradeEvents,
        app
    };
}

async function requestUpgrade(fixture: WsConnectFixture, ticket: string): Promise<Response> {
    return await dequeueUntilSettled(
        fixture,
        Promise.resolve(fixture.app.request(`http://localhost/api/ws/${SESSION.sessionId}?ticket=${ticket}`, {
            headers: { upgrade: 'websocket', 'x-request-id': UPGRADE_TRACE_ID }
        }))
    );
}

/** Issues the session's ticket through the auth inbox, so the row of its request numbers it. */
async function issueTicket(fixture: WsConnectFixture, requestId: string): Promise<string> {
    const issued = await dequeueUntilSettled(
        fixture,
        fixture.auth.issueWebSocketTicket({ requestId, traceId: 'trace-ws-ticket-issue', session: SESSION, ttlMs: 30_000 })
    );
    assert.ok(issued.right, issued.left?.message);
    return issued.right.ticket;
}

/** Drives the lane the way the server's queue engine does while a request waits for its command. */
async function dequeueUntilSettled<T>(fixture: WsConnectFixture, pending: Promise<T>): Promise<T> {
    let settled = false;
    const observed = pending.finally(() => {
        settled = true;
    });
    while (!settled) {
        await fixture.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createApiV1TestQueueResilience());
        await new Promise((resolve) => setTimeout(resolve, 2));
    }
    return await observed;
}

/** `hono/bun` fires the open event inside the upgrade call; this fixture fires it later, to look at the wait before it. */
function openUpgradedSocket(fixture: WsConnectFixture, index = fixture.upgradedSockets.length - 1): void {
    const { socket, events } = requireUpgrade(fixture, index);
    socket.open();
    events.onOpen?.(new Event('open'), toServerContext(socket));
}

/** Delivers the close event of a socket the server closed, as Bun does. */
function deliverServerClose(fixture: WsConnectFixture, index: number): void {
    const { socket, events } = requireUpgrade(fixture, index);
    assert.ok(socket.closedWith, 'The server must have closed the socket');
    events.onClose?.(new CloseEvent('close', socket.closedWith), toServerContext(socket));
}

function requireUpgrade(fixture: WsConnectFixture, index: number) {
    const socket = fixture.upgradedSockets[index];
    const events = fixture.upgradeEvents[index];
    assert.ok(socket && events, 'The upgrade must have produced a socket and its events');
    return { socket, events };
}

function toServerContext(socket: TestWebSocket): WSContext<ConnectionContext.Socket> {
    return new WSContext({
        raw: socket,
        readyState: TestWebSocket.OPEN,
        send: (data) => socket.send(data),
        close: (code, reason) => socket.close(code, reason)
    });
}

/** Turns each socket close into its generation's disconnect, as the process's own WebSocket lifecycle does. */
function startCloseLifecycle(fixture: WsConnectFixture): void {
    initWsLifecycle({ socket: fixture.socketServer }, {
        stoppedSocketCloseDelayMs: 20_000,
        now: Date.now,
        enqueueGroupSessionCleanup: async () => {},
        enqueueClientSessionDisconnect: async (close) => {
            await fixture.client.enqueueAuthorisedWsClientDisconnect(toAuthorisedWsClientDisconnectInput(close));
        },
        hasCloseFacts: hasAuthorisedWsCloseFacts,
        releaseCloseFacts: releaseAuthorisedWsCloseFacts,
        readHoldsLease: async () => true,
        onFirstCloseDroppedWithoutLease: () => {},
        retry: { delaysMs: [1], schedule: scheduleWsLifecycleRetry }
    });
}

async function readHeldGenerationIds(sql: PGliteSql): Promise<readonly string[]> {
    const rows = await sql<{ generationId: string; }[]>`
        select store_value::jsonb #>> '{connection,generationId}' as "generationId" from runtime_state_store
        where store_namespace = ${CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE}
    `;
    return rows.map((row) => row.generationId);
}

/** The queue's rows once `count` of them are stored, each drained by one more pass of its lane. */
async function drainUntilQueued(fixture: WsConnectFixture, count: number): Promise<readonly QueuedRow[]> {
    await waitUntil(`${count} queued row(s)`, async () => (await readQueuedRows(fixture.sql)).length >= count);
    await fixture.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createApiV1TestQueueResilience());
    return await readQueuedRows(fixture.sql);
}

async function readQueuedRows(sql: PGliteSql): Promise<readonly QueuedRow[]> {
    const rows = await sql<{ ri_status: string; ri_resource: string; }[]>`
        select ri_status, ri_resource from resource_inbox where ri_type_id = 'APP_INBOX' order by ri_row_id
    `;
    return rows.map((row) => {
        const message = JSON.parse(row.ri_resource) as { payload: { typeId: string; }; };
        return { type: message.payload.typeId, status: row.ri_status };
    });
}

async function readActiveSessionIds(fixture: WsConnectFixture): Promise<readonly string[]> {
    const snapshot = await fixture.clients.readSnapshot({
        applicationId: DEFAULT_STATE_APPLICATION_ID,
        workspaceId: DEFAULT_STATE_WORKSPACE_ID,
        principalId: SESSION.clientId
    });
    return snapshot?.activeSessions.map((session) => session.sessionId) ?? [];
}

function releaseRegisteredFacts(fixture: WsConnectFixture): void {
    const connection = fixture.socketServer.connections.get(SESSION.sessionId);
    if (connection !== undefined) {
        releaseAuthorisedWsCloseFacts({
            sessionId: connection.id,
            generationId: connection.generationId,
            generationStartedAtEpochMs: connection.generationStartedAtEpochMs,
            disconnectedAtEpochMs: Date.now(),
            reason: 'test-finished'
        });
    }
}

test('a WebSocket connect consumes its ticket in its own transaction: one lane item per player, registered after the commit', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        const presentedTicket = await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });
        const before = sql.getExecutorCounters?.().statements ?? 0;

        const response = await requestUpgrade(fixture, 'player-ticket');
        const statements = (sql.getExecutorCounters?.().statements ?? 0) - before;

        assert.equal(response.status, 101);
        assert.deepEqual(await readQueuedRows(sql), [{ type: 'CLIENT_AUTHORISED_WS_CONNECT', status: 'COMPLETED' }]);
        assert.deepEqual(await fixture.sessions.readWebSocketTicketByDigestEntry(presentedTicket.ticketDigest), {
            value: undefined,
            expiredEntry: undefined
        });
        // Until the client completes the handshake, the connect's own outbox rows wait for this socket.
        assert.equal(fixture.socketServer.expectedConnections.isAwaiting(SESSION.sessionId), true);
        openUpgradedSocket(fixture);
        const encoded = fixture.socketServer.encode({ route: { topicId: 'room.reaches-player' } });
        fixture.socketServer.sendEncoded(SESSION.sessionId, encoded);
        assert.deepEqual(fixture.upgradedSockets[0]?.sent, [encoded.text]);
        assert.equal(fixture.socketServer.expectedConnections.isAwaiting(SESSION.sessionId), false);
        assert.deepEqual(await readActiveSessionIds(fixture), [SESSION.sessionId]);
        // The separate ticket-consume lane item cost 46 statements together with the connect (D269 baseline).
        assert.ok(statements < 46, `the connect issued ${statements} statements`);
        console.info(`WebSocket connect statements per player: ${statements}`);
        releaseRegisteredFacts(fixture);
    });
});

test('an upgrade whose process no longer holds its liveness lease is answered 409, upgrades nothing and spends its ticket', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql, () => undefined, 1);
        const presentedTicket = await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });
        await new Promise((resolve) => setTimeout(resolve, 20));

        const response = await requestUpgrade(fixture, 'player-ticket');

        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: 'WebSocket generation is no longer active' });
        assert.deepEqual(fixture.upgradedSockets, []);
        assert.deepEqual(await readQueuedRows(sql), [{ type: 'CLIENT_AUTHORISED_WS_CONNECT', status: 'COMPLETED' }]);
        assert.deepEqual(await fixture.sessions.readWebSocketTicketByDigestEntry(presentedTicket.ticketDigest), {
            value: undefined,
            expiredEntry: undefined
        });
        assert.deepEqual(await readActiveSessionIds(fixture), []);
    });
});

test('an upgrade with a ticket issued again over its own expired request is answered 409 beside a later connection', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        assert.equal((await requestUpgrade(fixture, await issueTicket(fixture, 'ticket-request-r'))).status, 101);
        assert.equal((await requestUpgrade(fixture, await issueTicket(fixture, 'ticket-request-s'))).status, 101);
        openUpgradedSocket(fixture);
        const current = fixture.socketServer.connections.get(SESSION.sessionId);
        await expireFinishedCommand(sql, 'ticket-request-r');
        const reissued = await issueTicket(fixture, 'ticket-request-r');

        const refused = await requestUpgrade(fixture, reissued);

        // The accepted limit: until the sweep removes the expired row, the request keeps the number of its first life.
        assert.equal(refused.status, 409);
        assert.deepEqual(await refused.json(), { error: 'WebSocket generation is no longer active' });
        assert.equal(fixture.upgradedSockets.length, 2);
        assert.equal(fixture.socketServer.connections.get(SESSION.sessionId), current);
        assert.equal((await requestUpgrade(fixture, reissued)).status, 401);

        assert.equal((await requestUpgrade(fixture, await issueTicket(fixture, 'ticket-request-t'))).status, 101);
        assert.equal(fixture.upgradedSockets.length, 3);
        releaseRegisteredFacts(fixture);
    });
});

test('of two connects that commit in ticket order, the older one whose socket opens last is closed as replaced', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        startCloseLifecycle(fixture);
        const olderTicket = await issueTicket(fixture, 'ticket-older');
        const newerTicket = await issueTicket(fixture, 'ticket-newer');
        assert.equal((await requestUpgrade(fixture, olderTicket)).status, 101);
        assert.equal((await requestUpgrade(fixture, newerTicket)).status, 101);
        openUpgradedSocket(fixture, 1);
        const newer = fixture.socketServer.connections.get(SESSION.sessionId);
        assert.ok(newer);

        openUpgradedSocket(fixture, 0);

        assert.equal(fixture.socketServer.connections.get(SESSION.sessionId), newer);
        const encoded = fixture.socketServer.encode({ route: { topicId: 'room.reaches-newer' } });
        fixture.socketServer.sendEncoded(SESSION.sessionId, encoded);
        assert.deepEqual(fixture.upgradedSockets.map((socket) => socket.sent), [[], [encoded.text]]);
        assert.equal(fixture.upgradedSockets[1]?.closedWith, undefined);
        assert.deepEqual(fixture.upgradedSockets[0]?.closedWith, { code: 1000, reason: 'connection-replaced' });
        assert.equal((await readHeldGenerationIds(sql)).length, 2);

        deliverServerClose(fixture, 0);

        const queued = await drainUntilQueued(fixture, 5);
        assert.deepEqual(queued.at(-1), { type: 'CLIENT_AUTHORISED_WS_DISCONNECT', status: 'COMPLETED' });
        assert.deepEqual(await readHeldGenerationIds(sql), [newer.generationId]);
        assert.deepEqual(await readActiveSessionIds(fixture), [SESSION.sessionId]);
        assert.equal(fixture.socketServer.connections.get(SESSION.sessionId), newer);
        assert.equal(fixture.socketServer.expectedConnections.hasExpectations(), false);
        releaseRegisteredFacts(fixture);
    });
});

test('a WebSocket connect is admitted under the trace of its upgrade request', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });

        assert.equal((await requestUpgrade(fixture, 'player-ticket')).status, 101);

        const rows = await sql<{ traceId: string; }[]>`
            select ri_resource::jsonb #>> '{id,traceId}' as "traceId" from resource_inbox where ri_type_id = 'APP_INBOX'
        `;
        assert.deepEqual(rows, [{ traceId: UPGRADE_TRACE_ID }]);
        releaseRegisteredFacts(fixture);
    });
});

test('a garbage, expired or foreign ticket for a known session is answered 401 without touching its lane', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        await fixture.sessions.putSession({ ...SESSION, clientId: 'other-player', sessionId: 'other-session' });
        await fixture.sessions.putWebSocketTicket({
            ticket: 'foreign-ticket',
            sessionId: 'other-session',
            clientId: 'other-player',
            issuedAtEpochMs: Date.now() - 1,
            expiresAtEpochMs: FUTURE_MS,
            generationVersion: 1
        });
        await fixture.sessions.putWebSocketTicket({
            ticket: 'expired-ticket',
            sessionId: SESSION.sessionId,
            clientId: SESSION.clientId,
            issuedAtEpochMs: Date.now() - 2_000,
            expiresAtEpochMs: Date.now() - 1_000,
            generationVersion: 2
        });

        for (const ticket of ['garbage-ticket', 'foreign-ticket', 'expired-ticket']) {
            const response = await requestUpgrade(fixture, ticket);
            assert.equal(response.status, 401, ticket);
            assert.deepEqual(await response.json(), { error: 'Unauthorized: Invalid or expired websocket auth ticket' });
        }

        assert.deepEqual(await readQueuedRows(sql), []);
        assert.equal(fixture.upgradedSockets.length, 0);
        assert.equal(fixture.socketServer.expectedConnections.isAwaiting(SESSION.sessionId), false);
    });
});

test('an upgrade with a ticket row that carries no generation version is answered 500 and enqueues nothing, until the row expires', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });
        await sql`update runtime_state_store set store_value = (store_value::jsonb - 'generationVersion')::text
                  where store_namespace = ${WS_AUTH_TICKETS_NAMESPACE}`;

        assert.equal((await requestUpgrade(fixture, 'player-ticket')).status, 500);
        assert.equal((await requestUpgrade(fixture, 'player-ticket')).status, 500);
        await sql`update runtime_state_store set expire_at_ts = now() - interval '1 second'
                  where store_namespace = ${WS_AUTH_TICKETS_NAMESPACE}`;
        assert.equal((await requestUpgrade(fixture, 'player-ticket')).status, 401);

        assert.deepEqual(await readQueuedRows(sql), []);
        assert.equal(fixture.upgradedSockets.length, 0);
    });
});

test('a replayed WebSocket ticket is answered 401 and never upgrades or displaces the live socket', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });
        const live = await requestUpgrade(fixture, 'player-ticket');
        assert.equal(live.status, 101);
        openUpgradedSocket(fixture);
        const liveConnection = fixture.socketServer.connections.get(SESSION.sessionId);

        const replay = await requestUpgrade(fixture, 'player-ticket');

        assert.equal(replay.status, 401);
        assert.deepEqual(await replay.json(), { error: 'Unauthorized: Invalid or expired websocket auth ticket' });
        assert.equal(fixture.upgradedSockets.length, 1);
        assert.equal(fixture.socketServer.connections.get(SESSION.sessionId), liveConnection);
        assert.equal(fixture.upgradedSockets[0]?.closedWith, undefined);
        assert.equal(fixture.socketServer.expectedConnections.isAwaiting(SESSION.sessionId), false);
        // The consumed ticket is refused at the route: the replay costs the session's lane nothing.
        assert.deepEqual(await readQueuedRows(sql), [{ type: 'CLIENT_AUTHORISED_WS_CONNECT', status: 'COMPLETED' }]);
        assert.deepEqual(await readActiveSessionIds(fixture), [SESSION.sessionId]);
        releaseRegisteredFacts(fixture);
    });
});

test('two upgrades racing on one ticket: the conditional delete admits exactly one', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });

        const statuses = (await Promise.all([
            requestUpgrade(fixture, 'player-ticket'),
            requestUpgrade(fixture, 'player-ticket')
        ])).map((response) => response.status).toSorted();

        assert.deepEqual(statuses, [101, 401]);
        assert.equal(fixture.upgradedSockets.length, 1);
        releaseRegisteredFacts(fixture);
    });
});

test('a connect whose ticket was spent after its read conflicts on the guarded delete and its retry is rejected', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const sessions = new AuthSessionRepository(harness.runtime);
        const presentedTicket = await putAuthorisedWsTestTicket(sessions, { session: harness.authority, ticket: 'shared-ticket', generationVersion: 1 });
        const connectInScope = (applicationId: string, generationId: string) =>
            harness.client.writeAuthorisedWsClientConnect({
                authSession: harness.authority,
                generationId,
                ...presentedTicket,
                holderId: TEST_WS_CONNECTION_HOLDER_ID,
                traceId: 'trace-pglite-ws-ticket-connect',
                input: { applicationId, workspaceId: 'default', connectedAtEpochMs: Date.now() }
            });
        // Different scopes are different lanes: the stale connect holds its ticket read while the other spends it.
        const pause = pauseNextAuthorisedWsConnectRead(harness.clientState);
        const stale = connectInScope('scope-stale', 'generation-stale');
        const staleKey = await waitForQueuedConnectKey(harness.reader, sql, 'generation-stale');
        const staleAttempt = harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createApiV1TestQueueResilience());
        await pause.reached;
        const winner = connectInScope('scope-winner', 'generation-winner');
        await waitForQueuedConnectKey(harness.secondReader, sql, 'generation-winner');
        await harness.secondReader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createApiV1TestQueueResilience());
        pause.resume();
        await staleAttempt;
        await completePGliteAppInboxRetry(sql, harness.reader, staleKey);

        const conflicted = await harness.reader.inbox.getItem(staleKey);
        // Attempt one read the live ticket and lost the guarded delete; attempt two read it spent.
        assert.deepEqual([conflicted?.status, conflicted?.dequeueAudit.attempts], ['COMPLETED', 2]);

        assert.equal((await winner).right?.status, 'ok');
        assert.equal((await stale).right?.status, 'ticket-rejected');
    });
});

async function waitForQueuedConnectKey(reader: InboxQueueReader, sql: PGliteSql, generationId: string) {
    return await waitFor(`the queued ${generationId} connect`, async () => {
        const [row] = await sql<{ topic: string; resource: string; context: string; }[]>`
            select ri_topic_id as topic, ri_resource_id as resource, fk_ext_bank_id as context from resource_inbox
            where ri_type_id = 'APP_INBOX' and ri_resource like ${`%${generationId}%`}
        `;
        if (row !== undefined) {
            const key = { topicId: row.topic, resourceId: row.resource, contextId: row.context };
            assert.ok(await reader.inbox.getItem(key));
            return key;
        }
        return undefined;
    });
}

test('a connect that commits after shutdown began is refused before the upgrade and closes its generation', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql);
        await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });
        fixture.socketServer.stopAcceptingConnections(1001, 'server-shutting-down');

        assert.equal((await requestUpgrade(fixture, 'player-ticket')).status, 500);
        assert.equal(fixture.upgradedSockets.length, 0);
        assert.equal(fixture.socketServer.expectedConnections.isAwaiting(SESSION.sessionId), false);
        assert.deepEqual(await readQueuedRows(sql), [
            { type: 'CLIENT_AUTHORISED_WS_CONNECT', status: 'COMPLETED' },
            { type: 'CLIENT_AUTHORISED_WS_DISCONNECT', status: 'NEW' }
        ]);
    });
});

test('an upgrade that fails after its connect committed closes that generation behind it', async () => {
    await withPGliteSql(async (sql) => {
        const fixture = await createWsConnectFixture(sql, () => {
            throw new TypeError('client went away before the upgrade');
        });
        await putAuthorisedWsTestTicket(fixture.sessions, { session: SESSION, ticket: 'player-ticket', generationVersion: 1 });

        assert.equal((await requestUpgrade(fixture, 'player-ticket')).status, 500);
        assert.equal(fixture.socketServer.connections.has(SESSION.sessionId), false);
        assert.equal(fixture.socketServer.expectedConnections.isAwaiting(SESSION.sessionId), false);
        assert.deepEqual(await readQueuedRows(sql), [
            { type: 'CLIENT_AUTHORISED_WS_CONNECT', status: 'COMPLETED' },
            { type: 'CLIENT_AUTHORISED_WS_DISCONNECT', status: 'NEW' }
        ]);

        await fixture.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createApiV1TestQueueResilience());
        assert.deepEqual((await readQueuedRows(sql)).map((row) => row.status), ['COMPLETED', 'COMPLETED']);
        assert.deepEqual(await readActiveSessionIds(fixture), []);
    });
});
