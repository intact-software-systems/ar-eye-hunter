import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    parseALControlMessage,
    type ALOrderingReportPayload,
    type ALReceiptPayload
} from '@shared/al-contracts/al-control.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import {
    toWsQueueBoxServerOrderingReport,
    toWsQueueBoxServerOrderingReportControlId
} from '@shared/services/ws-queue-box-server/ordering-report/to-ws-queue-box-server-ordering-report.ts';
import { toWsQueueBoxServerStaleCopyAnswer } from '@shared/services/ws-queue-box-server/ordering-report/to-ws-queue-box-server-stale-copy-answer.ts';
import type { WsCapturedRecipientEligibilityFilter } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const NOW_MS = 1_700_000_000_000;

describe('WS server ordering report', () => {
    it('reports the routed audience without its origin, and the drops within it', () => {
        const report = toWsQueueBoxServerOrderingReport({
            message: createOrderedRoomSend({ reportAudience: true }),
            audiencePeerIds: ['origin', 'peer', 'gone'],
            droppedPeerIds: ['gone', 'stranger'],
            serverPeerId: 'server',
            nowMs: NOW_MS
        });

        expect(report?.id).toMatchObject({
            msgId: toWsQueueBoxServerOrderingReportControlId('origin', 'ordered-3'),
            senderId: 'server'
        });
        expect(report?.targets).toEqual({ mode: 'unicast', toPeerId: 'origin' });
        expect(report?.constraints?.expiresAtMs).toBe(NOW_MS + 30_000);
        expect(readReport(report!)).toEqual({
            msgId: 'ordered-3',
            originPeerId: 'origin',
            orderingKey: 'chat',
            seq: 3,
            audiencePeerIds: ['peer', 'gone'],
            droppedPeerIds: ['gone'],
            observedAtEpochMs: NOW_MS
        });
    });

    it.each([
        { label: 'a row that asked for no report', message: createOrderedRoomSend({}), audience: ['peer'] },
        { label: 'a row whose audience was never captured', message: createOrderedRoomSend({ reportAudience: true }), audience: undefined }
    ])('reports nothing for $label', ({ message, audience }) => {
        expect(toWsQueueBoxServerOrderingReport({
            message,
            audiencePeerIds: audience,
            droppedPeerIds: [],
            serverPeerId: 'server',
            nowMs: NOW_MS
        })).toBeUndefined();
    });

    it('sends the origin the report of a dequeued row that asked for it, naming the dequeue\'s drop, and writes nothing for it', async () => {
        const fixture = createFixture(async (input) => input.candidateSessionIds.filter((sessionId) => sessionId !== 'gone'));
        const message = createOrderedRoomSend({ reportAudience: true, ts: Date.now() });
        const admitted = await fixture.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['origin', 'peer', 'gone'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });
        const enqueued: string[] = [];
        const enqueue = fixture.stores.workQueue.enqueue.bind(fixture.stores.workQueue);
        vi.spyOn(fixture.stores.workQueue, 'enqueue').mockImplementation(async (entry) => {
            enqueued.push(String(entry.key));
            return await enqueue(entry);
        });

        await fixture.engine.executeOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(admitted.entries[0]!.key))?.status)
            .toBe(EntityStatus.COMPLETED);

        const reports = fixture.origin.sent.map(decodeSent).filter((sent) => sent.payload.typeId === 'al.control.ordering-report.v1');
        expect(reports.map(readReport)).toEqual([expect.objectContaining({
            msgId: message.id.msgId,
            seq: 3,
            audiencePeerIds: ['peer', 'gone'],
            droppedPeerIds: ['gone']
        })]);
        expect(enqueued, 'the report is live: it writes no outbox row').toEqual([]);
    });

    it('sends no report for a dequeued row that asked for none', async () => {
        const fixture = createFixture(async (input) => input.candidateSessionIds);
        const message = createOrderedRoomSend({ ts: Date.now() });
        await fixture.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['origin', 'peer'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });

        await fixture.engine.executeOnce();
        await expect.poll(() => fixture.peer.sent.length).toBe(1);

        expect(fixture.origin.sent.map(decodeSent).map((sent) => sent.payload.typeId)).not.toContain('al.control.ordering-report.v1');
    });
});

describe('the WS server\'s answer to a WS-leg copy below its position (ruling 8)', () => {
    const roomAudience = { recipientPeerIds: ['origin', 'peer', 'other'], snapshotVersion: 4 };

    it('answers a receipted copy with its terminal receipt, everybody outside, and a report naming everybody dropped', () => {
        const message = { ...createOrderedRoomSend({ reportAudience: true }), delivery: { reliability: 'at-least-once', ack: 'receiver' } } as const;

        const answer = toWsQueueBoxServerStaleCopyAnswer({
            message,
            originPeerId: 'origin',
            roomAudience,
            snapshot: { lastContiguousSeq: 3, bufferedSeqs: [], updatedAtMs: NOW_MS },
            serverPeerId: 'server',
            qosProvider: undefined,
            nowMs: NOW_MS
        });

        expect(answer.map((control) => control.targets)).toEqual([
            { mode: 'unicast', toPeerId: 'origin' },
            { mode: 'unicast', toPeerId: 'origin' }
        ]);
        expect(readReceipt(answer[0]!)).toMatchObject({
            msgId: 'ordered-3',
            phase: 'complete',
            expectedRecipientPeerIds: ['peer', 'other'],
            confirmedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: ['peer', 'other']
        });
        expect(readReport(answer[1]!)).toMatchObject({ seq: 3, audiencePeerIds: ['peer', 'other'], droppedPeerIds: ['peer', 'other'] });
    });

    it('answers an unreceipted copy with the report alone', () => {
        const answer = toWsQueueBoxServerStaleCopyAnswer({
            message: createOrderedRoomSend({ reportAudience: true }),
            originPeerId: 'origin',
            roomAudience,
            snapshot: { lastContiguousSeq: 5, bufferedSeqs: [], updatedAtMs: NOW_MS },
            serverPeerId: 'server',
            qosProvider: undefined,
            nowMs: NOW_MS
        });

        expect(answer.map((control) => control.payload.typeId)).toEqual(['al.control.ordering-report.v1']);
    });

    it.each([
        { label: 'a copy the position has not passed', reportAudience: true as const, lastContiguousSeq: 2 },
        { label: 'a track the server holds no position on', reportAudience: true as const, lastContiguousSeq: undefined },
        { label: 'a copy that asked for no report', reportAudience: undefined, lastContiguousSeq: 5 }
    ])('answers nothing for $label', ({ reportAudience, lastContiguousSeq }) => {
        expect(toWsQueueBoxServerStaleCopyAnswer({
            message: createOrderedRoomSend({ ...(reportAudience === undefined ? {} : { reportAudience }) }),
            originPeerId: 'origin',
            roomAudience,
            snapshot: lastContiguousSeq === undefined ? undefined : { lastContiguousSeq, bufferedSeqs: [], updatedAtMs: NOW_MS },
            serverPeerId: 'server',
            qosProvider: undefined,
            nowMs: NOW_MS
        })).toEqual([]);
    });
});

function readReceipt(control: ALMessage): ALReceiptPayload {
    const parsed = parseALControlMessage(control);
    if (parsed?.type !== 'receipt') {
        throw new Error(`Not a receipt: ${control.payload.typeId}`);
    }
    return parsed.payload;
}

interface OrderedRoomSendInput {
    readonly reportAudience?: true;
    readonly ts?: number;
}

function createOrderedRoomSend(input: OrderedRoomSendInput): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: input.ts ?? NOW_MS,
        senderId: 'origin',
        route: { topicId: 'app.message', resourceId: 'resource', contextId: 'context' },
        scope: 'room',
        typeId: 'message.v1',
        resource: {},
        options: {
            ttlMs: 30_000,
            qos: { durability: { algo: 'local-outbox' as const } },
            groupRef: { ...SCOPE, groupId: 'room' }
        }
    });
    return {
        ...message,
        id: { ...message.id, msgId: 'ordered-3' },
        ordering: {
            orderingKey: 'chat',
            seq: 3,
            originPriorSeqByRecipient: {},
            carrierPriorSeq: 0,
            ...(input.reportAudience === undefined ? {} : { reportAudience: input.reportAudience })
        }
    };
}

function decodeSent(text: string): ALMessage {
    return JSON.parse(text) as ALMessage;
}

function readReport(control: ALMessage): ALOrderingReportPayload {
    const parsed = parseALControlMessage(control);
    if (parsed?.type !== 'ordering-report') {
        throw new Error(`Not an ordering report: ${control.payload.typeId}`);
    }
    return parsed.payload;
}

interface OrderingReportFixture {
    readonly origin: TestWebSocket;
    readonly peer: TestWebSocket;
    readonly engine: InboxOutboxEngine;
    readonly stores: ReturnType<typeof createDefaultInMemoryALOutboundRuntimeStores<never>>;
    readonly service: WsQueueBoxServerService;
}

function createFixture(recheck: WsCapturedRecipientEligibilityFilter): OrderingReportFixture {
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const socket = new JsonWebSocketServer();
    const origin = new TestWebSocket('ws://origin');
    const peer = new TestWebSocket('ws://peer');
    origin.open();
    peer.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: 'origin', socket: origin }));
    attachTestWebSocket(socket, new ConnectionContext({ id: 'peer', socket: peer }));
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        name: 'server',
        inboundVolatileStores: undefined,
        socket,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: {
            requiresFrozenAudience: () => true,
            resolveBroadcastRecipients: () => [
                { peerId: 'origin', connectionId: 'origin' },
                { peerId: 'peer', connectionId: 'peer' }
            ]
        },
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Date.now() + 30_000 }),
        capturedRecipientEligibilityFilters: { durable: recheck, local: recheck, socket: recheck }
    });
    onTestFinished(async () => {
        await Promise.allSettled([service.dispose(), engine.stop()]);
    });
    return { origin, peer, engine, stores: stores as never, service };
}
