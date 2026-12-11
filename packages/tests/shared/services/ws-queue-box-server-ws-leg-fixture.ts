import { expect } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import {
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';

import {
    createOutboundTestRuntimeFor,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner,
    type SharedHeadCarrierStores
} from '../alm/outbound-runtime-test-fixture.ts';
import type { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import {
    connect,
    createBridgeBus,
    createClusterInstance,
    createReceiptClusterState,
    createReceiptInstanceStores,
    type ClusterInstance
} from './ws-queue-box-server-receipt-fixture.ts';

export const WS_LEG_ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
export const WS_LEG_ORIGIN = 'origin';

/** One WS server instance whose room holds the origin and one member, its engine not started. */
export interface WsLegServer {
    readonly instance: ClusterInstance;
    readonly peer: SimulatedWebSocket;
    /** Each copy the origin handed the server, in the order the server admitted them. */
    readonly accepted: ALMessage[];
}

export async function createWsLegServer(): Promise<WsLegServer> {
    const instance = await createClusterInstance({
        name: 'server',
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage }),
        ...createReceiptInstanceStores(createReceiptClusterState(Date.now), Date.now),
        inboundVolatileStores: undefined,
        receiptObserver: undefined,
        roomView: { inSync: true },
        bus: createBridgeBus(),
        publisherId: 'server',
        engine: new InboxOutboxEngine(),
        roomPeerIds: [WS_LEG_ORIGIN, 'peer']
    });
    await connect(instance, WS_LEG_ORIGIN);
    const peer = await connect(instance, 'peer');
    return { instance, peer, accepted: [] };
}

/** What the wire does with one copy the origin's WS pair hands it. */
export type WsLegCopyFate = 'delivered' | 'lost' | 'not-ready';

export interface WsLegOrigin {
    readonly runtime: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    readonly stores: SharedHeadCarrierStores;
}

/** The session's WS pair beside its RTC recording carrier, handing each copy to the server as `readFate` decides. */
export function createWsLegOrigin(server: WsLegServer, readFate: (msgId: string) => WsLegCopyFate): WsLegOrigin {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(WS_LEG_ORIGIN, backend);
    const runtime = createOutboundTestRuntimeFor({
        stores: stores.ws,
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        ),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(WS_LEG_ORIGIN),
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            const copy = lifecycle.canonicalMessage;
            const fate = readFate(copy.id.msgId);
            if (fate === 'not-ready') {
                return { status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 };
            }
            if (fate === 'delivered') {
                const accepted = await server.instance.service.acceptIncomingMessage(copy, WS_LEG_ORIGIN);
                expect(accepted).toMatchObject({ right: { kind: 'admitted' } });
                server.accepted.push(copy);
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return { runtime, stores };
}
