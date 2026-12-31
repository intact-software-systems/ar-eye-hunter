import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../websocket/test-web-socket.ts';

describe('WsQueueBoxClientService.sendLive', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('reports the closed socket and writes nothing', async () => {
        const { service, native } = await openSendLiveService();
        native.disconnect(1000, 'peer-closed');
        const sendSpy = vi.spyOn(native, 'send');

        expect(service.sendLive(sendLiveMessage())).toBe('socket-closed');

        expect(sendSpy).not.toHaveBeenCalled();
    });

    it('refuses a message while the socket holds 256 KiB unsent, and takes the next one below that', async () => {
        const { service, native } = await openSendLiveService();
        native.bufferedAmount = 256 * 1024;

        expect(service.sendLive(sendLiveMessage())).toBe('congested');
        expect(native.sent).toEqual([]);

        native.bufferedAmount -= 1;
        expect(service.sendLive(sendLiveMessage())).toBe('sent');
        expect(native.sent).toHaveLength(1);
    });

    it('writes the exact outbox resource string to an open socket', async () => {
        const { service, native } = await openSendLiveService();
        const message = sendLiveMessage();

        expect(service.sendLive(message)).toBe('sent');

        expect(native.sent).toEqual([JSON.stringify(message)]);
        expect(decodePersistedALMessage(native.sent[0]!).id.msgId).toBe(message.id.msgId);
    });
});

async function openSendLiveService(): Promise<{ readonly service: WsQueueBoxClientService; readonly native: TestWebSocket; }> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const socket = new JsonWebSocketClient('ws://send-live-test', createPassThroughTransportFaultPort());
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket,
        sessionId: 'self',
        serverPeerId: 'server',
        outbox: new InMemoryQueueBox()
    });
    onTestFinished(() => service.close());
    const connected = socket.connect();
    await Promise.resolve();
    const native = TestWebSocket.instances.at(-1)!;
    native.open();
    await connected;
    return { service, native };
}

function sendLiveMessage() {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'rtt', contextId: 'pair', resourceId: '1' },
            toPeerId: 'peer',
            typeId: 'rtt',
            resource: { rttMs: 10 },
            options: { ttlMs: 15_000 }
        }
    );
}
