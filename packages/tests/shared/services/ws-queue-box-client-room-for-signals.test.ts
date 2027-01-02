import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    newALMulticastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALMessageEnvelopeBytes
} from '@shared/al-contracts/al-message-resource-limits.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const LARGEST_FRAME_BYTES = AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
const NOTHING_MORE_BYTES = 2 * LARGEST_FRAME_BYTES;
/** What the outbox may add to an envelope: the policy it was admitted under. */
const OUTBOX_ADDITION_BYTES = 1024;

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

type Reliability = 'fast' | 'at-least-once';

interface SlowLine {
    readonly service: WsQueueBoxClientService;
    /** It keeps the bytes of every frame it takes, as a socket on a line that carries none of them away. */
    readonly native: TestWebSocket;
    readonly diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
}

describe('the room an application leaves for the page\'s own messages on a slow line (D1429)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('takes a signal behind as many of the largest messages as the outbox writes', async () => {
        const line = await openSlowLine();
        for (let index = 0; index < 4; index += 1) {
            await line.service.enqueueOutboxIfAbsent(largestMessage('at-least-once', `large-${index}`));
        }
        await untilTheOutboxWaits(line);

        expect(line.service.sendLive(pageMessage(AppTopics.rtcSignaling))).toBe('sent');

        expect(line.native.sent.slice(0, -1).map(computeUtf8ByteLength).every((bytes) => bytes <= LARGEST_FRAME_BYTES)).toBe(true);
        expect(readMsgIds(line).slice(0, -1)).toEqual(['large-0', 'large-1', 'large-2']);
    });

    it('takes a signal behind as many of the largest fast messages as the socket takes', async () => {
        const line = await openSlowLine();

        const results = ['fast-0', 'fast-1', 'fast-2', 'fast-3'].map((id) => line.service.sendLive(largestMessage('fast', id)));

        expect(results).toEqual(['sent', 'sent', 'sent', 'congested']);
        expect(line.service.sendLive(pageMessage(AppTopics.rtcSignaling))).toBe('sent');
    });

    it('stops a fast message where the messages of the outbox stop', async () => {
        const line = await openSlowLine();
        line.native.bufferedAmount = LARGEST_FRAME_BYTES;

        expect(line.service.sendLive(largestMessage('fast', 'behind'))).toBe('congested');
        await line.service.enqueueOutboxIfAbsent(largestMessage('at-least-once', 'also-behind'));
        await untilTheOutboxWaits(line);
        expect(line.native.sent).toEqual([]);

        line.native.bufferedAmount = LARGEST_FRAME_BYTES - 1;
        expect(line.service.sendLive(largestMessage('fast', 'in-time'))).toBe('sent');
    });

    it.each([AppTopics.rtcSignaling, AppTopics.rtt, AppTopics.rtcDeadLink])(
        'takes a page\'s own message on %s until one largest frame more is unsent',
        async (topicId) => {
            const line = await openSlowLine();
            line.native.bufferedAmount = NOTHING_MORE_BYTES;

            expect(line.service.sendLive(pageMessage(topicId))).toBe('congested');
            expect(line.native.sent).toEqual([]);

            line.native.bufferedAmount = NOTHING_MORE_BYTES - 1;
            expect(line.service.sendLive(pageMessage(topicId))).toBe('sent');
        }
    );

    it('writes nothing at all past that', async () => {
        const line = await openSlowLine();
        line.native.bufferedAmount = NOTHING_MORE_BYTES;

        await line.service.enqueueOutboxIfAbsent(largestMessage('at-least-once', 'stored'));
        await untilTheOutboxWaits(line);

        expect(line.service.sendLive(largestMessage('fast', 'fast'))).toBe('congested');
        expect(line.service.sendLive(pageMessage(AppTopics.rtcSignaling))).toBe('congested');
        expect(line.native.sent).toEqual([]);
    });

    it('writes a message of the largest size to an empty socket', async () => {
        const stored = await openSlowLine();
        const fast = await openSlowLine();

        await stored.service.enqueueOutboxIfAbsent(largestMessage('at-least-once', 'stored'));

        expect(fast.service.sendLive(largestMessage('fast', 'fast'))).toBe('sent');
        await expect.poll(() => readMsgIds(stored)).toEqual(['stored']);
    });
});

async function openSlowLine(): Promise<SlowLine> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const socket = new JsonWebSocketClient('ws://slow-line-test', createPassThroughTransportFaultPort());
    const engine = new InboxOutboxEngine();
    engine.start();
    onTestFinished(() => engine.stop());
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket,
        sessionId: 'self',
        serverPeerId: 'server',
        outbox: new InMemoryQueueBox(),
        queueEngine: engine,
        outboundDiagnostics: (event) => diagnostics.push(event)
    });
    onTestFinished(() => service.close());
    const connected = socket.connect();
    await Promise.resolve();
    const native = TestWebSocket.instances.at(-1)!;
    native.open();
    await connected;
    const send = native.send.bind(native);
    vi.spyOn(native, 'send').mockImplementation((data) => {
        native.bufferedAmount += computeUtf8ByteLength(String(data));
        return send(data);
    });
    return { service, native, diagnostics };
}

async function untilTheOutboxWaits(line: SlowLine): Promise<void> {
    await expect.poll(() => line.diagnostics.filter((event) => event.kind === 'congestion' && event.action === 'defer').length)
        .toBeGreaterThanOrEqual(1);
}

function readMsgIds(line: SlowLine): readonly string[] {
    return line.native.sent.map((frame) => decodeSentALMessage(frame).id.msgId);
}

/**
 * A quote takes four bytes of an envelope and two of a payload, so the envelope is full before the payload is. The slim form
 * the socket sends holds the payload as it is, so this frame is half as large, and two of them stay just under the limit.
 */
function largestMessage(reliability: Reliability, msgId: string): ALMessage {
    const emptyBytes = computeALMessageEnvelopeBytes(roomMessage(reliability, msgId, '')).right!;
    const quotes = Math.floor((LARGEST_FRAME_BYTES - OUTBOX_ADDITION_BYTES - emptyBytes) / 4);
    return roomMessage(reliability, msgId, '"'.repeat(quotes));
}

function roomMessage(reliability: Reliability, msgId: string, text: string): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'chat', resourceId: msgId, contextId: ROOM.groupId },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text },
        options: { reliability, ack: 'none', ttlMs: 30_000 }
    });
    return { ...message, id: { ...message.id, msgId } };
}

function pageMessage(topicId: string): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId, contextId: 'pair', resourceId: '1' },
        toPeerId: 'peer',
        typeId: topicId,
        resource: {},
        options: { ttlMs: 15_000 }
    });
}
