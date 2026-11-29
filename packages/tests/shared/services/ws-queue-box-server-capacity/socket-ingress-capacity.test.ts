import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished } from 'vitest';

import { AL_WS_SERVER_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALInboundAdmissionStore,
    type ALInboundMessageOwner
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALVolatileInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { readALInboundMessageOwner } from '@shared/alm/inbound/al-inbound-source-validation.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-message-runtime.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-message-runtime.ts';
import { createInMemoryALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';
import { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../websocket/attach-test-web-socket.ts';
import { createIncomingMessage, createRoomMessage } from '../ws-queue-box-server-ingress-fixture.ts';

const PEER_ID = 'session-1';
const DURABLE_EFFECT_TTL_MS = 123_000;
const VOLATILE_EFFECT_TTL_MS = 45_000;
/** The outbound clock runs this far behind the inbound one, so a gate that read it would date every deadline later. */
const OUTBOUND_CLOCK_LAG_MS = 600_000;
/** Two frames a second with a burst of two, and two frames in flight. */
const TWO_FRAME_LIMITS: WsQueueBoxServerCapacityLimits = {
    ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    connection: {
        ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection,
        frameRate: { perSecond: 2, burst: 2 },
        framesInFlight: 2
    }
};

interface CapacityServiceFixture {
    readonly service: WsQueueBoxServerService;
    readonly server: JsonWebSocketServer;
    readonly connection: ConnectionContext;
    readonly counts: WsQueueBoxServerCapacityCounts;
    readonly backend: InMemoryAdmissionBackend;
    readonly namespace: string;
    /** The inbound admission's clock, which the test moves. */
    readonly clock: { epochMs: number; };
}

interface CapacityServiceInput {
    readonly limits?: WsQueueBoxServerCapacityLimits;
    readonly volatileStores?: 'with-volatile-lane';
}

describe('the WS server counting what its capacity gates would refuse', () => {
    it('admits a burst of 41 data sends from one sender in one instant as before, and counts send-rate once', async () => {
        const fixture = await createCapacityService({});

        const results = [];
        for (let index = 0; index < 41; index += 1) {
            results.push(await fixture.service.acceptIncomingMessage(toMessage(`burst-${index}`), PEER_ID));
        }

        expect(results.map((result) => result.right?.kind)).toEqual(Array.from({ length: 41 }, () => 'admitted'));
        expect(fixture.counts.getCounts()).toMatchObject({
            enforced: false,
            wouldRefuse: {
                frameRate: 0,
                frameBytes: 0,
                framesInFlight: 0,
                bytesInFlight: 0,
                sendRate: 1,
                sendBytes: 0,
                liveMessages: 0,
                liveBytes: 0,
                tracks: 0,
                deadlineHorizon: 0,
                idLength: 0
            },
            peaks: { liveMessages: 40 },
            held: { senders: 1 }
        });
    });

    it('holds a frame in flight until its admission resolves, and admits a frame it counts as refused (wiring condition 3)', async () => {
        const fixture = await createCapacityService({ limits: TWO_FRAME_LIMITS });
        let releaseAuthorization: () => void = () => undefined;
        const authorized = new Promise<void>((resolve) => {
            releaseAuthorization = resolve;
        });
        fixture.service.authorizeInboundMessagesWith({
            sendNacks: false,
            authorize: async () => {
                await authorized;
                return { authorized: true };
            }
        });

        const held = ['held-1', 'held-2'].map((msgId) => dispatchFrame(fixture, toRoomMessage(msgId)));
        await flushTurns();
        fixture.clock.epochMs += 1_000;
        const overLimit = dispatchFrame(fixture, toRoomMessage('over-limit'));
        await flushTurns();

        expect(fixture.counts.getCounts().wouldRefuse).toMatchObject({ frameRate: 0, framesInFlight: 1 });
        expect(fixture.counts.getCounts().peaks.framesInFlight).toBe(2);
        releaseAuthorization();
        await Promise.all([...held, overLimit]);
        await dispatchFrame(fixture, toRoomMessage('after-release'));
        expect(fixture.counts.getCounts().wouldRefuse.framesInFlight).toBe(1);
        for (const msgId of ['held-1', 'held-2', 'over-limit', 'after-release']) {
            await expect(readOwner(fixture, msgId)).resolves.toBeDefined();
        }
    });

    it('drops a closed connection\'s gate state and keeps its sender\'s state across the reconnect', async () => {
        const fixture = await createCapacityService({});
        for (let index = 0; index < 40; index += 1) {
            await dispatchFrame(fixture, toMessage(`before-${index}`));
        }
        expect(fixture.counts.getCounts().held).toEqual({ connections: 1, senders: 1 });

        fixture.server.dispatchConnectionClose(fixture.connection, 1000, 'reconnect');
        expect(fixture.counts.getCounts().held).toEqual({ connections: 0, senders: 1 });
        const reconnected = await connect(fixture.server);
        await fixture.server.dispatchConnectionMessage(reconnected, JSON.stringify(toMessage('after-reconnect')));

        expect(fixture.counts.getCounts().wouldRefuse.sendRate).toBe(1);
        expect(fixture.counts.getCounts().held).toEqual({ connections: 1, senders: 1 });
        await expect(readOwner(fixture, 'after-reconnect')).resolves.toBeDefined();
    });

    it('dates a deadline on the inbound admission\'s clock, not the outbound one (wiring condition 1)', async () => {
        const fixture = await createCapacityService({});
        const message: ALMessage = { ...toMessage('named-deadline'), constraints: { expiresAtMs: fixture.clock.epochMs + 10_000 } };

        expect((await fixture.service.acceptIncomingMessage(message, PEER_ID)).right?.kind).toBe('admitted');

        expect(fixture.counts.getCounts().peaks.farthestDeadlineAheadMs.data).toBe(10_000);
    });

    it('gives a message that names no deadline the retention of the store its lane writes it to (wiring condition 2)', async () => {
        const fixture = await createCapacityService({ volatileStores: 'with-volatile-lane' });

        await fixture.service.acceptIncomingMessage(toMessage('volatile'), PEER_ID);
        expect(fixture.counts.getCounts().peaks.farthestDeadlineAheadMs.data).toBe(VOLATILE_EFFECT_TTL_MS);

        const durable: ALMessage = { ...toMessage('durable'), qos: { durability: { algo: 'local-inbox' } } };
        expect((await fixture.service.acceptIncomingMessage(durable, PEER_ID)).right?.kind).toBe('admitted');
        expect(fixture.counts.getCounts().peaks.farthestDeadlineAheadMs.data).toBe(DURABLE_EFFECT_TTL_MS);
    });

    it('refuses to construct over figures that fail validation, naming each', async () => {
        const invalid: WsQueueBoxServerCapacityLimits = {
            ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
            sender: { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender, tracks: 0, idCharacters: -1 }
        };

        await expect(createCapacityService({ limits: invalid })).rejects.toThrow(/sender\.idCharacters.*sender\.tracks/);
    });
});

async function createCapacityService(input: CapacityServiceInput): Promise<CapacityServiceFixture> {
    const clock = { epochMs: Date.now() };
    const nowMs = () => clock.epochMs;
    const server = new JsonWebSocketServer();
    const connection = await connect(server);
    const engine = new InboxOutboxEngine();
    const workQueue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(workQueue), nowMs);
    const namespace = 'ws-server-capacity';
    const admissionStore = createALInboundAdmissionStore({
        namespace,
        nowMs,
        backend,
        orderingTrackTtlMs: 60 * 60_000,
        supersedenceTrackTtlMs: 5 * 60_000,
        retention: normalizeALRuntimeStoreRetention({ durableEffectTtlMs: DURABLE_EFFECT_TTL_MS }),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const counts = new WsQueueBoxServerCapacityCounts(input.limits ?? WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS);
    const service = new WsQueueBoxServerService({
        creationNow: Temporal.Now.instant,
        socket: server,
        name: 'server',
        qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
        targetResolver: { requiresFrozenAudience: () => false },
        readProducerProvenance: undefined,
        capturedRecipientEligibilityFilters: undefined,
        timers: createDefaultBackgroundTimers(),
        inboundRuntime: createDefaultALInboundRuntimeResources({
            selfPeerId: 'server',
            nowMs,
            workNowMs: Date.now,
            stores: { admissionStore, workQueue },
            volatileStores: input.volatileStores === undefined ? undefined : createVolatileStores(nowMs),
            queueEngine: engine,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_INBOX, Temporal.Now.instant())
        }),
        outboundRuntime: createDefaultALOutboundRuntimeResources({
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            nowMs: () => Date.now() - OUTBOUND_CLOCK_LAG_MS,
            queueEngine: engine
        }),
        receiptRecordStores: createInMemoryALReceiptRecordStores('server', Date.now),
        receiptLosses: new WsQueueBoxServerReceiptLosses(),
        capacityCounts: counts,
        isExemptSignal: () => false,
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        outboundDiagnostics: undefined,
        outboundSettlements: undefined,
        inboundDiagnostics: undefined,
        outboundDeliveryOutcome: undefined,
        deliveryDiagnostics: undefined,
        authorizeInboundMessage: Either.ofRight,
        readAuthenticatedConnectionScope: () => ({
            scope: { applicationId: 'app', workspaceId: 'workspace' },
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        }),
        forwardsRoomScopedMessages: true
    });
    engine.start();
    onTestFinished(async () => {
        await service.dispose();
        await engine.stop();
    });
    return { service, server, connection, counts, backend, namespace, clock };
}

function createVolatileStores(nowMs: () => number): ALVolatileInboundRuntimeStores {
    return createVolatileALInboundRuntimeStores({
        nowMs,
        namespace: 'ws-server-capacity-volatile',
        retention: { durableEffectTtlMs: VOLATILE_EFFECT_TTL_MS }
    }, undefined);
}

async function connect(server: JsonWebSocketServer): Promise<ConnectionContext> {
    const socket = new SimulatedWebSocket('ws://server');
    await socket.open();
    const connection = new ConnectionContext({ id: PEER_ID, socket });
    attachTestWebSocket(server, connection);
    return connection;
}

/** The production entry the Bun bridge calls for a frame; it resolves once every registered callback settled. */
function dispatchFrame(fixture: CapacityServiceFixture, message: ALMessage): Promise<void> {
    return fixture.server.dispatchConnectionMessage(fixture.connection, JSON.stringify(message));
}

async function flushTurns(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) {
        await Promise.resolve();
    }
}

async function readOwner(fixture: CapacityServiceFixture, msgId: string): Promise<ALInboundMessageOwner | undefined> {
    return await readALInboundMessageOwner({
        database: fixture.backend,
        namespace: fixture.namespace,
        msgId,
        senderId: PEER_ID
    });
}

function toMessage(msgId: string): ALMessage {
    const message = createIncomingMessage();
    return { ...message, id: { ...message.id, msgId } };
}

function toRoomMessage(msgId: string): ALMessage {
    const message = createRoomMessage();
    return { ...message, id: { ...message.id, msgId } };
}
