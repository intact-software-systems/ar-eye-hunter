import { Temporal } from '@js-temporal/polyfill';
import { onTestFinished, vi } from 'vitest';

import { AL_WS_SERVER_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_NACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { parseALControlMessage, type ALNackPayload } from '@shared/al-contracts/al-control.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import {
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALInboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALInboundAdmissionStore,
    type ALInboundAdmissionStore,
    type ALInboundMessageOwner
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALVolatileInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { readALInboundMessageOwner } from '@shared/alm/inbound/al-inbound-source-validation.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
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
import type { WsQueueBoxServerClusterPublication } from '@shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts';
import type { WsServerTargetResolver } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';
import { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { decodeSentALMessage } from '../../al-contracts/wire-form/decode-sent-al-message.ts';
import { SimulatedWebSocket } from '../../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../websocket/attach-test-web-socket.ts';
import { createIncomingMessage, createRoomMessage } from '../ws-queue-box-server-ingress-fixture.ts';

export const PEER_ID = 'session-1';
export const DURABLE_EFFECT_TTL_MS = 123_000;
export const VOLATILE_EFFECT_TTL_MS = 45_000;
/** The outbound clock runs this far behind the inbound one, so a gate that read it would date every deadline later. */
const OUTBOUND_CLOCK_LAG_MS = 600_000;
/** Two frames a second with a burst of two, and two frames in flight. */
export const TWO_FRAME_LIMITS: WsQueueBoxServerCapacityLimits = {
    ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    connection: {
        ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection,
        frameRate: { perSecond: 2, burst: 2 },
        framesInFlight: 2
    }
};

export interface CapacityServiceFixture {
    readonly service: WsQueueBoxServerService;
    readonly server: JsonWebSocketServer;
    readonly connection: ConnectionContext;
    /** The first connection's socket: every frame the server writes to it. */
    readonly socket: SimulatedWebSocket;
    readonly counts: WsQueueBoxServerCapacityCounts;
    readonly backend: InMemoryAdmissionBackend;
    readonly admissionStore: ALInboundAdmissionStore;
    /** The inbound work queue, which holds a retained message's pending admission. */
    readonly workQueue: InMemoryQueueBox;
    /** The outbound admission's state: its rows and its queue box, where a cluster outbox row would land. */
    readonly outbound: ALAdmissionMemoryState;
    readonly namespace: string;
    /** Disposes the service once; the test's teardown calls it too. */
    readonly dispose: () => Promise<void>;
    /** The inbound admission's clock, which the test moves. */
    readonly clock: { epochMs: number; };
}

export interface CapacityServiceInput {
    readonly limits?: WsQueueBoxServerCapacityLimits;
    readonly volatileStores?: 'with-volatile-lane';
    /** Whom the server resolves a peer's sockets to; the connection of the same id when absent. */
    readonly targetResolver?: WsServerTargetResolver;
    /** The cluster publisher the service is built with; a single instance's none when absent. */
    readonly clusterPublisher?: WsQueueBoxServerClusterPublication.Publisher;
}

export async function createCapacityService(input: CapacityServiceInput): Promise<CapacityServiceFixture> {
    const clock = { epochMs: Date.now() };
    const nowMs = () => clock.epochMs;
    const server = new JsonWebSocketServer();
    const { connection, socket } = await connect(server);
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
    const outboundNowMs = () => Date.now() - OUTBOUND_CLOCK_LAG_MS;
    const outbound = createInMemoryALAdmissionState(
        new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(outboundNowMs()))
    );
    const counts = new WsQueueBoxServerCapacityCounts(input.limits ?? WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS);
    const service = new WsQueueBoxServerService({
        creationNow: Temporal.Now.instant,
        receiptObserver: undefined,
        dequeueTiming: undefined,
        socket: server,
        name: 'server',
        qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
        targetResolver: input.targetResolver ?? { requiresFrozenAudience: () => false },
        readProducerProvenance: undefined,
        capturedRecipientEligibilityFilters: undefined,
        clusterPublisher: input.clusterPublisher,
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
            nowMs: outboundNowMs,
            queueEngine: engine,
            stores: createDefaultInMemoryALOutboundRuntimeStores({
                nowMs: outboundNowMs,
                decodePrepared: decodeWsQueueBoxServerPreparedMessage,
                outboundBackend: new InMemoryAdmissionBackend(outbound, outboundNowMs)
            })
        }),
        receiptRecordStores: createInMemoryALReceiptRecordStores('server', Date.now),
        receiptLosses: new WsQueueBoxServerReceiptLosses(),
        capacityCounts: counts,
        isExemptSignal: () => false,
        parkLosses: new ALInboundParkLosses(),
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
    let disposed: Promise<void> | undefined;
    const dispose = () => disposed ??= service.dispose();
    onTestFinished(async () => {
        await dispose();
        await engine.stop();
    });
    return {
        service,
        server,
        connection,
        socket,
        counts,
        backend,
        admissionStore,
        workQueue,
        outbound,
        namespace,
        clock,
        dispose
    };
}

function createVolatileStores(nowMs: () => number): ALVolatileInboundRuntimeStores {
    return createVolatileALInboundRuntimeStores({
        nowMs,
        namespace: 'ws-server-capacity-volatile',
        retention: { durableEffectTtlMs: VOLATILE_EFFECT_TTL_MS }
    }, undefined);
}

export async function connect(
    server: JsonWebSocketServer
): Promise<{ readonly connection: ConnectionContext; readonly socket: SimulatedWebSocket; }> {
    const socket = new SimulatedWebSocket('ws://server');
    await socket.open();
    const connection = new ConnectionContext({ id: PEER_ID, socket });
    attachTestWebSocket(server, connection);
    return { connection, socket };
}

/** The production entry the Bun bridge calls for a frame; it resolves once every registered callback settled. */
export async function dispatchFrame(fixture: CapacityServiceFixture, message: ALMessage): Promise<void> {
    await fixture.server.dispatchConnectionMessage(fixture.connection, JSON.stringify(message));
}

/** The NACKs the server wrote to a socket, in order. */
export function readNacks(socket: SimulatedWebSocket): readonly ALNackPayload[] {
    return socket.sent
        .map((frame) => decodeSentALMessage(frame))
        .filter((message) => message.payload.typeId === AL_CONTROL_NACK_TYPE_ID)
        .flatMap((message) => {
            const control = parseALControlMessage(message);
            return control?.type === 'nack' ? [control.payload] : [];
        });
}

/** Holds every admission at its store read until the returned release runs, after the gates have judged it. */
export function holdAdmissions(admissionStore: ALInboundAdmissionStore): () => void {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });
    const readIncomingMessage = admissionStore.readIncomingMessage.bind(admissionStore);
    vi.spyOn(admissionStore, 'readIncomingMessage').mockImplementation(async (input) => {
        await released;
        return await readIncomingMessage(input);
    });
    return release;
}

export async function flushTurns(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) {
        await Promise.resolve();
    }
}

export async function readOwner(
    fixture: CapacityServiceFixture,
    msgId: string
): Promise<ALInboundMessageOwner | undefined> {
    return await readALInboundMessageOwner({
        database: fixture.backend,
        namespace: fixture.namespace,
        msgId,
        senderId: PEER_ID
    });
}

export function toMessage(msgId: string): ALMessage {
    const message = createIncomingMessage();
    return { ...message, id: { ...message.id, msgId } };
}

export function toRoomMessage(msgId: string): ALMessage {
    const message = createRoomMessage();
    return { ...message, id: { ...message.id, msgId } };
}
