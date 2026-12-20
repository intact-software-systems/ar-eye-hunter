import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALOutboundCongestionEpisodes } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import {
    AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES,
    createDefaultWsQueueBoxClientService,
    type WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import {
    createPassThroughTransportFaultPort,
    createScriptedTransportFaultPort,
    type TransportFaultPort
} from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../websocket/test-web-socket.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

interface BackpressureClient {
    readonly service: WsQueueBoxClientService;
    readonly native: TestWebSocket;
    readonly engine: InboxOutboxEngine;
    readonly settlements: readonly ALDeliverySettlement[];
    readonly diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
}

async function openBackpressureClient(
    faultPort: TransportFaultPort,
    readSubmissionIneligibility: (message: ALMessage) => string | undefined = () => undefined
): Promise<BackpressureClient> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const settlements: ALDeliverySettlement[] = [];
    const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const socket = new JsonWebSocketClient(() => 'ws://backpressure-test', faultPort);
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
        readSubmissionIneligibility,
        outboundSettlements: (settlement) => settlements.push(settlement),
        outboundDiagnostics: (event) => diagnostics.push(event)
    });
    onTestFinished(() => service.close());
    const connect = socket.connect();
    await Promise.resolve();
    const native = TestWebSocket.instances[0]!;
    native.open();
    await connect;
    return { service, native, engine, settlements, diagnostics };
}

function roomSend(
    resourceId: string,
    reliability: 'best-effort' | 'at-least-once',
    qos?: ALQosPolicyRequest
): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'chat', resourceId, contextId: ROOM.groupId },
            groupRef: ROOM,
            typeId: 'chat.message.v1',
            resource: {},
            options: { reliability, ack: 'none', ttlMs: 30_000, qos, traceId: `trace-${resourceId}` }
        }
    );
}

const REJECT_UNDER_CONGESTION: ALQosPolicyRequest = { congestion: { algo: 'reject', opts: { priority: 9 } } };

function acknowledgementOf(ackedMsgId: string, qos: ALQosPolicyRequest): ALMessage {
    const acknowledgement = newALAckControlMessage(
        { v: 4, msgId: `ack-${ackedMsgId}`, senderId: 'self', ts: Date.now(), traceId: 'trace-ws-queue-box-client-backpressure' },
        toTestALAckPayload({
            ackedMsgId,
            fromPeerId: 'self',
            toPeerId: 'server',
            originPeerId: 'server',
            logicalRecipientPeerId: 'self',
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: Date.now()
        })
    );
    return { ...acknowledgement, qos };
}

function readCongestion(client: BackpressureClient) {
    return client.diagnostics.filter((event) => event.kind === 'congestion');
}

function readCongestionEpisodes(client: BackpressureClient) {
    const episodes = new ALOutboundCongestionEpisodes({ maxOpenEpisodes: 8 });
    client.diagnostics.forEach((event) => episodes.recordDiagnostic(event));
    client.settlements.forEach((settlement) => episodes.recordSettlement(settlement));
    return episodes.readFigures();
}

function readNotReadyAttempts(client: BackpressureClient, msgId: string) {
    return client.settlements.flatMap((settlement) =>
        settlement.kind === 'attempt-settled' && settlement.msgId === msgId && settlement.outcome === 'not-ready'
            ? [settlement]
            : []
    );
}

describe('the WS client under its socket\'s backpressure (D184, D185)', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });

    it('refuses a best-effort send as congested while the socket holds the watermark, and writes nothing', async () => {
        const client = await openBackpressureClient(createPassThroughTransportFaultPort());
        client.native.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES;
        const message = roomSend('full-socket', 'best-effort');

        const result = await client.service.enqueueOutboxIfAbsent(message);

        expect(result.verdict).toMatchObject({ kind: 'refused', reason: 'congested' });
        expect(client.native.sent).toEqual([]);
        expect(readCongestion(client)).toEqual([{
            kind: 'congestion',
            carrier: 'ws',
            cause: 'backpressured',
            action: 'drop',
            priority: 0,
            msgId: message.id.msgId,
            atMs: expect.any(Number),
            traceId: 'trace-full-socket',
            corrId: message.id.msgId
        }]);
    });

    it('admits a best-effort send just below the watermark', async () => {
        const client = await openBackpressureClient(createPassThroughTransportFaultPort());
        client.native.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES - 1;

        const result = await client.service.enqueueOutboxIfAbsent(roomSend('below-watermark', 'best-effort'));

        expect(result.verdict.kind).toBe('admitted');
        await expect.poll(() => client.native.sent).toHaveLength(1);
    });

    it('defers an at-least-once send while the socket stays full and writes it once the socket drains', async () => {
        const client = await openBackpressureClient(createPassThroughTransportFaultPort());
        client.native.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES;
        const message = roomSend('deferred', 'at-least-once');

        const result = await client.service.enqueueOutboxIfAbsent(message);
        await expect.poll(() => readNotReadyAttempts(client, message.id.msgId).length).toBeGreaterThanOrEqual(1);
        client.native.bufferedAmount = 0;

        expect(result.verdict.kind).toBe('admitted');
        await expect.poll(() => client.native.sent).toHaveLength(1);
        const congestion = readCongestion(client);
        expect(congestion).not.toHaveLength(0);
        expect(congestion).toEqual(congestion.map(() => ({
            kind: 'congestion',
            carrier: 'ws',
            cause: 'backpressured',
            action: 'defer',
            priority: 5,
            msgId: message.id.msgId,
            atMs: expect.any(Number),
            traceId: 'trace-deferred',
            corrId: message.id.msgId
        })));
        const fullSocketAttempts = readNotReadyAttempts(client, message.id.msgId)
            .filter((attempt) => attempt.detail === 'WS socket is backpressured');
        expect(congestion).toHaveLength(fullSocketAttempts.length);
        // The carrier's own two streams make one congestion episode: its first deferral, on the diagnostics sink,
        // to the attempt that wrote the frame, on the settlement sink. Both instants are the runtime clock's.
        await expect.poll(() => readCongestionEpisodes(client)).toMatchObject({
            openEpisodes: 0,
            unrecordedSamples: 0,
            durationMs: { count: 1 }
        });
    });

    it('defers a reject-policy at-least-once send that meets a full socket when it is dequeued, never refusing it', async () => {
        const client = await openBackpressureClient(createPassThroughTransportFaultPort());
        client.native.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES;
        const message = roomSend('dequeued', 'at-least-once', REJECT_UNDER_CONGESTION);

        await client.service.outbox.enqueueIfAbsent(QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_OUTBOX, Temporal.Now.instant()));
        client.engine.wakeAfterExternalWrite(new Set([EnqueuedType.WS_OUTBOX]));
        await expect.poll(() => readCongestion(client).length).toBeGreaterThanOrEqual(1);
        client.native.bufferedAmount = 0;

        await expect.poll(() => client.native.sent).toHaveLength(1);
        expect(readCongestion(client).map((event) => event.action)).not.toContain('drop');
        expect(readCongestion(client)[0]).toMatchObject({ cause: 'backpressured', action: 'defer', priority: 9 });
    });

    it('defers a control at a full socket without refusing it, whatever congestion policy it names', async () => {
        const client = await openBackpressureClient(createPassThroughTransportFaultPort());
        client.native.bufferedAmount = AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES;
        const acknowledgement = acknowledgementOf('earlier-message', REJECT_UNDER_CONGESTION);

        const result = await client.service.enqueueOutboxIfAbsent(acknowledgement);
        await expect.poll(() => readCongestion(client).length).toBeGreaterThanOrEqual(1);
        client.native.bufferedAmount = 0;

        expect(result.verdict.kind).toBe('admitted');
        await expect.poll(() => client.native.sent).toHaveLength(1);
        expect(readCongestion(client).map((event) => event.action)).not.toContain('drop');
    });

    it('reads a scripted backpressure fault on the WS carrier as a full socket', async () => {
        const faults = createScriptedTransportFaultPort();
        faults.inject({
            faultId: 'ws-full',
            carrier: 'ws',
            match: { controlType: undefined, typeId: 'chat.message.v1', msgId: undefined },
            action: 'backpressure',
            remaining: 'until-cleared'
        });
        const client = await openBackpressureClient(faults);

        const result = await client.service.enqueueOutboxIfAbsent(roomSend('scripted-full', 'best-effort'));

        expect(result.verdict).toMatchObject({ kind: 'refused', reason: 'congested' });
        expect(faults.getObservations()).toEqual([{ faultId: 'ws-full', carrier: 'ws', decision: 'backpressure' }]);
    });

    it('retries a not-ready submission after the shared delay rather than at once', async () => {
        vi.useFakeTimers();
        const ineligibility = vi.fn<(message: ALMessage) => string | undefined>(() => 'room not ready');
        const client = await openBackpressureClient(createPassThroughTransportFaultPort(), ineligibility);
        const message = roomSend('not-ready', 'at-least-once');

        await client.service.enqueueOutboxIfAbsent(message);
        await vi.advanceTimersByTimeAsync(200);

        expect(readNotReadyAttempts(client, message.id.msgId).length).toBeGreaterThanOrEqual(3);
        expect(readNotReadyAttempts(client, message.id.msgId).length).toBeLessThanOrEqual(5);
    });
});
