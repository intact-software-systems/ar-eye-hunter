import { Temporal } from '@js-temporal/polyfill';
import { onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend,
    type ALAdmissionMemoryState
} from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore, type ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import type { WsQueueBoxServerReceiptObserver } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-observation.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

export interface ServerIngressFixture {
    readonly service: WsQueueBoxServerService;
    readonly engine: InboxOutboxEngine;
    readonly server: JsonWebSocketServer;
    readonly socket: SimulatedWebSocket;
    readonly admission: ALAdmissionMemoryState;
    readonly backend: InMemoryAdmissionBackend;
    readonly admissionStore: ALInboundAdmissionStore;
    readonly delivered: ALMessage[];
    /** The parks the service loses; no inbound diagnostics sink is composed beside it. */
    readonly parkLosses: ALInboundParkLosses;
}

/**
 * The ruled defaults with an ordered track rate no test sends reach, 1,000 a second (burst 1,000), the figure the
 * harness raises the browser's own check to: for a test that sends one track's messages back to back.
 */
export const UNREACHED_TRACK_RATE_CAPACITY_LIMITS: WsQueueBoxServerCapacityLimits = {
    ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    sender: {
        ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender,
        trackSendRate: { perSecond: 1_000, burst: 1_000 }
    }
};

/** What a test may give the server beyond its authorizer and its one session. */
export interface ServerIngressFixtureOptions {
    readonly readAuthenticatedConnectionScope?: WsQueueBoxServerService.Input['readAuthenticatedConnectionScope'];
    /** The figures its capacity gates judge by; the ruled defaults when absent. */
    readonly capacityLimits?: WsQueueBoxServerCapacityLimits;
    /** Records each socket decision and receipt fact the server reports; none is observed when absent. */
    readonly inboundVolatileStores?: WsQueueBoxServerService.Input['inboundVolatileStores'];
    readonly inboundDiagnostics?: WsQueueBoxServerService.Input['inboundDiagnostics'];
    readonly receiptObserver?: WsQueueBoxServerReceiptObserver;
    /** The messages the sender gate charges nothing; none when absent. */
    readonly isExemptSignal?: WsQueueBoxServerService.Input['isExemptSignal'];
}

export async function createServerIngressFixture(
    authorizeInboundMessage?: WsQueueBoxServerService.Input['authorizeInboundMessage'],
    peerId = 'session-1',
    options: ServerIngressFixtureOptions = {}
): Promise<ServerIngressFixture> {
    const readAuthenticatedConnectionScope = options.readAuthenticatedConnectionScope ?? (() => ({
        scope: { applicationId: 'app', workspaceId: 'workspace' },
        expiresAtEpochMs: Date.now() + 60_000
    }));
    const server = new JsonWebSocketServer();
    const socket = new SimulatedWebSocket('ws://server');
    await socket.open();
    attachTestWebSocket(server, new ConnectionContext({ id: peerId, socket }));
    const nowMs = Date.now;
    vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.fromEpochMilliseconds(nowMs()));
    const admission = createInMemoryALAdmissionState(new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs())));
    const engine = new InboxOutboxEngine();
    engine.start();
    const backend = new InMemoryAdmissionBackend(admission, nowMs);
    const admissionStore = createALInboundAdmissionStore({
        namespace: 'ws-server-ingress',
        nowMs,
        backend,
        orderingTrackTtlMs: 300000,
        supersedenceTrackTtlMs: 300000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const parkLosses = new ALInboundParkLosses();
    const input: WsQueueBoxServerService.Input = {
        outbox: new InMemoryQueueBox(new Map()),
        socket: server,
        name: 'server',
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolveBroadcastRecipients: () => [...server.connections.keys()].map((peerId) => ({ peerId, connectionId: peerId }))
        },
        authorizeInboundMessage,
        readAuthenticatedConnectionScope,
        inboundStores: { admissionStore, workQueue: admission.workQueue },
        inboundVolatileStores: options.inboundVolatileStores,
        queueEngine: engine,
        parkLosses,
        capacityCounts: options.capacityLimits === undefined
            ? undefined
            : new WsQueueBoxServerCapacityCounts(options.capacityLimits),
        inboundDiagnostics: options.inboundDiagnostics,
        receiptObserver: options.receiptObserver,
        isExemptSignal: options.isExemptSignal
    };
    const service = createDefaultWsQueueBoxServerService(input);
    const delivered: ALMessage[] = [];
    service.onAnyInboxMessageDo('observer', {
        onMessage: async (message) => {
            delivered.push(message);
        }
    });
    onTestFinished(async () => {
        const cleanup = await Promise.allSettled([service.dispose(), engine.stop()]);
        vi.restoreAllMocks();
        const failure = cleanup.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    return { service, engine, server, socket, admission, backend, admissionStore, delivered, parkLosses };
}

export function createIncomingMessage(): ALMessage {
    return {
        id: { v: 4, msgId: 'message-1', ts: 1, senderId: 'session-1', traceId: 'trace-ws-queue-box-server-ingress-fixture' },
        route: { topicId: 'topic', resourceId: 'resource', contextId: 'context' },
        payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' }
    };
}

export function createRoomMessage(): ALMessage {
    return {
        ...createIncomingMessage(),
        route: { topicId: 'room.notification', resourceId: 'resource', contextId: 'room-1' },
        targets: { mode: 'broadcast', scope: 'room', groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' } }
    };
}
