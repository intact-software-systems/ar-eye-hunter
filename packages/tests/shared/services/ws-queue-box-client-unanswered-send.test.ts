import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage, newALServerControlMessage, type ALReceiptPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
    AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES,
    createDefaultWsQueueBoxClientService,
    type WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { createOutboundRuntimeWithWorkTask, runOutboundWorkTask } from '../alm/outbound-runtime-test-fixture.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const SERVER_PEER_ID = 'server';
const STEP_MS = 10;

interface UnansweredSendFixture {
    readonly service: WsQueueBoxClientService;
    readonly client: JsonWebSocketClient;
    readonly native: TestWebSocket;
    readonly settlements: readonly ALDeliverySettlement[];
    /** When each frame was written, in milliseconds after the fixture was made. */
    readonly sentAfterMs: readonly number[];
}

describe('a receipted room send whose copy waits unanswered in the page\'s open WebSocket', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('__trial', { noSecondCopy: true });
        onTestFinished(() => {
            vi.useRealTimers();
            vi.unstubAllGlobals();
            TestWebSocket.instances.length = 0;
        });
    });

    it('is sent again 10 s and 20 s after its admission when the server never answers, and spends no try in between', async () => {
        const fixture = createUnansweredSendFixture();
        const command = roomCommand('command-1');
        // The page hands a copy over a little after it admitted the send: here its WebSocket opens 30 ms late.
        fixture.native.readyState = TestWebSocket.CONNECTING;
        await fixture.service.enqueueOutboxIfAbsent(command);
        await advance(fixture, 30);
        fixture.native.readyState = TestWebSocket.OPEN;

        await advance(fixture, 29_000);

        expect(readSentMsgIds(fixture.native)).toEqual([command.id.msgId, command.id.msgId, command.id.msgId]);
        expect(fixture.sentAfterMs[0]).toBeGreaterThan(0);
        expect(fixture.sentAfterMs.map((afterMs) => Math.floor(afterMs / 1_000))).toEqual([0, 10, 20]);
        expect(fixture.settlements.filter(({ kind }) => kind === 'receipt-exhausted')).toEqual([]);
    });

    it.each(['admitted', 'complete', 'timed-out', 'overloaded'] as const)(
        'is sent again at its next 2 s mark once the server answered %s to a later send only',
        async (answer) => {
            const fixture = createUnansweredSendFixture();
            const [first, second, third] = ['command-1', 'command-2', 'command-3'].map(roomCommand);
            for (const command of [first, second, third]) {
                await fixture.service.enqueueOutboxIfAbsent(command);
                await advance(fixture, 500);
            }

            await fixture.service.acceptIncomingMessage(answer === 'overloaded' ? overloadedNack(second) : serverReceipt(second, answer));
            await advance(fixture, 3_000);

            const resent = readSentMsgIds(fixture.native).slice(3);
            expect(resent).toContain(first.id.msgId);
            expect(resent.includes(second.id.msgId)).toBe(answer === 'overloaded');
            expect(resent).not.toContain(third.id.msgId);
        }
    );

    it('is not taken as passed over by a late answer to an earlier send that was handed over twice', async () => {
        const fixture = createUnansweredSendFixture();
        const [first, second] = ['command-1', 'command-2'].map(roomCommand);
        await fixture.service.enqueueOutboxIfAbsent(first);
        await advance(fixture, 7_000);
        await fixture.service.enqueueOutboxIfAbsent(second);
        await advance(fixture, 3_500);
        expect(readSentMsgIds(fixture.native)).toEqual([first.id.msgId, second.id.msgId, first.id.msgId]);

        // The answer may be to the first copy, which the server read before the second send.
        await fixture.service.acceptIncomingMessage(serverReceipt(first, 'admitted'));
        await advance(fixture, 3_000);

        expect(readSentMsgIds(fixture.native)).toHaveLength(3);
    });

    it('spends no try while it still waits for its WebSocket', async () => {
        const fixture = createUnansweredSendFixture();
        const command = roomCommand('command-1');
        fixture.native.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES;
        await fixture.service.enqueueOutboxIfAbsent(command);
        await advance(fixture, 11_000);
        expect(readSentMsgIds(fixture.native)).toEqual([]);

        fixture.native.bufferedAmount = 0;
        await advance(fixture, 3_000);

        expect(readSentMsgIds(fixture.native)).toEqual([command.id.msgId]);
        expect(fixture.settlements.filter(({ kind }) => kind === 'receipt-exhausted')).toEqual([]);
    });

    it('is sent again at the next 2 s mark once the server refused it as overloaded', async () => {
        const fixture = createUnansweredSendFixture();
        const command = roomCommand('command-1');
        await fixture.service.enqueueOutboxIfAbsent(command);
        await advance(fixture, 500);

        await fixture.service.acceptIncomingMessage(overloadedNack(command));
        await advance(fixture, 2_000);

        expect(readSentMsgIds(fixture.native)).toEqual([command.id.msgId, command.id.msgId]);
    });

    it('is sent again at the next 2 s mark on a new WebSocket, which never held it', async () => {
        const fixture = createUnansweredSendFixture();
        const command = roomCommand('command-1');
        await fixture.service.enqueueOutboxIfAbsent(command);
        await advance(fixture, 500);

        const reconnected = new TestWebSocket('ws://unanswered-send-test');
        reconnected.open();
        fixture.client.ws = reconnected;
        await advance(fixture, 2_000);

        expect([fixture.native, reconnected].map(readSentMsgIds)).toEqual([[command.id.msgId], [command.id.msgId]]);
    });

    it('is sent again after 2 s without the trial\'s switch', async () => {
        vi.stubGlobal('__trial', undefined);
        const fixture = createUnansweredSendFixture();
        const command = roomCommand('command-1');
        await fixture.service.enqueueOutboxIfAbsent(command);

        await advance(fixture, 2_500);

        expect(readSentMsgIds(fixture.native)).toEqual([command.id.msgId, command.id.msgId]);
    });
});

function createUnansweredSendFixture(): UnansweredSendFixture {
    const native = new TestWebSocket('ws://unanswered-send-test');
    native.open();
    const client = new JsonWebSocketClient('ws://unanswered-send-test', createPassThroughTransportFaultPort());
    client.ws = native;
    const createdAtMs = Date.now();
    const sentAfterMs: number[] = [];
    const send = native.send.bind(native);
    native.send = (frame) => {
        sentAfterMs.push(Date.now() - createdAtMs);
        return send(frame);
    };
    const settlements: ALDeliverySettlement[] = [];
    const service = createOutboundRuntimeWithWorkTask(() =>
        createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            outbox: new InMemoryQueueBox(new Map()),
            socket: client,
            sessionId: 'self',
            serverPeerId: SERVER_PEER_ID,
            outboundSettlements: (settlement) => settlements.push(settlement)
        }).enableDefaultCallbacks()
    );
    onTestFinished(() => service.close());
    return { service, client, native, settlements, sentAfterMs };
}

/** Moves the clock in short steps and runs the send's due work after each. */
async function advance(fixture: UnansweredSendFixture, durationMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs < durationMs; elapsedMs += STEP_MS) {
        await vi.advanceTimersByTimeAsync(STEP_MS);
        await runOutboundWorkTask(fixture.service);
    }
}

function readSentMsgIds(socket: TestWebSocket): readonly string[] {
    return socket.sent.map((frame) => decodePersistedALMessage(frame).id.msgId);
}

/** A `command` channel's room send: a receipt from every receiver, 2 s and three tries by default. */
function roomCommand(resourceId: string): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'room.command', resourceId, contextId: ROOM.groupId },
        scope: 'room',
        typeId: 'command.v1',
        resource: {},
        options: { groupRef: ROOM, ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver' }
    });
}

function overloadedNack(command: ALMessage): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${command.id.msgId}`, ts: Date.now(), senderId: SERVER_PEER_ID, traceId: command.id.traceId },
        toTestALNackPayload({
            msgId: command.id.msgId,
            fromPeerId: SERVER_PEER_ID,
            logicalRecipientPeerId: SERVER_PEER_ID,
            toPeerId: 'self',
            reason: 'overloaded',
            observedAtEpochMs: Date.now()
        })
    );
}

function serverReceipt(command: ALMessage, phase: ALReceiptPayload['phase']): ALMessage {
    return newALServerControlMessage(
        { v: 4, msgId: `receipt-${command.id.msgId}`, ts: Date.now(), senderId: SERVER_PEER_ID, traceId: command.id.traceId },
        {
            type: 'receipt',
            payload: {
                msgId: command.id.msgId,
                originPeerId: 'self',
                expectedRecipientPeerIds: ['peer-b'],
                confirmedRecipientPeerIds: phase === 'complete' ? ['peer-b'] : [],
                outsideAudienceRecipientPeerIds: [],
                snapshotVersion: 1,
                phase,
                observedAtEpochMs: Date.now()
            }
        }
    );
}
