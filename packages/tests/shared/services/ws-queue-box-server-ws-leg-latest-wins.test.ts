import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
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
    runOutboundWorkTask
} from '../alm/outbound-runtime-test-fixture.ts';
import type { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import {
    connect,
    countCopies,
    createBridgeBus,
    createClusterInstance,
    createReceiptClusterState,
    createReceiptInstanceStores,
    type ClusterInstance
} from './ws-queue-box-server-receipt-fixture.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const ORIGIN = 'origin';

describe('a browser origin\'s WS-leg latest-wins send superseded before the socket took it', () => {
    it('lets the WS server deliver the replacement to a member: the superseded send is not awaited', async () => {
        const server = await createServer();
        const refused = new Set<string>();
        const origin = createWsLegOrigin(server, refused);
        await sendAndRun(origin, createPoseFrame(1));
        await expect.poll(() => countCopies(server.peer, 'pose-1')).toBe(1);

        refused.add('pose-2');
        await sendAndRun(origin, createPoseFrame(2));
        await sendAndRun(origin, createPoseFrame(3));

        expect(server.accepted.map((copy) => [copy.id.msgId, copy.ordering?.carrierPriorSeq])).toEqual([
            ['pose-1', 0],
            ['pose-3', 2]
        ]);
        // Past the first gap renewal (1 s, stretched at most 1.5 times): a hold that asked the origin would have asked.
        await expect.poll(() => countCopies(server.peer, 'pose-3'), { timeout: 2_000 }).toBe(1);
        expect(countCopies(server.peer, 'pose-2')).toBe(0);
    });
});

interface WsLegServer {
    readonly instance: ClusterInstance;
    readonly peer: SimulatedWebSocket;
    /** Each copy the origin handed the server, in the order the server admitted them. */
    readonly accepted: ALMessage[];
}

async function createServer(): Promise<WsLegServer> {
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
        roomPeerIds: [ORIGIN, 'peer']
    });
    await connect(instance, ORIGIN);
    const peer = await connect(instance, 'peer');
    engine.start();
    return { instance, peer, accepted: [] };
}

interface WsLegOrigin {
    readonly runtime: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
}

/** The session's WS pair beside its RTC recording carrier, handing each copy to the server unless `refused` names it. */
function createWsLegOrigin(server: WsLegServer, refused: ReadonlySet<string>): WsLegOrigin {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(ORIGIN, backend);
    const runtime = createOutboundTestRuntimeFor({
        stores: stores.ws,
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        ),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(ORIGIN),
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            if (refused.has(lifecycle.canonicalMessage.id.msgId)) {
                return { status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 };
            }
            const accepted = await server.instance.service.acceptIncomingMessage(lifecycle.canonicalMessage, ORIGIN);
            expect(accepted).toMatchObject({ right: { kind: 'admitted' } });
            server.accepted.push(lifecycle.canonicalMessage);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return { runtime };
}

async function sendAndRun(origin: WsLegOrigin, message: ALMessage): Promise<void> {
    const admitted = await origin.runtime.enqueueIfAbsent(message);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await runOutboundWorkTask(origin.runtime);
}

/** Sequence `seq` of the origin's latest-wins pose track in the room: every frame replaces the one before it. */
function createPoseFrame(seq: number): ALMessage {
    const message = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: ORIGIN,
            route: newALRoute('room.pose', ROOM.groupId, 'pose'),
            scope: 'room',
            typeId: 'pose.frame.v1',
            resource: { seq },
            options: {
                groupRef: ROOM,
                ttlMs: 30_000,
                ack: 'none',
                ordering: { orderingKey: 'pose' },
                qos: { supersedence: { algo: 'latest-wins' } }
            }
        }
    );
    return { ...message, id: { ...message.id, msgId: `pose-${seq}` } };
}
