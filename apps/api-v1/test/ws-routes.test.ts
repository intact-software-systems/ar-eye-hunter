import { spyOn, test } from 'bun:test';
import { upgradeWebSocket, websocket } from 'hono/bun';
import type { WSEvents } from 'hono/ws';
import assert from 'node:assert/strict';

import { AppInboxCommandTooLargeError } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { toUnexpectedAppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import {
    toAuthorisedWsClientConnection,
    type ToAuthorisedWsClientConnectEnqueueInput
} from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import type { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import type { SessionRouteWireNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import { SESSION_ROUTE_RETENTION_MS, type SessionRouteView } from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';
import { toResourceEntryWithKey } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { TestWebSocket } from '../../../packages/tests/shared/websocket/test-web-socket.ts';
import { registerWsRoutes, toAuthorisedWsClientInput, type RegisterWsRoutesInput } from '../src/routes/ws-routes.ts';
import {
    hasAuthorisedWsCloseFacts,
    readAuthorisedWsConnectionEligibility,
    releaseAuthorisedWsCloseFacts
} from '../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { createActiveClientSession, createClientSnapshot } from './client-state/client-state-route-test-runtime.ts';
import { createTestSessionRouteHandover } from './create-test-session-route-handover.ts';
import { PGliteTestSocket } from './db/pglite-test-socket.ts';
import { createTracedApiTestApp } from './services/create-traced-api-test-app.ts';

const HOLDER_ID = '00000000-0000-4000-8000-0000000000a1';

test('websocket route forwards scoped state parameters to authorised connect', () => {
    const input = toAuthorisedWsClientInput(
        new URL(
            'https://api.example.test/api/ws/session-1?ticket=ticket-1&applicationId=ar-eye-hunter&workspaceId=default'
        ),
        'Browser',
        123
    );

    assert.deepEqual(input, {
        applicationId: 'ar-eye-hunter',
        workspaceId: 'default',
        userAgent: 'Browser',
        connectedAtEpochMs: 123
    });
});

test('websocket connection generation is stable per context and fresh per upgrade', () => {
    const socket = new PGliteTestSocket();
    const server = new JsonWebSocketServer();
    const first = server.createConnectionContext({ id: 'session-1', socket });
    const second = server.createConnectionContext({ id: 'session-1', socket });

    assert.match(first.generationId, /^[a-f0-9-]{36}$/u);
    assert.equal(first.socket, socket);
    assert.notEqual(first.generationId, second.generationId);
    assert.equal(
        server.createConnectionContext({ id: 'session-1', socket, generationId: 'fixed-generation' })
            .generationId,
        'fixed-generation'
    );
});

test('websocket server captures a strictly monotonic generation start fact once per upgrade', () => {
    const socket = new PGliteTestSocket();
    const server = new JsonWebSocketServer();
    const first = server.createConnectionContext(
        { id: 'session-1', socket, generationId: 'generation-a', observedAtEpochMs: 100 }
    );
    const tiedClock = server.createConnectionContext(
        { id: 'session-2', socket, generationId: 'generation-b', observedAtEpochMs: 100 }
    );
    const regressedClock = server.createConnectionContext(
        { id: 'session-3', socket, generationId: 'generation-c', observedAtEpochMs: 99 }
    );

    assert.equal(first.generationStartedAtEpochMs, 100);
    assert.equal(tiedClock.generationStartedAtEpochMs, 101);
    assert.equal(regressedClock.generationStartedAtEpochMs, 102);
});

test('websocket route names its own process as the holder of the connect it enqueues', async () => {
    const enqueued: ToAuthorisedWsClientConnectEnqueueInput[] = [];
    const app = createInactiveConnectRouteApp(enqueued, Promise.resolve());

    const response = await app.request('http://localhost/api/ws/session-1?ticket=ticket-1', {
        headers: { upgrade: 'websocket' }
    });

    assert.equal(response.status, 409);
    assert.deepEqual(enqueued.map((input) => input.holderId), [HOLDER_ID]);
});

test('websocket route enqueues no connect before its process holds its liveness lease', async () => {
    const enqueued: ToAuthorisedWsClientConnectEnqueueInput[] = [];
    let ready = (): void => undefined;
    const readiness = new Promise<void>((resolve) => {
        ready = resolve;
    });
    const app = createInactiveConnectRouteApp(enqueued, readiness);

    const response = app.request('http://localhost/api/ws/session-1?ticket=ticket-1', {
        headers: { upgrade: 'websocket' }
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const enqueuedBeforeReadiness = enqueued.length;
    ready();

    assert.equal(enqueuedBeforeReadiness, 0);
    assert.equal((await response).status, 409);
    assert.equal(enqueued.length, 1);
});

test('websocket route keeps the generation version its written connect gave the socket', async () => {
    const route = createWrittenConnectRouteApp((connect) => connect.generationId, 41);

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', {
        headers: { upgrade: 'websocket' }
    });

    const connection = toAuthorisedWsClientConnection(route.enqueued[0]!);
    const context = new ConnectionContext({
        id: 'session-1',
        socket: new PGliteTestSocket(),
        generationId: connection.generationId,
        generationStartedAtEpochMs: connection.generationStartedAtEpochMs
    });
    try {
        assert.equal(response.status, 101);
        assert.equal(readAuthorisedWsConnectionEligibility(context)?.generationVersion, 41);
        assert.deepEqual(route.ends, []);
    }
    finally {
        releaseAuthorisedWsCloseFacts({
            sessionId: 'session-1',
            generationId: connection.generationId,
            generationStartedAtEpochMs: connection.generationStartedAtEpochMs,
            disconnectedAtEpochMs: connection.generationStartedAtEpochMs,
            reason: 'test'
        });
    }
});

test('websocket route registers no socket for a written connect whose result names another generation active', async () => {
    const route = createWrittenConnectRouteApp(() => 'generation-newer', 42);

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', {
        headers: { upgrade: 'websocket' }
    });

    const connection = toAuthorisedWsClientConnection(route.enqueued[0]!);
    assert.equal(response.status, 503);
    assert.equal(route.upgrades.length, 0);
    assert.deepEqual(route.ends, [{
        generationId: connection.generationId,
        reason: 'websocket-connect-failed',
        ticketDigest: route.enqueued[0]!.ticketDigest,
        ticketIssuedAtEpochMs: 1
    }]);
    assert.equal(
        hasAuthorisedWsCloseFacts({
            sessionId: 'session-1',
            generationId: connection.generationId,
            generationStartedAtEpochMs: connection.generationStartedAtEpochMs,
            disconnectedAtEpochMs: connection.generationStartedAtEpochMs,
            reason: 'test'
        }),
        false
    );
});

test.each<[outcome: string, writeConnect: () => ConnectOutcome]>([
    ['a failure', () => Either.ofLeft(toUnexpectedAppInboxFailure())],
    ['an error before its result', () => {
        throw new Error('the connect result could not be read');
    }]
])('websocket route abandons a connect that ends in %s, by its ticket', async (_outcome, writeConnect) => {
    const route = createConnectRouteApp({ writeConnect, upgrade: async () => new Response(null) });

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    const connect = route.enqueued[0]!;
    assert.ok(response.status >= 500);
    assert.equal(route.upgrades.length, 0);
    assert.deepEqual(route.ends, [{
        generationId: connect.generationId,
        reason: 'websocket-connect-failed',
        ticketDigest: connect.ticketDigest,
        ticketIssuedAtEpochMs: connect.ticketIssuedAtEpochMs
    }]);
    assert.equal(route.socketServer.expectedConnections.hasExpectations(), false);
});

test('websocket route answers a connect too large for the queue with 400 and upgrades nothing', async () => {
    const route = createConnectRouteApp({
        writeConnect: () => {
            throw new AppInboxCommandTooLargeError('the payload limit');
        },
        upgrade: async () => new Response(null)
    });

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    assert.equal(response.status, 400);
    assert.equal(route.upgrades.length, 0);
    assert.equal(route.socketServer.expectedConnections.hasExpectations(), false);
});

test.each<[outcome: 'inactive' | 'ticket-rejected', status: number]>([
    ['inactive', 409],
    ['ticket-rejected', 401]
])('websocket route stops expecting the socket of a connect answered %s, and ends no generation', async (outcome, status) => {
    const route = createConnectRouteApp({
        writeConnect: ({ authSession, generationId }) => Either.ofRight({ status: outcome, sessionId: authSession.sessionId, generationId }),
        upgrade: async () => new Response(null)
    });

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    assert.equal(response.status, status);
    assert.deepEqual(route.ends, []);
    assert.equal(route.socketServer.expectedConnections.hasExpectations(), false);
});

test.each<[command: string, writeConnect: ConnectRouteInput['writeConnect']]>([
    ['connect abandon', () => Either.ofLeft(toUnexpectedAppInboxFailure())],
    ['disconnect', (connect, socketServer) => {
        socketServer.stopAcceptingConnections(1001, 'server-shutting-down');
        return toWrittenConnect(connect);
    }]
])('websocket route names the %s it could not enqueue', async (command, writeConnect) => {
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    try {
        const route = createConnectRouteApp({ writeConnect, upgrade: async () => new Response(null), refusesEnds: true });

        await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

        assert.deepEqual(errors.mock.calls.map(([message]) => message), [`WebSocket generation ${command} could not be enqueued`]);
    }
    finally {
        errors.mockRestore();
    }
});

test.each<[reason: string, arrange: (socketServer: JsonWebSocketServer, client: AbortController) => void]>([
    ['websocket-upgrade-abandoned', (_socketServer, client) => client.abort()],
    ['server-shutting-down', (socketServer) => socketServer.stopAcceptingConnections(1001, 'server-shutting-down')],
    ['websocket-upgrade-failed', () => {}]
])('websocket route disconnects the generation of a committed connect it does not upgrade: %s', async (reason, arrange) => {
    const client = new AbortController();
    const route = createConnectRouteApp({
        writeConnect: (connect, socketServer) => {
            arrange(socketServer, client);
            return toWrittenConnect(connect);
        },
        upgrade: async () => {
            throw new TypeError('the client went away');
        }
    });

    const response = await route.app.request(
        new Request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' }, signal: client.signal })
    );

    assert.equal(response.status, 500);
    assert.deepEqual(route.ends, [{ generationId: route.enqueued[0]!.generationId, reason, ticketDigest: null, ticketIssuedAtEpochMs: null }]);
});

test('a written connect that a newer connection of its session overtook is answered 409, and its generation is disconnected', async () => {
    const olderWritten = Promise.withResolvers<void>();
    const route = createConnectRouteApp({
        writeConnect: async (connect) => {
            const isOlder = connect.input?.applicationId === 'older';
            if (isOlder) {
                await olderWritten.promise;
            }
            const active = {
                ...createActiveClientSession('session-1', connect.generationId),
                generationVersion: isOlder ? 41 : 42
            };
            return Either.ofRight({
                status: 'ok',
                result: { snapshot: { ...createClientSnapshot('player'), activeSessions: [active] }, event: null }
            });
        },
        upgrade: upgradeWebSocket
    });
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: route.app.fetch, websocket });
    const toUrl = (scheme: string, tab: string) => `${scheme}://127.0.0.1:${server.port}/api/ws/session-1?ticket=ticket-${tab}&applicationId=${tab}`;
    const older = fetch(toUrl('http', 'older'), { headers: { upgrade: 'websocket' } });
    const newer = new WebSocket(toUrl('ws', 'newer'));
    try {
        await new Promise((resolve, reject) => {
            newer.onopen = resolve;
            newer.onerror = reject;
        });
        const registered = route.socketServer.connections.get('session-1');

        olderWritten.resolve();
        const refused = await older;

        assert.equal(refused.status, 409);
        assert.deepEqual(await refused.json(), { error: 'WebSocket generation is no longer active' });
        assert.equal(route.socketServer.connections.get('session-1'), registered);
        assert.equal(newer.readyState, WebSocket.OPEN);
        assert.equal(route.socketServer.expectedConnections.hasExpectations(), false);
        const overtaken = route.enqueued.find((connect) => connect.input?.applicationId === 'older')!;
        assert.deepEqual(route.ends, [{
            generationId: overtaken.generationId,
            reason: 'connection-replaced',
            ticketDigest: null,
            ticketIssuedAtEpochMs: null
        }]);
    }
    finally {
        const { id, generationId, generationStartedAtEpochMs } = route.socketServer.connections.get('session-1')!;
        releaseAuthorisedWsCloseFacts({
            sessionId: id,
            generationId,
            generationStartedAtEpochMs,
            disconnectedAtEpochMs: generationStartedAtEpochMs,
            reason: 'test'
        });
        newer.close();
        await server.stop(true);
    }
});

const OTHER_HOLDER_ID = '00000000-0000-4000-8000-0000000000b2';

test('a written connect claims its session from the process that still holds an older socket, once its own is open', async () => {
    const other = createOtherProcess(async () => [OTHER_HOLDER_ID]);
    const publishedAtUpgrade: number[] = [];
    const route = createConnectRouteApp({
        writeConnect: toWrittenConnect,
        upgrade: async () => {
            publishedAtUpgrade.push(other.published.length);
            return new Response(null);
        },
        cluster: other.cluster
    });

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    assert.equal(response.status, 101);
    assert.deepEqual(publishedAtUpgrade, [0]);
    assert.deepEqual(other.published, [{
        kind: 'session-route-claim',
        version: 1,
        channel: 'ws-session-route',
        sessionId: 'session-1',
        generationVersion: 1,
        isOpen: true,
        awaitedHolderIds: [OTHER_HOLDER_ID]
    }]);
});

test.each<[failure: string, error: Error, status: number]>([
    ['the read fails', new Error('the read failed'), 500],
    ['the database cannot be reached', Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' }), 503]
])('a written connect whose predecessors stay unread because %s upgrades nothing, claims nothing and is disconnected', async (_failure, error, status) => {
    const other = createOtherProcess(() => Promise.reject(error));
    const route = createConnectRouteApp({
        writeConnect: toWrittenConnect,
        upgrade: () => Promise.reject(new Error('A connect with unread predecessors must not upgrade')),
        cluster: other.cluster
    });
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    try {
        const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

        assert.equal(response.status, status);
        assert.deepEqual(route.upgrades, []);
        assert.deepEqual(other.published, []);
        assert.deepEqual(route.ends.map((end) => end.reason), ['websocket-predecessors-unread']);
        assert.equal(route.socketServer.expectedConnections.hasExpectations(), false);
        assert.equal(errors.mock.calls.length, 1);
    }
    finally {
        errors.mockRestore();
    }
});

test('a written connect claimed by a newer connection elsewhere before it registered is answered 409', async () => {
    const other = createOtherProcess(async (notify) => {
        notify({
            kind: 'session-route-claim',
            version: 1,
            channel: 'ws-session-route',
            sessionId: 'session-1',
            generationVersion: 1_000,
            isOpen: true,
            awaitedHolderIds: []
        });
        return [OTHER_HOLDER_ID];
    });
    const route = createConnectRouteApp({
        writeConnect: toWrittenConnect,
        upgrade: () => Promise.reject(new Error('A superseded connect must not upgrade')),
        cluster: other.cluster
    });

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    assert.equal(response.status, 409);
    assert.deepEqual(route.upgrades, []);
    assert.deepEqual(route.ends.map((end) => end.reason), ['connection-replaced']);
});

test.each<[outcome: string, opens: boolean, close: TestWebSocket.CloseDescription]>([
    ['opens', true, { code: 1000, reason: 'connection-replaced' }],
    ['fails to open', false, { code: 1012, reason: 'replacement-not-open' }]
])('a connect superseded by a newer one still reading its predecessors leaves the older socket to it, which %s', async (_outcome, opens, close) => {
    const newerReading = Promise.withResolvers<void>();
    const newerRead = Promise.withResolvers<void>();
    let reads = 0;
    const other = createOtherProcess(async () => {
        reads += 1;
        if (reads === 1) {
            newerReading.resolve();
            await newerRead.promise;
        }
        return [];
    });
    const route = createConnectRouteApp({
        writeConnect: (connect) => {
            const generationVersion = connect.input?.applicationId === 'newer' ? 3 : 2;
            const active = { ...createActiveClientSession('session-1', connect.generationId), generationVersion };
            return Either.ofRight({
                status: 'ok',
                result: { snapshot: { ...createClientSnapshot('player'), activeSessions: [active] }, event: null }
            });
        },
        upgrade: (context, events) => opens ? upgradeWebSocket(context, events) : Promise.reject(new TypeError('the upgrade failed')),
        cluster: other.cluster
    });
    const oldest = new TestWebSocket('ws://oldest');
    oldest.open();
    route.socketServer.registerConnection(new ConnectionContext({ id: 'session-1', socket: oldest }), 0);
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: route.app.fetch, websocket });
    const toUrl = (scheme: string, tab: string) => `${scheme}://127.0.0.1:${server.port}/api/ws/session-1?ticket=ticket-${tab}&applicationId=${tab}`;
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    const newer = opens ? new WebSocket(toUrl('ws', 'newer')) : undefined;
    const newerRefused = opens ? undefined : fetch(toUrl('http', 'newer'), { headers: { upgrade: 'websocket' } });
    try {
        await newerReading.promise;
        const superseded = await fetch(toUrl('http', 'older'), { headers: { upgrade: 'websocket' } });

        assert.equal(superseded.status, 409);
        assert.equal(oldest.closedWith, undefined);

        newerRead.resolve();
        await (newer
            ? new Promise((resolve, reject) => {
                newer.onopen = resolve;
                newer.onerror = reject;
            })
            : newerRefused);

        assert.deepEqual(oldest.closedWith, close);
    }
    finally {
        errors.mockRestore();
        newer?.close();
        await server.stop(true);
    }
});

test.each<[reason: string, abortsFirst: boolean]>([
    ['websocket-upgrade-failed', false],
    ['websocket-upgrade-abandoned', true]
])('a committed connect that gets no socket closes the older one here and goes on claiming the one elsewhere: %s', async (reason, abortsFirst) => {
    const other = createOtherProcess(async () => [OTHER_HOLDER_ID]);
    const client = new AbortController();
    const older = new TestWebSocket('ws://older');
    older.open();
    const route = createConnectRouteApp({
        writeConnect: (connect, socketServer) => {
            socketServer.registerConnection(new ConnectionContext({ id: 'session-1', socket: older }), 0);
            if (abortsFirst) {
                client.abort();
            }
            return toWrittenConnect(connect);
        },
        upgrade: () => Promise.reject(new TypeError('client went away before the upgrade')),
        cluster: other.cluster
    });

    const response = await route.app.request(
        new Request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' }, signal: client.signal })
    );

    assert.equal(response.status, 500);
    assert.deepEqual(route.ends.map((end) => end.reason), [reason]);
    assert.deepEqual(older.closedWith, { code: 1012, reason: 'replacement-not-open' });
    assert.deepEqual(route.view.getUnansweredClaims().map((claim) => [claim.isOpen, claim.awaitedHolderIds]), [[false, [OTHER_HOLDER_ID]]]);
    assert.deepEqual(other.published, []);
});

test('a written connect whose process no longer holds its lease registers no socket and is disconnected', async () => {
    const other = createOtherProcess(async () => [OTHER_HOLDER_ID]);
    const route = createConnectRouteApp({
        writeConnect: toWrittenConnect,
        upgrade: () => Promise.reject(new Error('A process without its lease must not upgrade')),
        cluster: other.cluster,
        isOwnLeaseValid: () => false
    });

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    assert.equal(response.status, 500);
    assert.deepEqual(route.upgrades, []);
    assert.deepEqual(route.ends.map((end) => end.reason), ['server-lease-lapsed']);
});

test.each<[reason: string, readHolderIds: () => Promise<readonly string[]>, isOwnLeaseValid: boolean]>([
    ['websocket-predecessors-unread', () => Promise.reject(new Error('the database is away')), true],
    ['server-lease-lapsed', async () => [], false]
])('a committed connect refused before its socket sends the browser of the older one here back: %s', async (reason, readHolderIds, isOwnLeaseValid) => {
    const older = new TestWebSocket('ws://older');
    older.open();
    const route = createConnectRouteApp({
        writeConnect: (connect, socketServer) => {
            socketServer.registerConnection(new ConnectionContext({ id: 'session-1', socket: older }), 0);
            return toWrittenConnect(connect);
        },
        upgrade: () => Promise.reject(new Error('A refused connect must not upgrade')),
        cluster: createOtherProcess(readHolderIds).cluster,
        isOwnLeaseValid: () => isOwnLeaseValid
    });
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    try {
        await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

        assert.deepEqual(route.ends.map((end) => end.reason), [reason]);
        assert.deepEqual(older.closedWith, { code: 1012, reason: 'replacement-not-open' });
    }
    finally {
        errors.mockRestore();
    }
});

test('a written connect that took longer than the retention is answered 409 and disconnected', async () => {
    let elapsedMs = 0;
    const now = performance.now.bind(performance);
    const clock = spyOn(performance, 'now').mockImplementation(() => now() + elapsedMs);
    try {
        const route = createConnectRouteApp({
            writeConnect: (connect) => {
                elapsedMs = SESSION_ROUTE_RETENTION_MS;
                return toWrittenConnect(connect);
            },
            upgrade: () => Promise.reject(new Error('A connect that is too late must not upgrade'))
        });

        const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

        assert.equal(response.status, 409);
        assert.deepEqual(route.upgrades, []);
        assert.deepEqual(route.ends.map((end) => end.reason), ['websocket-connect-too-late']);
    }
    finally {
        clock.mockRestore();
    }
});

test('the socket registers inside the upgrade call, so no claim can arrive between the two', async () => {
    const registeredWithinCall: boolean[] = [];
    const route = createConnectRouteApp({
        writeConnect: toWrittenConnect,
        upgrade: (context, events, { socketServer }) => {
            const upgrading = upgradeWebSocket(context, events);
            registeredWithinCall.push(socketServer.connections.has('session-1'));
            return upgrading;
        }
    });
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: route.app.fetch, websocket });
    const client = new WebSocket(`ws://127.0.0.1:${server.port}/api/ws/session-1?ticket=ticket-1`);
    try {
        await new Promise((resolve, reject) => {
            client.onopen = resolve;
            client.onerror = reject;
        });

        assert.deepEqual(registeredWithinCall, [true]);
    }
    finally {
        client.close();
        await server.stop(true);
    }
});

test('a socket is known as it opens, so a row held for it finds its connection', async () => {
    const known: (number | undefined)[] = [];
    const route = createConnectRouteApp({
        writeConnect: (connect, socketServer) => {
            socketServer.expectedConnections.hold('session-1', {
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
                isRefused: () => false,
                send: () => {
                    const connection = socketServer.connections.get('session-1');
                    known.push(connection && readAuthorisedWsConnectionEligibility(connection)?.generationVersion);
                }
            });
            return toWrittenConnect(connect);
        },
        upgrade: upgradeWebSocket
    });
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: route.app.fetch, websocket });
    const client = new WebSocket(`ws://127.0.0.1:${server.port}/api/ws/session-1?ticket=ticket-1`);
    try {
        await new Promise((resolve, reject) => {
            client.onopen = resolve;
            client.onerror = reject;
        });
        assert.deepEqual(known, [1]);
        assert.deepEqual(route.ends, []);
    }
    finally {
        const connection = route.socketServer.connections.get('session-1');
        client.close();
        await server.stop(true);
        if (connection !== undefined) {
            releaseAuthorisedWsCloseFacts({
                sessionId: connection.id,
                generationId: connection.generationId,
                generationStartedAtEpochMs: connection.generationStartedAtEpochMs,
                disconnectedAtEpochMs: connection.generationStartedAtEpochMs,
                reason: 'test'
            });
        }
    }
});

test('a socket whose upgrade failed leaves no facts behind', async () => {
    const route = createConnectRouteApp({
        writeConnect: toWrittenConnect,
        upgrade: async () => {
            throw new TypeError('client went away before the upgrade');
        }
    });

    const response = await route.app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    const { generationId, generationStartedAtEpochMs } = toAuthorisedWsClientConnection(route.enqueued[0]!);
    assert.equal(response.status, 500);
    assert.equal(
        hasAuthorisedWsCloseFacts({
            sessionId: 'session-1',
            generationId,
            generationStartedAtEpochMs,
            disconnectedAtEpochMs: generationStartedAtEpochMs,
            reason: 'test'
        }),
        false
    );
});

interface GenerationEnd {
    readonly generationId: string;
    readonly reason: string;
    readonly ticketDigest: string | null;
    readonly ticketIssuedAtEpochMs: number | null;
}

type ConnectOutcome = Awaited<ReturnType<AppClientInboxService['writeAuthorisedWsClientConnect']>>;

interface WrittenConnectRoute {
    readonly view: SessionRouteView;
    readonly socketServer: JsonWebSocketServer;
    readonly app: ReturnType<typeof createTracedApiTestApp>;
    readonly enqueued: ToAuthorisedWsClientConnectEnqueueInput[];
    readonly upgrades: WSEvents<ConnectionContext.Socket>[];
    /** Every end the route enqueued for a generation, in order; an abandon names its connect's ticket too. */
    readonly ends: GenerationEnd[];
}

/** A route whose connects all come back written, naming the generation `toActiveGenerationId` picks as active. */
function createWrittenConnectRouteApp(
    toActiveGenerationId: (connect: ToAuthorisedWsClientConnectEnqueueInput) => string,
    generationVersion: number
): WrittenConnectRoute {
    return createConnectRouteApp({
        writeConnect: (input) => {
            const active = { ...createActiveClientSession('session-1', toActiveGenerationId(input)), generationVersion };
            return Either.ofRight({
                status: 'ok',
                result: { snapshot: { ...createClientSnapshot('player'), activeSessions: [active] }, event: null }
            });
        },
        upgrade: async () => new Response(null)
    });
}

/** The answer to a written connect: its own generation is the active one. */
function toWrittenConnect(connect: ToAuthorisedWsClientConnectEnqueueInput): ConnectOutcome {
    return Either.ofRight({
        status: 'ok',
        result: {
            snapshot: { ...createClientSnapshot('player'), activeSessions: [createActiveClientSession('session-1', connect.generationId)] },
            event: null
        }
    });
}

interface ConnectRouteInput {
    readonly writeConnect: (connect: ToAuthorisedWsClientConnectEnqueueInput, socketServer: JsonWebSocketServer) => ConnectOutcome | Promise<ConnectOutcome>;
    readonly upgrade: (
        ...upgrade: [...Parameters<RegisterWsRoutesInput['upgradeWebSocket']>, WrittenConnectRoute]
    ) => ReturnType<RegisterWsRoutesInput['upgradeWebSocket']>;
    /** Whether the inbox refuses the end of a generation, as it does when its database is away. */
    readonly refusesEnds?: boolean;
    /** The other processes; absent where the route's process is the only one. */
    readonly cluster?: SessionRouteHandover.Cluster;
    readonly isOwnLeaseValid?: () => boolean;
}

interface OtherProcess {
    readonly cluster: SessionRouteHandover.Cluster;
    readonly published: SessionRouteWireNotice[];
}

/**
 * A cluster in which another process answers who holds a record of the session. `notify` sends the route's process one
 * notice, as the database's channel does.
 */
function createOtherProcess(
    readHolderIds: (notify: (notice: SessionRouteWireNotice) => void) => Promise<readonly string[]>
): OtherProcess {
    const published: SessionRouteWireNotice[] = [];
    const receivers: ((notice: SessionRouteWireNotice) => void)[] = [];
    const notify = (notice: SessionRouteWireNotice): void => receivers.forEach((receive) => receive(notice));
    return {
        published,
        cluster: {
            channel: 'ws-session-route',
            links: { publish: async () => undefined, subscribe: async () => undefined },
            notify: {
                publish: async (notice) => {
                    published.push(notice);
                },
                subscribe: async (_channel, onNotice) => {
                    receivers.push(onNotice);
                }
            },
            sessionHolders: {
                readSessionHolderRecords: async () => (await readHolderIds(notify)).map((holderId) => ({ holderId, recordKey: `record-of-${holderId}` })),
                readDeletedRecordKeys: async () => []
            },
            newerConnections: { readNewerConnections: async () => [] },
            leases: { readHolderLeases: async (holderIds) => holderIds.map((holderId) => ({ holderId, state: 'live' })) }
        }
    };
}

function createConnectRouteApp({ writeConnect, upgrade, refusesEnds = false, cluster, isOwnLeaseValid }: ConnectRouteInput): WrittenConnectRoute {
    const socketServer = new JsonWebSocketServer();
    const { view, sessionRoutes } = createTestSessionRouteHandover(socketServer, cluster, isOwnLeaseValid);
    const route: WrittenConnectRoute = { socketServer, view, app: createTracedApiTestApp(), enqueued: [], upgrades: [], ends: [] };
    const recordEnd = (end: GenerationEnd): void => {
        if (refusesEnds) {
            throw new Error('the inbox is away');
        }
        route.ends.push(end);
    };
    registerWsRoutes(route.app, {
        ...ROUTE_INPUT,
        readiness: Promise.resolve(),
        socketServer,
        sessionRoutes,
        appClientInboxService: {
            writeAuthorisedWsClientConnect: async (input) => {
                route.enqueued.push(input);
                return await writeConnect(input, socketServer);
            },
            enqueueAuthorisedWsClientDisconnect: async ({ connection, reason }) => {
                recordEnd({ generationId: connection.generationId, reason, ticketDigest: null, ticketIssuedAtEpochMs: null });
                return toResourceEntryWithKey({ topicId: 'disconnect', contextId: 'context', resourceId: reason }, 'APP_INBOX', {});
            },
            enqueueAuthorisedWsClientConnectAbandon: async ({ connection, reason, ticketDigest, ticketIssuedAtEpochMs }) => {
                recordEnd({ generationId: connection.generationId, reason, ticketDigest, ticketIssuedAtEpochMs });
                return toResourceEntryWithKey({ topicId: 'abandon', contextId: 'context', resourceId: reason }, 'APP_INBOX', {});
            }
        },
        upgradeWebSocket: async (context, events) => {
            route.upgrades.push(events);
            return await upgrade(context, events, route);
        }
    });
    return route;
}

const ROUTE_INPUT = {
    serverPeerId: 'route-server',
    build: null,
    holderId: HOLDER_ID,
    readWsConnectTicket: async (ticketDigest: string) => ({
        ticketDigest,
        accessTokenDigest: 'access-token-digest',
        sessionId: 'session-1',
        clientId: 'player',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        generationVersion: 41
    }),
    readWsConnectSession: async (sessionId: string) => ({
        clientId: 'player',
        username: 'player',
        sessionId,
        accessTokenDigest: 'access-token-digest',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER
    }),
    nowEpochMs: Date.now
};

/** A route whose connects all come back inactive, so a request ends at the connect it enqueued. */
function createInactiveConnectRouteApp(
    enqueued: ToAuthorisedWsClientConnectEnqueueInput[],
    readiness: Promise<void>
): ReturnType<typeof createTracedApiTestApp> {
    const app = createTracedApiTestApp();
    const socketServer = new JsonWebSocketServer();
    registerWsRoutes(app, {
        ...ROUTE_INPUT,
        readiness,
        socketServer,
        sessionRoutes: createTestSessionRouteHandover(socketServer, undefined).sessionRoutes,
        appClientInboxService: {
            writeAuthorisedWsClientConnect: async (input) => {
                enqueued.push(input);
                return Either.ofRight({ status: 'inactive', sessionId: input.authSession.sessionId, generationId: input.generationId });
            },
            enqueueAuthorisedWsClientDisconnect: async () => {
                throw new Error('An inactive connect enqueues no disconnect');
            },
            enqueueAuthorisedWsClientConnectAbandon: async () => {
                throw new Error('An inactive connect is not abandoned');
            }
        },
        upgradeWebSocket: async () => {
            throw new Error('An inactive connect upgrades no socket');
        }
    });
    return app;
}
