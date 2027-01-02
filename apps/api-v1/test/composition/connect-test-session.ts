import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../../../../packages/tests/shared/native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../../../packages/tests/shared/websocket/attach-test-web-socket.ts';
import type { ApiV1Runtime } from '../../src/composition/api-v1-runtime.ts';
import {
    forgetAuthorisedWsConnection,
    rememberAuthorisedWsConnection
} from '../../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';

export interface ConnectedTestSession {
    readonly socket: SimulatedWebSocket;
    /** Takes the session out of the registry, which all runtimes of this test process share. */
    readonly forget: () => void;
}

/** A socket of the runtime's process that its upgrade route would have registered for `sessionId`, of the principal. */
export async function connectTestSession(
    runtime: ApiV1Runtime,
    sessionId: string,
    principalId = sessionId
): Promise<ConnectedTestSession> {
    const native = new SimulatedWebSocket(`ws://${sessionId}`);
    const now = Date.now();
    const generationId = `generation-${sessionId}`;
    rememberAuthorisedWsConnection(sessionId, generationId, {
        connection: {
            authSession: {
                clientId: principalId,
                username: principalId,
                sessionId,
                issuedAtEpochMs: now,
                expiresAtEpochMs: now + 60_000
            },
            generationId,
            generationStartedAtEpochMs: now,
            scope: { applicationId: 'app', workspaceId: 'workspace' },
            principalId,
            clientInstanceId: 'browser',
            displayName: principalId,
            userAgent: null,
            platform: 'web',
            capabilities: [],
            expiresAtEpochMs: now + 60_000
        },
        generationVersion: 1
    });
    runtime.sessionRoutes.registerConnect({
        sessionId,
        generationId,
        generationVersion: 1,
        predecessors: [],
        startedAtMs: runtime.sessionRoutes.readConnectStartMs()
    });
    await native.open();
    attachTestWebSocket(
        runtime.wsQBoxServerService.socket,
        new ConnectionContext({ id: sessionId, socket: native, generationId, generationStartedAtEpochMs: now })
    );
    return { socket: native, forget: () => forgetAuthorisedWsConnection(sessionId, generationId) };
}
