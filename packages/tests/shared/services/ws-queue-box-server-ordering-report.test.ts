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

import { UNREACHED_TRACK_RATE_CAPACITY_LIMITS } from './ws-queue-box-server-ingress-fixture.ts';
import {
    connect,
    countCopies,
    createBridgeBus,
    createClusterInstance,
    createReceiptClusterState,
    createReceiptInstanceStores,
    roomMessage,
    settleQueueEngine
} from './ws-queue-box-server-receipt-fixture.ts';

import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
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

    it('ends the report at a fresh-until send\'s default staleness when the send names none', () => {
        const message = createOrderedRoomSend({ reportAudience: true });
        const typing: ALMessage = {
            ...message,
            payload: { ...message.payload, typeId: 'chat.typing.v1' },
            qos: { ...message.qos, expiry: { algo: 'fresh-until' } }
        };

        const report = toWsQueueBoxServerOrderingReport({
            message: typing,
            audiencePeerIds: ['origin', 'peer'],
            droppedPeerIds: [],
            serverPeerId: 'server',
            nowMs: NOW_MS
        });

        expect(report?.constraints?.expiresAtMs).toBe(NOW_MS + 5_000);
    });

    it('reports each frozen recipient the routed audience left out among its audience and its drops (B6)', () => {
        const message = createOrderedRoomSend({ reportAudience: true });
        if (message.targets?.mode !== 'broadcast' || message.targets.groupRef === undefined) {
            throw new Error('The ordered room send names its room');
        }
        const frozen: ALMessage = {
            ...message,
            targets: {
                mode: 'multicast',
                groupRef: message.targets.groupRef,
                recipientPeerIds: ['origin', 'peer', 'gone', 'unsubscribed'],
                snapshotVersion: 2,
                granted: true
            }
        };

        expect(readReport(
            toWsQueueBoxServerOrderingReport({
                message: frozen,
                audiencePeerIds: ['origin', 'peer', 'gone'],
                droppedPeerIds: ['gone'],
                serverPeerId: 'server',
                nowMs: NOW_MS
            })!
        )).toMatchObject({ audiencePeerIds: ['peer', 'gone', 'unsubscribed'], droppedPeerIds: ['gone', 'unsubscribed'] });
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

    it('reports nothing for an audience past the control\'s entry limit, and does not throw', () => {
        expect(toWsQueueBoxServerOrderingReport({
            message: createOrderedRoomSend({ reportAudience: true }),
            audiencePeerIds: Array.from({ length: 300 }, (_, index) => `session-${index}`),
            droppedPeerIds: [],
            serverPeerId: 'server',
            nowMs: NOW_MS
        })).toBeUndefined();
    });

    it('publishes and completes a dequeued row whose audience is past the report\'s limit, with no report', async () => {
        // The sessions away from the room are the dequeue's drops, so the row awaits nobody.
        const fixture = createFixture(async (input) => input.candidateSessionIds.filter((sessionId) => !sessionId.startsWith('away-')));
        const message = createOrderedRoomSend({ reportAudience: true, ts: Date.now() });
        const admitted = await fixture.service.enqueueOutboxIfAbsent(message, {
            admittedAudience: ['origin', 'peer', ...Array.from({ length: 298 }, (_, index) => `away-${index}`)],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });

        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(admitted.entries[0]!.key))?.status)
            .toBe(EntityStatus.COMPLETED);

        expect(fixture.peer.sent.map(decodeSentALMessage).map((sent) => sent.id.msgId)).toEqual([message.id.msgId]);
        expect(fixture.origin.sent.map(decodeSentALMessage).map((sent) => sent.payload.typeId)).not.toContain('al.control.ordering-report.v1');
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

        await fixture.engine.runOnce();
        await expect.poll(async () => (await fixture.stores.workQueue.getItem(admitted.entries[0]!.key))?.status)
            .toBe(EntityStatus.COMPLETED);

        const reports = fixture.origin.sent.map(decodeSentALMessage).filter((sent) => sent.payload.typeId === 'al.control.ordering-report.v1');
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

        await fixture.engine.runOnce();
        await expect.poll(() => fixture.peer.sent.length).toBe(1);

        expect(fixture.origin.sent.map(decodeSentALMessage).map((sent) => sent.payload.typeId)).not.toContain('al.control.ordering-report.v1');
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

describe('the WS server answers a stale WS-leg copy through its real ingress (ruling 8)', () => {
    it('answers the origin live with a complete receipt naming the audience outside and a report naming everybody dropped', async () => {
        const cluster = await createStaleCopyCluster();
        const nowMs = Date.now();
        for (const seq of [1, 2]) {
            const admitted = await cluster.instance.service.acceptIncomingMessage(createWsLegCopy(`ordered-${seq}`, seq, nowMs), 'origin');
            expect(admitted.right?.kind).toBe('admitted');
        }
        const before = cluster.origin.sent.length;

        // A WS-leg copy of 1 under another id: the server's position on the track already passed it.
        const stale = await cluster.instance.service.acceptIncomingMessage(createWsLegCopy('ordered-late-1', 1, nowMs), 'origin');

        expect(stale.right?.kind).toBe('not-admitted');
        const answers = cluster.origin.sent.slice(before).map(decodeSentALMessage)
            .filter((control) => parseALControlMessage(control) !== undefined)
            .filter((control) => readServerControlMsgId(control) === 'ordered-late-1');
        expect(answers.map((control) => control.payload.typeId)).toEqual([
            'al.control.receipt.v1',
            'al.control.ordering-report.v1'
        ]);
        expect(readReceipt(answers[0]!)).toMatchObject({
            phase: 'complete',
            confirmedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: ['peer', 'other']
        });
        expect(readReport(answers[1]!)).toMatchObject({
            seq: 1,
            audiencePeerIds: ['peer', 'other'],
            droppedPeerIds: ['peer', 'other']
        });
        cluster.instance.engine.start();
        await expect.poll(() => countCopies(cluster.peer, 'ordered-2')).toBe(1);
        await settleQueueEngine(cluster.instance.engine);
        expect(['ordered-1', 'ordered-late-1'].map((msgId) => countCopies(cluster.peer, msgId))).toEqual([1, 0]);
    });

    it('answers nothing when its store could not admit a copy the position already passed', async () => {
        const cluster = await createStaleCopyCluster();
        const nowMs = Date.now();
        for (const seq of [1, 2]) {
            await cluster.instance.service.acceptIncomingMessage(createWsLegCopy(`ordered-${seq}`, seq, nowMs), 'origin');
        }
        vi.spyOn(cluster.inboundStores.admissionStore, 'readIncomingMessage')
            .mockRejectedValueOnce(new DOMException('store blip', 'QuotaExceededError'));
        const before = cluster.origin.sent.length;

        // The origin's retransmit of 1 meets a store blip: the refusal is not the ordering one, so 1 is not stale.
        const blipped = await cluster.instance.service.acceptIncomingMessage(createWsLegCopy('ordered-1', 1, nowMs), 'origin');

        expect(blipped.right).toEqual({ kind: 'not-admitted', reason: 'storage-unavailable' });
        expect(cluster.origin.sent.slice(before).map(decodeSentALMessage).filter((control) => readServerControlMsgId(control) === 'ordered-1'))
            .toEqual([]);
    });

    it('answers nothing, and still answers the copy, when its store cannot read the track\'s position', async () => {
        const cluster = await createStaleCopyCluster();
        const nowMs = Date.now();
        for (const seq of [1, 2]) {
            await cluster.instance.service.acceptIncomingMessage(createWsLegCopy(`ordered-${seq}`, seq, nowMs), 'origin');
        }
        vi.spyOn(cluster.inboundStores.admissionStore, 'readOrderingSnapshot')
            .mockRejectedValueOnce(new DOMException('store blip', 'QuotaExceededError'));
        const before = cluster.origin.sent.length;

        const stale = await cluster.instance.service.acceptIncomingMessage(createWsLegCopy('ordered-late-1', 1, nowMs), 'origin');

        expect(stale.right?.kind).toBe('not-admitted');
        expect(cluster.origin.sent.slice(before).map(decodeSentALMessage).filter((control) => readServerControlMsgId(control) === 'ordered-late-1'))
            .toEqual([]);
    });
});

/** One WS server instance over memory stores whose room is the origin, peer and other, each connected. */
async function createStaleCopyCluster() {
    const engine = new InboxOutboxEngine();
    const stores = createReceiptInstanceStores(createReceiptClusterState(Date.now), Date.now);
    const instance = await createClusterInstance({
        name: 'server',
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage }),
        ...stores,
        inboundVolatileStores: undefined,
        receiptObserver: undefined,
        roomView: { inSync: true },
        capacityLimits: UNREACHED_TRACK_RATE_CAPACITY_LIMITS,
        bus: createBridgeBus(),
        publisherId: 'server',
        engine,
        roomPeerIds: ['origin', 'peer', 'other']
    });
    const origin = await connect(instance, 'origin');
    const peer = await connect(instance, 'peer');
    await connect(instance, 'other');
    return { instance, origin, peer, inboundStores: stores.inboundStores };
}

/** A receipted room send's WS-leg copy as a browser origin sends it: the origin's word and the report ask. */
function createWsLegCopy(msgId: string, seq: number, nowMs: number): ALMessage {
    return {
        ...roomMessage({ msgId, originPeerId: 'origin', nowMs, lifetimeMs: 30_000 }),
        ordering: { orderingKey: 'chat', seq, originPriorSeqByRecipient: {}, carrierPriorSeq: 0, reportAudience: true }
    };
}

function readServerControlMsgId(control: ALMessage): string | undefined {
    const parsed = parseALControlMessage(control);
    return parsed?.type === 'receipt' || parsed?.type === 'ordering-report' ? parsed.payload.msgId : undefined;
}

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
            requiresFrozenAudience: (message) => message.route.topicId === 'app.message',
            resolveBroadcastRecipients: () => [
                { peerId: 'origin', connectionId: 'origin' },
                { peerId: 'peer', connectionId: 'peer' }
            ]
        },
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Date.now() + 30_000 }),
        capturedRecipientEligibilityFilters: { durable: recheck, local: recheck, socket: recheck, roomAudience: recheck, keptCopy: recheck }
    });
    onTestFinished(async () => {
        await Promise.allSettled([service.dispose(), engine.stop()]);
    });
    return { origin, peer, engine, stores: stores as never, service };
}
