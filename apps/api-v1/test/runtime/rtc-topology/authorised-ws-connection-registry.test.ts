import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { TestWebSocket } from '../../../../../packages/tests/shared/websocket/test-web-socket.ts';
import {
    readAuthorisedWsConnectionEligibility,
    releaseAuthorisedWsCloseFacts,
    rememberAuthorisedWsConnection
} from '../../../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { TEST_SCOPE } from '../../client-state/client-state-route-test-runtime.ts';

test('the registry keeps the generation version a socket was registered with', () => {
    const connection = rememberConnection('session-versioned', 'generation-1', 41);
    const restarted = new ConnectionContext({
        id: 'session-versioned',
        socket: connection.socket,
        generationId: 'generation-1',
        generationStartedAtEpochMs: 101
    });
    const closeFacts = {
        sessionId: 'session-versioned',
        generationId: 'generation-1',
        generationStartedAtEpochMs: 100,
        disconnectedAtEpochMs: 200,
        reason: 'test'
    };
    try {
        assert.equal(readAuthorisedWsConnectionEligibility(connection)?.generationVersion, 41);
        assert.equal(readAuthorisedWsConnectionEligibility(connection)?.generationVersion, 41);
        assert.equal(readAuthorisedWsConnectionEligibility(restarted)?.generationVersion, undefined);
    }
    finally {
        releaseAuthorisedWsCloseFacts(closeFacts);
    }
    assert.equal(readAuthorisedWsConnectionEligibility(connection)?.generationVersion, undefined);
});

function rememberConnection(sessionId: string, generationId: string, generationVersion = 1): ConnectionContext {
    const socket = new TestWebSocket('ws://currentness');
    socket.open();
    const facts: ClientAuthorisedWsSessionConnectAppInboxPayload = {
        authSession: {
            clientId: 'client',
            username: 'alice',
            sessionId,
            issuedAtEpochMs: 1,
            expiresAtEpochMs: 1_800_000_000_000
        },
        generationId,
        generationStartedAtEpochMs: 100,
        scope: TEST_SCOPE,
        principalId: 'alice',
        clientInstanceId: 'instance-1',
        displayName: 'Alice',
        userAgent: null,
        platform: 'web',
        capabilities: [],
        expiresAtEpochMs: 1_800_000_000_000
    };
    rememberAuthorisedWsConnection(sessionId, generationId, { connection: facts, generationVersion });
    return new ConnectionContext({ id: sessionId, socket, generationId, generationStartedAtEpochMs: 100 });
}
