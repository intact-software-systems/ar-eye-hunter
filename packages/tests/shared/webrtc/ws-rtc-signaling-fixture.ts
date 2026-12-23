import { onTestFinished } from 'vitest';

import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcSignalingTransport, QRtcSignalingTransportCallbacks } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../websocket/test-web-socket.ts';

/** The browser's WS queue box for `sessionId`, over memory stores and a socket not yet connected. */
export function createSignalingQueueBox(sessionId = 'session-1'): WsQueueBoxClientService {
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket: new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort()),

        outbox: new InMemoryQueueBox(new Map()),
        sessionId,
        serverPeerId: 'server'
    }).enableDefaultCallbacks();
    onTestFinished(() => service.close(1000, 'test-finished'));
    return service;
}

/** Connects the transport as `sessionId` and opens its socket; the test must have stubbed `WebSocket` with `TestWebSocket`. */
export async function openSignalingConnection(
    transport: QRtcSignalingTransport,
    callbacks: QRtcSignalingTransportCallbacks,
    signalingDiagnostics?: RtcSignalingDiagnostics,
    sessionId = 'session-1'
): Promise<TestWebSocket> {
    const connected = transport.connect({ sessionId, token: 'token-1', callbacks, signalingDiagnostics });
    await Promise.resolve();
    const socket = TestWebSocket.instances.at(-1);
    if (!socket) {
        throw new Error('Connecting signaling must create a WebSocket');
    }
    socket.open();
    await connected;
    return socket;
}
