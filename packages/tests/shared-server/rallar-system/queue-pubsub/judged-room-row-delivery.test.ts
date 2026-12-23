import { describe, expect, it, onTestFinished } from 'vitest';

import { createQueueBoxPubSubOutboxPublisher, installQueueBoxPubSubBridge } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsCapturedRecipientEligibilityFilters, WsServerTargetResolver } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import { createGroupSnapshot } from '../websocket/ws-topic-room-authorizer-fixture.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };

/**
 * A room row is judged once, at its dequeue, from durable presence (D568); every process then sends its own copies
 * and picks their recipients from the room list it holds in memory, which another process's change reaches later.
 */
describe('the delivery of a judged room row across two processes', () => {
    it.each(['dequeuing', 'receiving'] as const)('reaches every session the dequeue kept, on the %s process', async (process) => {
        const cluster = await createJudgedRoomCluster({ roomList: ['alice', 'bob'], durablyLive: ['alice', 'bob'] });
        const alice = cluster[process].connect('alice');
        const bob = cluster[process].connect('bob');

        await cluster.deliver({ admitted: ['alice', 'bob'] });

        expect({ alice: alice.sent.length, bob: bob.sent.length }).toEqual({ alice: 1, bob: 1 });
    });

    it('reaches a session that was just added, beside one the dequeue dropped', async () => {
        const cluster = await createJudgedRoomCluster({ roomList: ['alice', 'bob', 'carol'], durablyLive: ['alice', 'carol'] });
        const carol = cluster.receiving.connect('carol');

        await cluster.deliver({ admitted: ['alice', 'bob', 'carol'] });

        expect(carol.sent).toHaveLength(1);
    });

    it('reaches a kept session on the process it has just reconnected to', async () => {
        const cluster = await createJudgedRoomCluster({ roomList: ['alice', 'bob'], durablyLive: ['alice', 'bob'] });
        const old = cluster.dequeuing.connect('bob');
        old.close();
        const reconnected = cluster.receiving.connect('bob', 'newer-connection');

        await cluster.deliver({ admitted: ['alice', 'bob'] });

        expect({ old: old.sent.length, reconnected: reconnected.sent.length }).toEqual({ old: 0, reconnected: 1 });
    });

    it('reaches a dropped session whose connection opens after the send, from a copy held without the judgement', async () => {
        const cluster = await createJudgedRoomCluster({ roomList: ['alice', 'bob'], durablyLive: ['alice'] });
        cluster.receiving.expectConnection('bob');

        await cluster.deliver({ admitted: ['alice', 'bob'] });
        const opened = cluster.receiving.connect('bob');

        await expect.poll(() => opened.sent.length).toBe(1);
    });

    it('reaches a dropped session whose room presence was declared again between the dequeue and the send', async () => {
        const cluster = await createJudgedRoomCluster({ roomList: ['alice', 'bob'], durablyLive: ['alice'] });
        const reconnected = cluster.receiving.connect('bob', 'newer-connection');

        await cluster.deliver({
            admitted: ['alice', 'bob'],
            beforeNotice: () => cluster.receiving.listPresence('bob', 'newer-connection')
        });

        expect(reconnected.sent).toHaveLength(1);
    });

    it.each(['dequeuing', 'receiving'] as const)(
        'reaches a dropped session on the %s process once it has a newer connection than the one its listed presence names',
        async (process) => {
            // The socket opens before the page declares its room presence again, so the database has no live session yet.
            const cluster = await createJudgedRoomCluster({ roomList: ['alice', 'bob'], durablyLive: ['alice'] });
            const reconnected = cluster[process].connect('bob', 'newer-connection');

            await cluster.deliver({ admitted: ['alice', 'bob'] });

            expect(reconnected.sent).toHaveLength(1);
        }
    );

    it('reaches a dropped session that was resolved from no room list, since nothing names the connection it was judged on', async () => {
        const cluster = await createJudgedRoomCluster({ roomList: undefined, durablyLive: ['alice'] });
        const bob = cluster.receiving.connect('bob');

        await cluster.deliver({ admitted: ['alice', 'bob'] });

        expect(bob.sent).toHaveLength(1);
    });

    it.each(['dequeuing', 'receiving'] as const)(
        'sends nothing to a session the dequeue dropped, which the room list of the %s process still names',
        async (process) => {
            const cluster = await createJudgedRoomCluster({ roomList: ['alice', 'bob'], durablyLive: ['alice'] });
            const alice = cluster[process].connect('alice');
            const bob = cluster[process].connect('bob');

            await cluster.deliver({ admitted: ['alice', 'bob'] });

            expect({ alice: alice.sent.length, bob: bob.sent.length }).toEqual({ alice: 1, bob: 0 });
            expect(cluster.reads).toEqual(['durable']);
        }
    );
});

interface JudgedRoomClusterInput {
    /** The room's sessions as both processes hold them in memory; undefined, the target resolver uses no room list. */
    readonly roomList: readonly [string, ...string[]] | undefined;
    /** The sessions the dequeue finds live in the database. */
    readonly durablyLive: readonly string[];
}

interface RoomProcess {
    /** Opens the session's socket, by default the connection its listed presence names. */
    connect(sessionId: string, connectionGenerationId?: string): TestWebSocket;
    /** The session's connect has been admitted here; its socket is not open yet. */
    expectConnection(sessionId: string): void;
    /** The process's room list now names this connection for the session, at the room's next presence revision. */
    listPresence(sessionId: string, connectionGenerationId: string): void;
}

interface JudgedRoomCluster {
    readonly dequeuing: RoomProcess;
    readonly receiving: RoomProcess;
    /** Each eligibility filter the row's delivery asked, in order. */
    readonly reads: readonly (keyof WsCapturedRecipientEligibilityFilters)[];
    /** One process dequeues the room row and sends it to its own sockets; the other receives its cluster notice. */
    deliver(row: JudgedRoomRow): Promise<void>;
}

interface JudgedRoomRow {
    readonly admitted: readonly string[];
    /** Runs after the dequeue's own sends and before the other process receives the notice. */
    readonly beforeNotice?: () => void;
}

interface StartedRoomProcess extends RoomProcess {
    readonly bridge: ClusterBridge;
    readonly engine: InboxOutboxEngine;
    /** Writes the message's outbox row for the audience its admission captured, as a client's room message is. */
    admit(message: ALMessage, audience: readonly string[]): Promise<void>;
}

interface StartRoomProcessInput {
    readonly name: string;
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly roomList: JudgedRoomClusterInput['roomList'];
    readonly filters: WsCapturedRecipientEligibilityFilters;
}

/** Two processes over one store, each with its real WS QueueBox service, target resolver and cluster bridge. */
async function createJudgedRoomCluster(input: JudgedRoomClusterInput): Promise<JudgedRoomCluster> {
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const reads: (keyof WsCapturedRecipientEligibilityFilters)[] = [];
    const filters = createRecordingFilters(reads, input.durablyLive);
    const shared = { stores, filters, roomList: input.roomList };
    const dequeuing = await startRoomProcess({ ...shared, name: 'dequeuing-process' });
    const receiving = await startRoomProcess({ ...shared, name: 'receiving-process' });
    return {
        dequeuing,
        receiving,
        reads,
        deliver: async (row) => {
            await dequeuing.admit(createRoomMessage(), row.admitted);
            await dequeuing.engine.runOnce();
            await expect.poll(() => dequeuing.bridge.published.length).toBe(1);
            row.beforeNotice?.();
            await receiving.bridge.deliver(dequeuing.bridge.published[0]!);
        }
    };
}

function createRecordingFilters(
    reads: (keyof WsCapturedRecipientEligibilityFilters)[],
    durablyLive: readonly string[]
): WsCapturedRecipientEligibilityFilters {
    const toFilter =
        (name: keyof WsCapturedRecipientEligibilityFilters) => async ({ candidateSessionIds }: { readonly candidateSessionIds: readonly string[]; }) => {
            reads.push(name);
            return candidateSessionIds.filter((sessionId) => durablyLive.includes(sessionId));
        };
    return {
        durable: toFilter('durable'),
        local: toFilter('local'),
        socket: toFilter('socket'),
        roomAudience: toFilter('roomAudience')
    };
}

async function startRoomProcess(input: StartRoomProcessInput): Promise<StartedRoomProcess> {
    const { name, stores, filters } = input;
    const socketServer = new JsonWebSocketServer();
    let roomList = input.roomList === undefined
        ? undefined
        : createGroupSnapshot({ ...ROOM, sessionIds: input.roomList, snapshotVersion: 1 });
    const engine = new InboxOutboxEngine();
    const bridge = new ClusterBridge();
    const publisher = createQueueBoxPubSubOutboxPublisher({
        bridge,
        channel: 'events',
        publisherId: name,
        capturedRecipientEligibilityFilters: filters
    });
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher.publish,
        capturedRecipientEligibilityFilters: filters,
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => ({ scope: ROOM, expiresAtEpochMs: Date.now() + 60_000 }),
        name,
        socket: socketServer,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: createTargetResolver(socketServer, () => roomList)
    });
    await installQueueBoxPubSubBridge({ publisher, wsQBoxServerService: service });
    onTestFinished(() => service.dispose());
    onTestFinished(() => engine.stop());
    return {
        bridge,
        engine,
        admit: async (message, audience) => {
            await service.enqueueOutboxIfAbsent(message, {
                admittedAudience: audience,
                admittedConnectionGenerationIds: undefined,
                recipientScope: undefined
            });
        },
        expectConnection: (sessionId) =>
            socketServer.expectedConnections.expect({
                id: sessionId,
                generationId: `ws-generation-${sessionId}`,
                expiresAtEpochMs: Date.now() + 60_000
            }),
        listPresence: (sessionId, connectionGenerationId) => {
            roomList = roomList && {
                ...roomList,
                causalRevision: {
                    ...roomList.causalRevision,
                    presenceRevision: roomList.causalRevision.presenceRevision + 1
                },
                activeSessions: roomList.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, connectionGenerationId } : session)
            };
        },
        connect: (sessionId, generationId = `ws-generation-${sessionId}`) => {
            const socket = new TestWebSocket(`ws://${name}/${sessionId}`);
            attachTestWebSocket(
                socketServer,
                new ConnectionContext({ id: sessionId, socket, generationId })
            );
            socket.open();
            return socket;
        }
    };
}

function createTargetResolver(
    socketServer: JsonWebSocketServer,
    readRoomList: () => GroupSnapshot | undefined
): WsServerTargetResolver {
    if (readRoomList() === undefined) {
        return {
            requiresFrozenAudience: () => false,
            resolveBroadcastRecipients: () => [...socketServer.connections.keys()].map((sessionId) => ({ peerId: sessionId, connectionId: sessionId }))
        };
    }
    return createWsServerTargetResolver(socketServer, {
        grantedTopics: new WsGrantedTopicSet(),
        findGroupSnapshotByRef: readRoomList
    });
}

/** The pub/sub channel as one process sees it: what it published, and its subscriber for the other's notices. */
class ClusterBridge implements QueueBoxPubSubBridge {
    readonly published: QueueBoxPubSubMessage[] = [];
    #subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1] | undefined;

    async publish(_channel: string, message: QueueBoxPubSubMessage): Promise<void> {
        this.published.push(message);
    }

    async subscribe(_channel: string, subscriber: Parameters<QueueBoxPubSubBridge['subscribe']>[1]): Promise<void> {
        this.#subscriber = subscriber;
    }

    async deliver(message: QueueBoxPubSubMessage): Promise<void> {
        await this.#subscriber?.(message);
    }
}

function createRoomMessage(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: newALRoute('room.chat', ROOM.groupId, 'chat-1'),
        scope: 'room',
        typeId: 'room.chat.v1',
        resource: { text: 'hello' },
        options: { ttlMs: 60_000, groupRef: ROOM, reliability: 'at-least-once' }
    });
}
