import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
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
const STEP_MS = 500;

interface UnansweredSendFixture {
    readonly service: WsQueueBoxClientService;
    readonly client: JsonWebSocketClient;
    readonly native: TestWebSocket;
    readonly settlements: readonly ALDeliverySettlement[];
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

    it('is not sent again for 10 s, then every 10 s, and spends no try while it waits', async () => {
        const fixture = createUnansweredSendFixture();
        const command = roomCommand();
        await fixture.service.enqueueOutboxIfAbsent(command);

        await advance(fixture, 9_500);
        expect(readSentMsgIds(fixture.native)).toEqual([command.id.msgId]);

        await advance(fixture, 3_000);
        expect(readSentMsgIds(fixture.native)).toHaveLength(2);

        await advance(fixture, 16_000);
        expect(readSentMsgIds(fixture.native)).toHaveLength(3);
        expect(fixture.settlements.filter(({ kind }) => kind === 'receipt-exhausted')).toEqual([]);
    });

    it('is sent again at the next 2 s mark once the server refused it as overloaded', async () => {
        const fixture = createUnansweredSendFixture();
        const command = roomCommand();
        await fixture.service.enqueueOutboxIfAbsent(command);
        await advance(fixture, STEP_MS);

        await fixture.service.acceptIncomingMessage(overloadedNack(command));
        await advance(fixture, 2_000);

        expect(readSentMsgIds(fixture.native)).toEqual([command.id.msgId, command.id.msgId]);
    });

    it('is sent again at the next 2 s mark on a new WebSocket, which never held it', async () => {
        const fixture = createUnansweredSendFixture();
        const command = roomCommand();
        await fixture.service.enqueueOutboxIfAbsent(command);
        await advance(fixture, STEP_MS);

        const reconnected = new TestWebSocket('ws://unanswered-send-test');
        reconnected.open();
        fixture.client.ws = reconnected;
        await advance(fixture, 2_000);

        expect([fixture.native, reconnected].map(readSentMsgIds)).toEqual([[command.id.msgId], [command.id.msgId]]);
    });

    it('is sent again after 2 s without the trial\'s switch', async () => {
        vi.stubGlobal('__trial', undefined);
        const fixture = createUnansweredSendFixture();
        const command = roomCommand();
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
    return { service, client, native, settlements };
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
function roomCommand(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'room.command', resourceId: 'command-1', contextId: ROOM.groupId },
        scope: 'room',
        typeId: 'command.v1',
        resource: {},
        options: { groupRef: ROOM, ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver' }
    });
}

function overloadedNack(command: ALMessage): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: 'nack-1', ts: Date.now(), senderId: SERVER_PEER_ID, traceId: command.id.traceId },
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
