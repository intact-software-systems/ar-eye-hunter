import { test } from 'bun:test';
import { upgradeWebSocket, websocket } from 'hono/bun';
import assert from 'node:assert/strict';

import {
    toAuthorisedWsClientConnection,
    type ToAuthorisedWsClientConnectEnqueueInput
} from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { toResourceEntryWithKey } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { registerWsRoutes, toAuthorisedWsClientInput } from '../src/routes/ws-routes.ts';
import {
    hasAuthorisedWsCloseFacts,
    readAuthorisedWsConnectionEligibility,
    releaseAuthorisedWsCloseFacts
} from '../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { createClientSnapshot } from './client-state/client-state-route-test-runtime.ts';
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

test('a socket is known as it opens, so a row held for it finds its connection', async () => {
    const socketServer = new JsonWebSocketServer();
    const app = createTracedApiTestApp();
    const known: boolean[] = [];
    registerWsRoutes(app, {
        ...ROUTE_INPUT,
        readiness: Promise.resolve(),
        socketServer,
        appClientInboxService: {
            writeAuthorisedWsClientConnect: async () => {
                socketServer.expectedConnections.hold('session-1', {
                    expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
                    send: () => {
                        const connection = socketServer.connections.get('session-1');
                        known.push(connection !== undefined && readAuthorisedWsConnectionEligibility(connection) !== undefined);
                    }
                });
                return Either.ofRight({ status: 'ok', result: { snapshot: createClientSnapshot('player'), event: null } });
            },
            enqueueAuthorisedWsClientDisconnect: async () => {
                throw new Error('An opened socket enqueues no route disconnect');
            }
        },
        upgradeWebSocket
    });
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: app.fetch, websocket });
    const client = new WebSocket(`ws://127.0.0.1:${server.port}/api/ws/session-1?ticket=ticket-1`);
    try {
        await new Promise((resolve, reject) => {
            client.onopen = resolve;
            client.onerror = reject;
        });
        assert.deepEqual(known, [true]);
    }
    finally {
        const connection = socketServer.connections.get('session-1');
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
    const enqueued: ToAuthorisedWsClientConnectEnqueueInput[] = [];
    const app = createTracedApiTestApp();
    registerWsRoutes(app, {
        ...ROUTE_INPUT,
        readiness: Promise.resolve(),
        socketServer: new JsonWebSocketServer(),
        appClientInboxService: {
            writeAuthorisedWsClientConnect: async (input) => {
                enqueued.push(input);
                return Either.ofRight({ status: 'ok', result: { snapshot: createClientSnapshot('player'), event: null } });
            },
            enqueueAuthorisedWsClientDisconnect: async (input) =>
                toResourceEntryWithKey({ topicId: 'disconnect', contextId: 'context', resourceId: input.reason }, 'APP_INBOX', {})
        },
        upgradeWebSocket: async () => {
            throw new TypeError('client went away before the upgrade');
        }
    });

    const response = await app.request('http://localhost/api/ws/session-1?ticket=ticket-1', { headers: { upgrade: 'websocket' } });

    const { generationId, generationStartedAtEpochMs } = toAuthorisedWsClientConnection(enqueued[0]!);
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
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER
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
    registerWsRoutes(app, {
        ...ROUTE_INPUT,
        readiness,
        socketServer: new JsonWebSocketServer(),
        appClientInboxService: {
            writeAuthorisedWsClientConnect: async (input) => {
                enqueued.push(input);
                return Either.ofRight({ status: 'inactive', sessionId: input.authSession.sessionId, generationId: input.generationId });
            },
            enqueueAuthorisedWsClientDisconnect: async () => {
                throw new Error('An inactive connect enqueues no disconnect');
            }
        },
        upgradeWebSocket: async () => {
            throw new Error('An inactive connect upgrades no socket');
        }
    });
    return app;
}
