import { expect, vi } from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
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
import { acceptWsQueueBoxClientControlMessage } from '@shared/services/ws-queue-box-client/ws-queue-box-client-receipt-tracking.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';

import {
    createOutboundTestRuntimeFor,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner,
    drainOutboundWorkDueNow,
    type SharedHeadCarrierStores
} from '../alm/outbound-runtime-test-fixture.ts';
import type { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import {
    connect,
    createBridgeBus,
    createClusterInstance,
    createReceiptClusterState,
    createReceiptInstanceStores,
    settleQueueEngine,
    type ClusterInstance
} from './ws-queue-box-server-receipt-fixture.ts';

export const WS_LEG_ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
export const WS_LEG_ORIGIN = 'origin';

/** One WS server instance whose room holds the origin and one member, its engine not started. */
export interface WsLegServer {
    readonly instance: ClusterInstance;
    readonly peer: SimulatedWebSocket;
    /** The origin's socket, carrying the server's receipts and gap requests back to the origin. */
    readonly originSocket: SimulatedWebSocket;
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
    const originSocket = await connect(instance, WS_LEG_ORIGIN);
    const peer = await connect(instance, 'peer');
    return { instance, peer, originSocket, accepted: [] };
}

/** How long the origin's WS pair waits to try again a copy the socket was not ready to take. */
export const WS_LEG_NOT_READY_RETRY_MS = 60_000;

/** What the wire does with one copy the origin's WS pair hands it. */
export type WsLegCopyFate = 'delivered' | 'lost' | 'not-ready';

export interface WsLegOrigin {
    readonly runtime: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    readonly stores: SharedHeadCarrierStores;
    /** Hands the origin each receipt and gap request the server wrote to its socket since the last call. */
    readonly acceptServerControls: () => Promise<void>;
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
                return { status: 'not-ready', submissionAttempted: false, retryAfterMs: WS_LEG_NOT_READY_RETRY_MS };
            }
            if (fate === 'delivered') {
                const accepted = await server.instance.service.acceptIncomingMessage(copy, WS_LEG_ORIGIN);
                expect(accepted).toMatchObject({ right: { kind: 'admitted' } });
                server.accepted.push(copy);
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    let readFrames = 0;
    const acceptServerControls = async () => {
        while (readFrames < server.originSocket.sent.length) {
            const frame = server.originSocket.sent[readFrames]!;
            readFrames += 1;
            await acceptWsQueueBoxClientControlMessage(runtime, decodePersistedALMessage(frame));
        }
    };
    return { runtime, stores, acceptServerControls };
}

/** How far one step of a faked clock moves, well inside the shortest gap renewal interval (1 s). */
const WS_LEG_CLOCK_STEP_MS = 250;

/** The origin admits `message` and hands what it has due to the wire. */
export async function sendWsLegCopy(origin: WsLegOrigin, message: ALMessage): Promise<void> {
    const admitted = await origin.runtime.enqueueIfAbsent(message);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await drainOutboundWorkDueNow(origin.runtime, origin.stores.ws);
}

/**
 * Moves a faked `Date` to `epochMs` a step at a time, running what each side has due at every step: each gap timer of
 * the server arms the next one when it runs, so the schedule is walked, not jumped.
 */
export async function stepWsLegClockTo(server: WsLegServer, origin: WsLegOrigin, epochMs: number): Promise<void> {
    for (let at = Math.min(Date.now() + WS_LEG_CLOCK_STEP_MS, epochMs);; at = Math.min(at + WS_LEG_CLOCK_STEP_MS, epochMs)) {
        vi.setSystemTime(at);
        await origin.acceptServerControls();
        await drainOutboundWorkDueNow(origin.runtime, origin.stores.ws);
        await settleQueueEngine(server.instance.engine);
        if (at === epochMs) {
            return;
        }
    }
}

/** Each copy the server admitted, with the lower WS send it named. */
export function readWsLegCarrierPriors(server: WsLegServer): readonly (readonly [string, number | undefined])[] {
    return server.accepted.map((copy) => [copy.id.msgId, copy.ordering?.carrierPriorSeq] as const);
}

/**
 * The chat sends the member's socket received, in the order each first reached it: a receipted send the member never
 * acknowledges reaches it again.
 */
export function readWsLegChatCopies(socket: SimulatedWebSocket): readonly string[] {
    const msgIds = socket.sent.map((frame) => decodePersistedALMessage(frame).id.msgId).filter((msgId) => msgId.startsWith('chat-'));
    return [...new Set(msgIds)];
}

/** An ordered chat send of the origin in the room, with its own lifetime, unreceipted unless it asks the receiver's. */
export function createWsLegChatMessage(seq: number, ttlMs: number, ack: 'none' | 'receiver' = 'none'): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: WS_LEG_ORIGIN,
        route: newALRoute('room.chat', WS_LEG_ROOM.groupId, 'chat'),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { seq },
        options: { groupRef: WS_LEG_ROOM, ttlMs, ack, reliability: 'at-least-once', ordering: { orderingKey: 'chat' } }
    });
    return { ...message, id: { ...message.id, msgId: `chat-${seq}` } };
}
