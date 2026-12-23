import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';
import type { ClientSession } from '@shared/api/client-types.ts';

import { deliverToOpenSocket } from '../../../../packages/tests/shared-server/rallar-system/websocket/session-route/deliver-to-open-socket.ts';
import { createApiV1WsLivePublication } from '../../src/composition/create-api-v1-ws-live-publication.ts';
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
        decideDelivery: deliverToOpenSocket,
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
                decideDelivery: deliverToOpenSocket,
                clientStates: { readCurrentSnapshot: async () => undefined }
            }),
            undefined
        );
    }
});

test('Postgres publisher asks the session route for a unicast and reads no client snapshot for it', () => {
    const decideDelivery: DecideSessionRouteDelivery = () => 'write';
    const publication = createApiV1WsLivePublication({
        mode: 'postgres',
        notification: { notify: async () => {}, listen: async () => {} },
        nowEpochMs: () => 100,
        deliveryDiagnostics: () => {},
        decideDelivery,
        clientStates: { readCurrentSnapshot: () => assert.fail('a unicast\'s route is decided without a database read') }
    });

    assert.equal(publication?.decideDelivery, decideDelivery);
    assert.equal(publication?.decideDelivery(undefined), 'write');
});
