import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished } from 'vitest';

import { createRallarMiddlewareInfrastructure } from '@shared-server/rallar-system/middleware/create-rallar-middleware-infrastructure.ts';
import type { CreateRallarMiddlewareOptions } from '@shared-server/rallar-system/middleware/rallar-middleware-construction.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { RoomSendReceivers } from '@shared-server/rallar-system/queue-pubsub/room-send-receivers.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import { WsCapturedAudienceReadDeadlineError } from '@shared/services/ws-queue-box-server/scope/read-ws-queue-box-server-eligible-audience.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import { createRallarMiddlewareTestRuntime } from '../middleware/rallar-middleware-test-runtime.ts';
import { createGroupSnapshot } from '../websocket/ws-topic-room-authorizer-fixture.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };

describe('a room row that reaches a process whose room list has run out', () => {
    it('is sent to the session with its socket there, after one read of the room', async () => {
        const cluster = await createQuietCluster({ receivingList: undefined, currentRoom: ['alice', 'bob'] });
        const bob = cluster.connectReceiving('bob');

        await cluster.deliver(1);

        expect({ sent: bob.sent.length, reads: cluster.roomReads() }).toEqual({ sent: 1, reads: 1 });
    });

    it('shares one read among the rows that arrive during it', async () => {
        const cluster = await createQuietCluster({ receivingList: undefined, currentRoom: ['alice', 'bob'] });
        const bob = cluster.connectReceiving('bob');

        await cluster.deliver(5);

        expect({ sent: bob.sent.length, reads: cluster.roomReads() }).toEqual({ sent: 5, reads: 1 });
    });

    it('is sent after a new read each time, since the read leaves the list as it was', async () => {
        const cluster = await createQuietCluster({ receivingList: undefined, currentRoom: ['alice', 'bob'] });
        const bob = cluster.connectReceiving('bob');

        await cluster.deliver(1);
        await cluster.deliver(1);

        expect({ sent: bob.sent.length, reads: cluster.roomReads() }).toEqual({ sent: 2, reads: 2 });
    });

    it('is sent by the process that dequeues it too', async () => {
        const cluster = await createQuietCluster({
            dequeuingList: undefined,
            receivingList: undefined,
            currentRoom: ['alice', 'bob']
        });
        const alice = cluster.connectDequeuing('alice');

        await cluster.deliver(1);

        expect(alice.sent.length).toBe(1);
    });

    it('is sent to a session that joined after the list was filled, though the list has not run out', async () => {
        const cluster = await createQuietCluster({ receivingList: ['alice'], currentRoom: ['alice', 'bob'] });
        const alice = cluster.connectReceiving('alice');
        const bob = cluster.connectReceiving('bob');

        await cluster.deliver(1);

        expect({ alice: alice.sent.length, bob: bob.sent.length, reads: cluster.roomReads() })
            .toEqual({ alice: 1, bob: 1, reads: 1 });
    });

    it.each([undefined, ['alice']] as const)(
        'is not sent to a session the room no longer names, though its socket is still open, with the list at %j',
        async (receivingList) => {
            const cluster = await createQuietCluster({ receivingList, currentRoom: ['alice'] });
            const alice = cluster.connectReceiving('alice');
            const removed = cluster.connectReceiving('bob');

            await cluster.deliver(1);

            expect({ alice: alice.sent.length, removed: removed.sent.length, reads: cluster.roomReads() })
                .toEqual({ alice: 1, removed: 0, reads: 1 });
        }
    );

    it('still reaches a session the list names while the room does not, as after a reconnect', async () => {
        const cluster = await createQuietCluster({
            receivingList: ['alice', 'bob'],
            currentRoom: ['alice', 'carol'],
            admittedAudience: ['alice', 'bob', 'carol']
        });
        const reconnected = cluster.connectReceiving('bob');
        const joined = cluster.connectReceiving('carol');

        await cluster.deliver(1);

        expect({ reconnected: reconnected.sent.length, joined: joined.sent.length }).toEqual({ reconnected: 1, joined: 1 });
    });

    it('reads nothing when no admitted session has its socket there', async () => {
        const cluster = await createQuietCluster({ receivingList: undefined, currentRoom: ['alice', 'bob'] });
        cluster.connectReceiving('stranger');

        await cluster.deliver(1);

        expect(cluster.roomReads()).toBe(0);
    });

    it('reads nothing while the process still holds the room list', async () => {
        const cluster = await createQuietCluster({ receivingList: ['alice', 'bob'], currentRoom: ['alice', 'bob'] });
        const bob = cluster.connectReceiving('bob');

        await cluster.deliver(1);

        expect({ sent: bob.sent.length, reads: cluster.roomReads() }).toEqual({ sent: 1, reads: 0 });
    });
});

describe('the read that names the receivers of a send', () => {
    it('is joined by a later row even when the list came back during it, so the rows keep their order', async () => {
        const read = Promise.withResolvers<GroupSnapshot | undefined>();
        let list: GroupSnapshot | undefined = undefined;
        const receivers = createReceivers({ findRoomList: () => list, readCurrentRoom: () => read.promise });
        const order: string[] = [];
        const first = receivers.readReceivers(createRoomMessage(1), ['bob']).then(() => order.push('first'));
        list = toRoom(['alice', 'bob']);
        const second = receivers.readReceivers(createRoomMessage(2), ['bob']).then(() => order.push('second'));
        await Promise.resolve();
        await Promise.resolve();
        expect(order).toEqual([]);

        read.resolve(list);
        await Promise.all([first, second]);

        expect(order).toEqual(['first', 'second']);
    });

    it('does not hide a session that entered the list while the read ran', async () => {
        const read = Promise.withResolvers<GroupSnapshot | undefined>();
        let list = toRoom(['alice']);
        const receivers = createReceivers({ findRoomList: () => list, readCurrentRoom: () => read.promise });
        const first = receivers.readReceivers(createRoomMessage(1), ['bob']);
        list = toRoom(['alice', 'bob']);
        const second = receivers.readReceivers(createRoomMessage(2), ['bob']);
        read.resolve(toRoom(['alice']));

        await first;

        expect(await second).toEqual(['alice', 'bob']);
    });

    it('does not hide the sessions of the list when it finds no room', async () => {
        const receivers = createReceivers({
            findRoomList: () => toRoom(['alice']),
            readCurrentRoom: async () => undefined
        });

        expect(await receivers.readReceivers(createRoomMessage(1), ['bob'])).toEqual(['alice']);
    });

    it('rejects when it does not answer in time, and the next row reads again', async () => {
        const deadlines: (() => void | Promise<void>)[] = [];
        let reads = 0;
        const receivers = createReceivers({
            findRoomList: () => undefined,
            readCurrentRoom: () => {
                reads += 1;
                return reads === 1 ? new Promise(() => undefined) : Promise.resolve(undefined);
            },
            timers: {
                nowMs: () => 0,
                schedule: (run) => {
                    deadlines.push(run);
                    return () => undefined;
                }
            }
        });
        const stalled = receivers.readReceivers(createRoomMessage(1), ['bob']);
        deadlines[0]?.();

        await expect(stalled).rejects.toBeInstanceOf(WsCapturedAudienceReadDeadlineError);
        await receivers.readReceivers(createRoomMessage(2), ['bob']);
        expect(reads).toBe(2);
    });
});

function createReceivers(
    input: Pick<RoomSendReceivers.Dependencies, 'findRoomList' | 'readCurrentRoom'> & Partial<RoomSendReceivers.Dependencies>
): RoomSendReceivers {
    const socket = new JsonWebSocketServer();
    connect(socket, 'bob');
    return new RoomSendReceivers({
        socket,
        timers: createDefaultBackgroundTimers(),
        resolveReceivers: (_message, room) => room.activeSessions.map((session) => session.sessionId),
        ...input
    });
}

interface QuietClusterInput {
    /** The dequeuing process's room list; absent, it holds the current room, and undefined, its list has run out. */
    readonly dequeuingList?: readonly [string, ...string[]] | undefined;
    /** The sessions in the receiving process's room list; undefined, its list has run out. */
    readonly receivingList: readonly [string, ...string[]] | undefined;
    /** The sessions the database names as live in the room. */
    readonly currentRoom: readonly [string, ...string[]];
    /** The sessions each row is admitted for; alice and bob by default. */
    readonly admittedAudience?: readonly string[];
}

interface QuietCluster {
    connectDequeuing(sessionId: string): TestWebSocket;
    connectReceiving(sessionId: string): TestWebSocket;
    /** Room rows: one process dequeues them, the other receives their notices at once. */
    deliver(rowCount: number): Promise<void>;
    roomReads(): number;
}

interface StartProcessInput {
    readonly name: string;
    readonly stores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly socketServer: JsonWebSocketServer;
    readonly findRoomList: () => GroupSnapshot | undefined;
    readonly readCurrentRoom: () => Promise<GroupSnapshot | undefined>;
}

async function createQuietCluster(input: QuietClusterInput): Promise<QuietCluster> {
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const current = toRoom(input.currentRoom);
    const receivingList = input.receivingList && toRoom(input.receivingList);
    let reads = 0;
    let deliveredRows = 0;
    const receivingSockets = new JsonWebSocketServer();
    const dequeuingSockets = new JsonWebSocketServer();
    const dequeuingList = 'dequeuingList' in input ? input.dequeuingList && toRoom(input.dequeuingList) : current;
    const dequeuing = await startProcess({
        name: 'dequeuing-process',
        stores,
        socketServer: dequeuingSockets,
        findRoomList: () => dequeuingList,
        readCurrentRoom: async () => current
    });
    const receiving = await startProcess({
        name: 'receiving-process',
        stores,
        socketServer: receivingSockets,
        findRoomList: () => receivingList,
        readCurrentRoom: async () => {
            reads += 1;
            await new Promise((resolve) => setTimeout(resolve, 20));
            return current;
        }
    });
    return {
        roomReads: () => reads,
        connectDequeuing: (sessionId) => connect(dequeuingSockets, sessionId),
        connectReceiving: (sessionId) => connect(receivingSockets, sessionId),
        deliver: async (rowCount) => {
            for (let row = 0; row < rowCount; row += 1) {
                await dequeuing.service.enqueueOutboxIfAbsent(createRoomMessage(deliveredRows + row), {
                    admittedAudience: input.admittedAudience ?? ['alice', 'bob'],
                    admittedConnectionGenerationIds: undefined,
                    recipientScope: undefined
                });
            }
            await dequeuing.engine.runOnce();
            await expect.poll(() => dequeuing.bridge.published.length).toBe(deliveredRows + rowCount);
            const notices = dequeuing.bridge.published.slice(deliveredRows);
            deliveredRows += rowCount;
            await Promise.all(notices.map((notice) => receiving.bridge.deliver(notice)));
        }
    };
}

async function startProcess({ name, stores, socketServer, findRoomList, readCurrentRoom }: StartProcessInput) {
    const engine = new InboxOutboxEngine();
    const bridge = new ClusterBridge();
    const middleware = createRallarMiddlewareInfrastructure({
        ...createRallarMiddlewareTestRuntime({
            resilience: createTestResilience(),
            outbox: stores.workQueue,
            wsRuntimeName: name,
            queuePubSubBridge: { bridge, channel: 'events', publisherId: name }
        }).options,
        webSocketServer: socketServer,
        outboundStores: stores,
        readAuthenticatedConnectionScope: () => ({ scope: ROOM, expiresAtEpochMs: Date.now() + 60_000 }),
        findGroupSnapshotByRef: findRoomList,
        readCurrentGroupSnapshot: readCurrentRoom
    }, engine);
    await middleware.queuePubSubBridgeReadiness;
    onTestFinished(() => middleware.wsQBoxServerService.dispose());
    onTestFinished(() => engine.stop());
    return { bridge, engine, service: middleware.wsQBoxServerService };
}

function createTestResilience(): CreateRallarMiddlewareOptions['resilience'] {
    const duration = Temporal.Duration.from({ seconds: 10 });
    const resilience = ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(10, duration, duration, duration));
    return { inbox: resilience, outbox: resilience, appOutbox: resilience };
}

function connect(socketServer: JsonWebSocketServer, sessionId: string): TestWebSocket {
    const socket = new TestWebSocket(`ws://quiet-room/${sessionId}`);
    attachTestWebSocket(socketServer, new ConnectionContext({ id: sessionId, socket, generationId: `ws-generation-${sessionId}` }));
    socket.open();
    return socket;
}

function toRoom(sessionIds: readonly [string, ...string[]]): GroupSnapshot {
    return createGroupSnapshot({ ...ROOM, sessionIds, snapshotVersion: 1 });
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

function createRoomMessage(row: number): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: newALRoute('room.chat', ROOM.groupId, `chat-${row}`),
        scope: 'room',
        typeId: 'room.chat.v1',
        resource: { text: 'hello' },
        options: { ttlMs: 60_000, groupRef: ROOM, reliability: 'at-least-once' }
    });
}
