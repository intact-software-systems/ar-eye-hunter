import { onTestFinished } from 'vitest';

import { AtMostOnceRuns } from '@shared/cache/at-most-once-runs.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort, type TransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcSignalingTransport, QRtcSignalingTransportCallbacks } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../websocket/test-web-socket.ts';

/** The browser's WS queue box for `sessionId`, over memory stores and a socket not yet connected. */
export function createSignalingQueueBox(
    sessionId = 'session-1',
    faultPort: TransportFaultPort = createPassThroughTransportFaultPort()
): WsQueueBoxClientService {
    const handOvers = new AtMostOnceRuns<string>({ maxKeys: 4_096 });
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket: new JsonWebSocketClient('ws://test', faultPort),
        outbox: new InMemoryQueueBox(new Map()),
        sessionId,
        serverPeerId: 'server',
        // The tab's record of what it handed on, as the browser passes it.
        appHandOvers: {
            noteHanded: ({ senderId, msgId }) => handOvers.note(`${senderId} ${msgId}`),
            isHanded: ({ senderId, msgId }) => handOvers.isKnown(`${senderId} ${msgId}`)
        }
    }).enableDefaultCallbacks();
    onTestFinished(() => service.close(1000, 'test-finished'));
    return service;
}

/** What a test may choose for a signaling connection beyond its transport and callbacks. */
export interface OpenSignalingConnectionOptions {
    readonly signalingDiagnostics?: RtcSignalingDiagnostics;
    /** The session the transport connects as; `session-1` when absent. */
    readonly sessionId?: string;
}

/** Connects the transport and opens its socket; the test must have stubbed `WebSocket` with `TestWebSocket`. */
export async function openSignalingConnection(
    transport: QRtcSignalingTransport,
    callbacks: QRtcSignalingTransportCallbacks,
    { signalingDiagnostics, sessionId = 'session-1' }: OpenSignalingConnectionOptions = {}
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
