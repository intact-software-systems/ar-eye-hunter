import { expect } from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage, type ALParsedControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import {
    createDefaultInMemoryALOutboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import { AL_SUBMISSION_NOT_READY_RETRY_MS } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { acceptWsQueueBoxClientControlMessage } from '@shared/services/ws-queue-box-client/ws-queue-box-client-receipt-tracking.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';

import {
    createOutboundTestRuntimeFor,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner,
    drainOutboundWorkDueNow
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

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
/** The browser session whose sends cross the link. */
export const LOSSY_LINK_ORIGIN = 'origin';
/** The room's other member, whose socket the link reads. */
export const LOSSY_LINK_PEER = 'peer';

/** The WS server the link writes to, with both members' sockets open on it. */
export interface LossyLinkServer {
    readonly instance: Pick<ClusterInstance, 'service'>;
    readonly originSocket: SimulatedWebSocket;
    readonly peer: SimulatedWebSocket;
}

export interface SendSpec {
    readonly supersedenceKey?: string;
    readonly ttlMs?: number;
    readonly ack?: 'none' | 'receiver';
}

export interface LossyLink {
    send(seq: number, spec?: SendSpec): Promise<void>;
    /** Runs the origin's due work and hands it the server's controls for `ms`. */
    run(ms: number): Promise<void>;
    /** Each message's carrier prior as its first copy on the wire stated it. */
    carrierPriorSeqs(): Readonly<Record<string, number | undefined>>;
    /** Runs the link once, then the chat messages the room's other member received, in order. */
    receivedByPeer(): Promise<readonly string[]>;
    /** Ends the loss of a message's frames: its next send or repair reaches the server. */
    heal(msgId: string): void;
    /** Hands the server, now, the first copy of a message whose frames were lost. */
    deliverLost(msgId: string): Promise<void>;
    /** The deadline the first copy of a sent message states. */
    expiresAtMs(msgId: string): number;
    /** Closes the origin's socket: the carrier refuses each send as not ready until it opens. */
    closeSocket(): void;
    openSocket(): void;
    /** Opens the closed socket once the carrier has refused `msgId` again, so every other queued send is written first. */
    openSocketAfterRefusing(msgId: string): void;
    /** Hands each chat message the server delivers to its own consumer, `consume`. */
    consumeAtServer(consume: (msg: ALMessage) => Promise<void>): void;
}

/**
 * The origin's WS pair beside its RTC carrier, writing to the WS server; each named message loses that many frames, and
 * the server's receipts for each message in `lostReceiptsOf` never reach the origin. The origin orders its sends on
 * `orderingKey`.
 */
export async function createLossyLink(
    losses: Readonly<Record<string, number>>,
    lostReceiptsOf: readonly string[],
    orderingKey = 'chat'
): Promise<LossyLink> {
    return createLossyLinkTo(await createInMemoryLossyLinkServer(), { losses, lostReceiptsOf, orderingKey });
}

/** What a link loses, and the ordering key the origin sends under. */
export interface LossyLinkInput {
    readonly losses: Readonly<Record<string, number>>;
    readonly lostReceiptsOf: readonly string[];
    readonly orderingKey: string;
}

/** `createLossyLink` over a server the caller built, on whichever stores it chose. */
export function createLossyLinkTo(server: LossyLinkServer, input: LossyLinkInput): LossyLink {
    const { losses, lostReceiptsOf, orderingKey } = input;
    let socketOpen = true;
    let opensAfterRefusing: string | undefined;
    const remainingLosses = new Map(Object.entries(losses));
    const carrierPriorSeqs: Record<string, number | undefined> = {};
    const firstCopies = new Map<string, ALMessage>();
    const stores = createSharedHeadCarrierStores(
        LOSSY_LINK_ORIGIN,
        new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now)
    );
    const runtime = createOutboundTestRuntimeFor({
        stores: stores.ws,
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        ),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(LOSSY_LINK_ORIGIN),
        planRepairMessage: undefined,
        hopPeerIds: ['server'],
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            if (!socketOpen) {
                socketOpen = lifecycle.canonicalMessage.id.msgId === opensAfterRefusing;
                return { status: 'not-ready', submissionAttempted: false, retryAfterMs: AL_SUBMISSION_NOT_READY_RETRY_MS };
            }
            const copy = lifecycle.canonicalMessage;
            carrierPriorSeqs[copy.id.msgId] ??= copy.ordering?.carrierPriorSeq;
            if (!firstCopies.has(copy.id.msgId)) {
                firstCopies.set(copy.id.msgId, copy);
            }
            const remaining = remainingLosses.get(copy.id.msgId) ?? 0;
            remainingLosses.set(copy.id.msgId, remaining - 1);
            if (remaining <= 0) {
                expect(await server.instance.service.acceptIncomingMessage(copy, LOSSY_LINK_ORIGIN)).toMatchObject({ right: {} });
            }
            return { status: 'sent', submissionAttempted: true };
        }
    });
    let answeredFrames = 0;
    const runOnce = async () => {
        for (; answeredFrames < server.originSocket.sent.length; answeredFrames += 1) {
            const message = decodePersistedALMessage(server.originSocket.sent[answeredFrames]!);
            const control = decodeALControlMessage(message).right;
            if (control !== undefined && !lostReceiptsOf.some((msgId) => isReceiptFor(control, msgId))) {
                await acceptWsQueueBoxClientControlMessage(runtime, message);
            }
        }
        await drainOutboundWorkDueNow(runtime, stores.ws);
    };
    const run = async (ms: number) => {
        for (const until = Date.now() + ms; Date.now() < until;) {
            await runOnce();
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    };
    return {
        send: async (seq, spec = {}) => {
            const admitted = await runtime.enqueueIfAbsent(createChatMessage(seq, spec, orderingKey));
            expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
            await runOnce();
        },
        run,
        heal: (msgId) => {
            remainingLosses.set(msgId, 0);
        },
        carrierPriorSeqs: () => carrierPriorSeqs,
        deliverLost: async (msgId) => {
            expect(await server.instance.service.acceptIncomingMessage(firstCopies.get(msgId)!, LOSSY_LINK_ORIGIN))
                .toMatchObject({ right: {} });
        },
        expiresAtMs: (msgId) => firstCopies.get(msgId)!.constraints!.expiresAtMs!,
        closeSocket: () => {
            socketOpen = false;
            opensAfterRefusing = undefined;
        },
        openSocket: () => {
            socketOpen = true;
        },
        openSocketAfterRefusing: (msgId) => {
            opensAfterRefusing = msgId;
        },
        consumeAtServer: (consume) => {
            server.instance.service.onInboxMessageDo('chat.message.v1', { onMessage: consume });
        },
        receivedByPeer: async () => {
            await runOnce();
            return toReceivedChatIds(server.peer);
        }
    };
}

function isReceiptFor(control: ALParsedControlMessage, msgId: string): boolean {
    return control.type === 'receipt' && control.payload.msgId === msgId;
}

function toReceivedChatIds(peer: SimulatedWebSocket): readonly string[] {
    const msgIds = peer.sent.map((frame) => decodePersistedALMessage(frame).id.msgId);
    return [...new Set(msgIds.filter((msgId) => msgId.startsWith('chat-')))];
}

async function createInMemoryLossyLinkServer(): Promise<LossyLinkServer> {
    const engine = new InboxOutboxEngine();
    const instance = await createClusterInstance({
        name: 'server',
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage }),
        ...createReceiptInstanceStores(createReceiptClusterState(Date.now), Date.now),
        inboundVolatileStores: undefined,
        receiptObserver: undefined,
        roomView: { inSync: true },
        bus: createBridgeBus(),
        publisherId: 'server',
        engine,
        roomPeerIds: [LOSSY_LINK_ORIGIN, LOSSY_LINK_PEER]
    });
    const originSocket = await connect(instance, LOSSY_LINK_ORIGIN);
    const peer = await connect(instance, LOSSY_LINK_PEER);
    engine.start();
    return { instance, originSocket, peer };
}

/** The origin's ordered chat send in the room, at the browser's lane-send defaults unless `spec` says: `ack: 'none'`, 30 s. */
function createChatMessage(seq: number, spec: SendSpec, orderingKey: string): ALMessage {
    const { supersedenceKey } = spec;
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: LOSSY_LINK_ORIGIN,
        route: newALRoute('room.chat', ROOM.groupId, 'chat'),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { seq },
        options: {
            groupRef: ROOM,
            ttlMs: spec.ttlMs ?? 30_000,
            ack: spec.ack ?? 'none',
            reliability: 'at-least-once',
            ordering: { orderingKey },
            ...(supersedenceKey === undefined
                ? {}
                : { qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey } } } })
        }
    });
    return { ...message, id: { ...message.id, msgId: `chat-${seq}` } };
}
