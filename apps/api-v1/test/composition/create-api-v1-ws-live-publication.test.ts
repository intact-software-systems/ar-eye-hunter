import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { ClientSession } from '@shared/api/client-types.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { TestWebSocket } from '../../../../packages/tests/shared/websocket/test-web-socket.ts';
import { createApiV1WsLivePublication } from '../../src/composition/create-api-v1-ws-live-publication.ts';
import {
    releaseAuthorisedWsCloseFacts,
    rememberAuthorisedWsConnection
} from '../../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { createClientSnapshot, TEST_SCOPE } from '../client-state/client-state-route-test-runtime.ts';

test('Postgres publisher uses the shared notice channel and freezes only live principal sessions', async () => {
    const notified: object[] = [];
    const deliveryDiagnostics = () => {};
    const snapshot = createClientSnapshot('alice');
    const session: ClientSession = {
        ...TEST_SCOPE,
        principalId: 'alice',
        clientInstanceId: 'instance-1',
        sessionId: 'session-1',
        generationId: 'generation-1',
        generationVersion: 1,
        presenceState: 'online',
        transport: 'ws',
        connectionId: null,
        authenticatedAtEpochMs: 1,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 200,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
    const publication = createApiV1WsLivePublication({
        mode: 'postgres',
        notification: {
            notify: async (_channel, notice) => {
                notified.push(notice);
            },
            listen: async () => {}
        },
        nowEpochMs: () => 100,
        deliveryDiagnostics,
        clientStates: {
            readCurrentSnapshot: async () => ({
                ...snapshot,
                activeSessions: [
                    session,
                    { ...session, sessionId: 'expired', expiresAtEpochMs: 100 },
                    { ...session, sessionId: 'other-workspace', workspaceId: 'other' }
                ]
            })
        }
    });
    assert.ok(publication);
    assert.equal(publication.deliveryDiagnostics, deliveryDiagnostics);
    assert.deepEqual(await publication.readPrincipalSessionIds?.({ ...TEST_SCOPE, principalId: 'alice' }), ['session-1']);
    assert.deepEqual(await publication.readPrincipalSessionIds?.({ ...TEST_SCOPE, principalId: 'bob' }), undefined);
    await publication.transport.publish({
        kind: 'live-ws',
        version: 1,
        channel: publication.channel,
        publisherId: publication.publisherId,
        delivery: 'inbound-key',
        expiresAtMs: 200,
        audienceMode: 'broad',
        targetMode: 'all',
        inbound: { namespace: 'ws', reference: { senderId: 'server', msgId: 'message' } }
    });
    assert.equal(notified.length, 1);
});

test('local and disabled API modes do not claim a cluster publisher', () => {
    for (const mode of ['local', 'disabled'] as const) {
        assert.equal(
            createApiV1WsLivePublication({
                mode,
                notification: null,
                nowEpochMs: () => 100,
                deliveryDiagnostics: () => {},
                clientStates: { readCurrentSnapshot: async () => undefined }
            }),
            undefined
        );
    }
});

test('Postgres publisher reads a socket as current only while the uncached client snapshot names its generation', async () => {
    const socket = new TestWebSocket('ws://currentness');
    socket.open();
    const connection = new ConnectionContext({ id: 'session-1', socket, generationId: 'generation-old', generationStartedAtEpochMs: 100 });
    rememberAuthorisedWsConnection('session-1', 'generation-old', {
        connection: {
            authSession: { clientId: 'client', username: 'alice', sessionId: 'session-1', issuedAtEpochMs: 1, expiresAtEpochMs: 1_800_000_000_000 },
            generationId: 'generation-old',
            generationStartedAtEpochMs: 100,
            scope: TEST_SCOPE,
            principalId: 'alice',
            clientInstanceId: 'instance-1',
            displayName: 'Alice',
            userAgent: null,
            platform: 'web',
            capabilities: [],
            expiresAtEpochMs: 1_800_000_000_000
        },
        generationVersion: 1
    });
    let namedGenerationId = 'generation-old';
    // The cached read keeps naming the old generation, as a cache entry from before the reconnect does.
    const clientStates = {
        readSnapshot: async () => ({
            ...createClientSnapshot('alice'),
            activeSessions: [{ ...createClientSession('session-1'), generationId: 'generation-old' }]
        }),
        readCurrentSnapshot: async () => ({
            ...createClientSnapshot('alice'),
            activeSessions: [{ ...createClientSession('session-1'), generationId: namedGenerationId }]
        })
    };
    const publication = createApiV1WsLivePublication({
        mode: 'postgres',
        notification: { notify: async () => {}, listen: async () => {} },
        nowEpochMs: () => 100,
        deliveryDiagnostics: () => {},
        clientStates
    });
    try {
        assert.equal(await publication?.readConnectionCurrentness?.(connection), true);
        // The session reconnected elsewhere: its snapshot names the newer generation.
        namedGenerationId = 'generation-new';
        assert.equal(await publication?.readConnectionCurrentness?.(connection), false);
    }
    finally {
        releaseAuthorisedWsCloseFacts({
            sessionId: 'session-1',
            generationId: 'generation-old',
            generationStartedAtEpochMs: 100,
            generationVersion: 1,
            disconnectedAtEpochMs: 200,
            reason: 'test'
        });
    }
});

function createClientSession(sessionId: string): ClientSession {
    return {
        ...TEST_SCOPE,
        principalId: 'alice',
        clientInstanceId: 'instance-1',
        sessionId,
        generationId: 'generation-1',
        generationVersion: 1,
        presenceState: 'online',
        transport: 'ws',
        connectionId: null,
        authenticatedAtEpochMs: 1,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 1_800_000_000_000,
        status: 'active',
        disconnectReason: null,
        disconnectedAtEpochMs: null
    };
}
