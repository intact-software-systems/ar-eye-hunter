import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { expect, it, onTestFinished } from 'vitest';

import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import {
    newALBroadcastMessage,
    newALRoute,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import {
    ConnectionContext,
    JsonWebSocketServer
} from '@shared/websocket/json-web-socket-server.ts';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';

import { toTestALAckPayload } from '../../../../al-control-test-payloads.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const SCOPE = { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId };

interface LiveRoomFixture {
    readonly service: WsQueueBoxServerService;
    readonly origin: TestWebSocket;
    readonly receivers: Readonly<Record<string, TestWebSocket>>;
    readonly outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
}

interface OriginReceipt {
    readonly phase: string;
    readonly expected: readonly string[];
    readonly confirmed: readonly string[];
}

it('sends an at-least-once room send on an undeclared fanout live once and completes its receiver receipt', async () => {
    const fixture = createLiveRoomFixture(['receiver']);
    const nowMs = Date.now();
    const message = createReceiverRoomSend('default-live', nowMs, undefined);

    fixture.origin.receive(JSON.stringify(message));

    await expect.poll(() => readDeliveredCount(fixture.receivers['receiver']!, message.id.msgId))
        .toBe(1);
    await expect.poll(() => readOriginReceipts(fixture.origin).length).toBe(1);
    expect(await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))
        .toBeUndefined();

    await fixture.service.acceptIncomingMessage(
        createReceiverAck(message.id.msgId, 'receiver', nowMs),
        'receiver'
    );

    await expect.poll(() => readOriginReceipts(fixture.origin)).toEqual([
        { phase: 'admitted', expected: ['receiver'], confirmed: [] },
        { phase: 'complete', expected: ['receiver'], confirmed: ['receiver'] }
    ]);
    expect(readDeliveredCount(fixture.receivers['receiver']!, message.id.msgId)).toBe(1);
});

it('ends the receipt of a live-only at-least-once room send timed out, naming the recipient that never confirmed', async () => {
    const fixture = createLiveRoomFixture(['receiver-a', 'receiver-b']);
    const nowMs = Date.now();
    const message = createReceiverRoomSend('live-timeout', nowMs, nowMs + 400);

    fixture.origin.receive(JSON.stringify(message));
    await expect.poll(() => readDeliveredCount(fixture.receivers['receiver-b']!, message.id.msgId))
        .toBe(1);
    await expect.poll(() => readOriginReceipts(fixture.origin).length).toBe(1);
    await fixture.service.acceptIncomingMessage(
        createReceiverAck(message.id.msgId, 'receiver-a', nowMs),
        'receiver-a'
    );

    await expect.poll(() => readOriginReceipts(fixture.origin), { timeout: 5_000 }).toEqual([
        { phase: 'admitted', expected: ['receiver-a', 'receiver-b'], confirmed: [] },
        { phase: 'timed-out', expected: ['receiver-a', 'receiver-b'], confirmed: ['receiver-a'] }
    ]);
    expect(readDeliveredCount(fixture.receivers['receiver-a']!, message.id.msgId)).toBe(1);
    expect(readDeliveredCount(fixture.receivers['receiver-b']!, message.id.msgId)).toBe(1);
    expect(await fixture.outboundStores.admissionStore.readSentMessage(message.id.msgId))
        .toBeUndefined();
});

it('sends a room send with a fixed list live to the listed receiver alone and expects it alone', async () => {
    const fixture = createLiveRoomFixture(['receiver-a', 'receiver-b']);
    const message: ALMessage = {
        ...createReceiverRoomSend('listed-live', Date.now(), undefined),
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM, exceptPeerIds: ['origin'], recipientPeerIds: ['receiver-a'] }
    };

    fixture.origin.receive(JSON.stringify(message));

    await expect.poll(() => readDeliveredCount(fixture.receivers['receiver-a']!, message.id.msgId))
        .toBe(1);
    await expect.poll(() => readOriginReceipts(fixture.origin)).toEqual([
        { phase: 'admitted', expected: ['receiver-a'], confirmed: [] }
    ]);
    expect(readDeliveredCount(fixture.receivers['receiver-b']!, message.id.msgId)).toBe(0);
});

it('delivers a client world broadcast on a fanout-none topic to no peer when a router owns fanout', async () => {
    const fixture = createWorldFixture({ routerFanout: 'none' });
    const message = createWorldSend('world-none');

    expect((await fixture.service.acceptIncomingMessage(message, 'origin')).right).toEqual({ kind: 'admitted' });
    await settleDelivery();

    for (const sessionId of ['origin', 'receiver', 'foreign']) {
        expect(readDeliveredCount(fixture.sockets[sessionId]!, message.id.msgId), sessionId).toBe(0);
    }
});

it.each(['live-only', 'outbox'] as const)(
    'delivers a client world broadcast on a %s topic once to each session of its scope, never to the sender or another scope',
    async (routerFanout) => {
        const fixture = createWorldFixture({ routerFanout });
        const message = createWorldSend(`world-${routerFanout}`);

        expect((await fixture.service.acceptIncomingMessage(message, 'origin')).right).toEqual({ kind: 'admitted' });
        await expect.poll(() => readDeliveredCount(fixture.sockets['receiver']!, message.id.msgId)).toBe(1);
        await settleDelivery();

        expect(readDeliveredCount(fixture.sockets['receiver']!, message.id.msgId)).toBe(1);
        expect(readDeliveredCount(fixture.sockets['origin']!, message.id.msgId)).toBe(0);
        expect(readDeliveredCount(fixture.sockets['foreign']!, message.id.msgId)).toBe(0);
    }
);

it('forwards a client world broadcast itself when no router owns fanout', async () => {
    const fixture = createWorldFixture({ routerFanout: undefined });
    const message = createWorldSend('world-standalone');

    expect((await fixture.service.acceptIncomingMessage(message, 'origin')).right).toEqual({ kind: 'admitted' });
    await expect.poll(() => readDeliveredCount(fixture.sockets['receiver']!, message.id.msgId)).toBe(1);
    await settleDelivery();

    expect(readDeliveredCount(fixture.sockets['receiver']!, message.id.msgId)).toBe(1);
    expect(readDeliveredCount(fixture.sockets['foreign']!, message.id.msgId)).toBe(0);
});

interface WorldFixture {
    readonly service: WsQueueBoxServerService;
    readonly sockets: Readonly<Record<string, TestWebSocket>>;
}

/** `origin` and `receiver` share the scope; `foreign` is another application's session. */
function createWorldFixture(input: { readonly routerFanout: 'none' | 'live-only' | 'outbox' | undefined; }): WorldFixture {
    const socketServer = new JsonWebSocketServer();
    const sockets: Record<string, TestWebSocket> = {};
    for (const sessionId of ['origin', 'receiver', 'foreign']) {
        const socket = new TestWebSocket(`ws://${sessionId}`);
        socket.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: sessionId, socket }));
        sockets[sessionId] = socket;
    }
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage }).workQueue,
        socket: socketServer,
        name: 'server-1',
        forwardsRoomScopedMessages: input.routerFanout === undefined,
        readAuthenticatedConnectionScope: (connection) => ({
            scope: connection.id === 'foreign' ? { ...SCOPE, applicationId: 'app-2' } : SCOPE,
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        }),
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveBroadcastRecipients: () => Object.keys(sockets).map((peerId) => ({ peerId, connectionId: peerId }))
        }
    });
    onTestFinished(() => service.dispose());
    if (input.routerFanout !== undefined) {
        new RallarServerWsRouter(service, { grantedTopics: new WsGrantedTopicSet(), fastMessages: NO_FAST_MESSAGES }).install().defineTopic({
            participation: 'members',
            topicId: 'app.news',
            fanout: input.routerFanout
        });
    }
    return { service, sockets };
}

function createWorldSend(msgId: string): ALMessage {
    const base = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'origin',
        route: newALRoute('app.news', 'world', msgId),
        scope: 'world',
        typeId: 'news.v1',
        resource: {}
    });
    return { ...base, id: { ...base.id, msgId } };
}

async function settleDelivery(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
}

function createLiveRoomFixture(receiverIds: readonly string[]): LiveRoomFixture {
    const socketServer = new JsonWebSocketServer();
    const origin = new TestWebSocket('ws://origin');
    origin.open();
    attachTestWebSocket(socketServer, new ConnectionContext({ id: 'origin', socket: origin }));
    const receivers: Record<string, TestWebSocket> = {};
    for (const receiverId of receiverIds) {
        const receiver = new TestWebSocket(`ws://${receiverId}`);
        receiver.open();
        attachTestWebSocket(socketServer, new ConnectionContext({ id: receiverId, socket: receiver }));
        receivers[receiverId] = receiver;
    }
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({
        decodePrepared: decodeWsQueueBoxServerPreparedMessage
    });
    const peerIds = ['origin', ...receiverIds];
    const service = createLiveRoomService(socketServer, outboundStores, peerIds);
    const router = new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        authorizeRoomMessage: ({ message }) =>
            message.targets === undefined ? false : {
                authorized: true,
                audience: {
                    targets: message.targets,
                    sessions: peerIds.map(roomSession),
                    snapshotVersion: 3,
                    recipientConnectionGenerationIds: {}
                }
            }
    });
    router.install().defineTopic({ participation: 'members', topicId: 'room.chat' });
    return { service, origin, receivers, outboundStores };
}

function createLiveRoomService(
    socketServer: JsonWebSocketServer,
    outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>,
    peerIds: readonly string[]
): WsQueueBoxServerService {
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: outboundStores.workQueue,
        outboundStores,
        socket: socketServer,
        name: 'server-1',
        forwardsRoomScopedMessages: false,
        readAuthenticatedConnectionScope: (connection) =>
            socketServer.connections.get(connection.id) === connection
                ? { scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveBroadcastRecipients: () => peerIds.map((peerId) => ({ peerId, connectionId: peerId }))
        }
    });
    onTestFinished(() => service.dispose());
    return service;
}

function createReceiverRoomSend(
    msgId: string,
    nowMs: number,
    expiresAtMs: number | undefined
): ALMessage {
    const base = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'origin',
            route: newALRoute('room.chat', ROOM.groupId, msgId),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                groupRef: ROOM,
                exceptPeerIds: ['origin']
            }
        }
    );
    return {
        ...base,
        id: { v: 4, msgId, senderId: 'origin', ts: nowMs, traceId: 'trace-rallar-server-ws-default-fanout' },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        ...(expiresAtMs === undefined ? {} : { constraints: { ...base.constraints, expiresAtMs } })
    };
}

function createReceiverAck(ackedMsgId: string, recipientId: string, nowMs: number): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `${recipientId}-ack-${ackedMsgId}`, senderId: recipientId, ts: nowMs, traceId: 'trace-rallar-server-ws-default-fanout' },
        toTestALAckPayload({
            ackedMsgId,
            fromPeerId: recipientId,
            toPeerId: 'origin',
            originPeerId: 'origin',
            logicalRecipientPeerId: recipientId,
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: nowMs
        })
    );
}

function readDeliveredCount(socket: TestWebSocket, msgId: string): number {
    return socket.sent.map(decodePersistedALMessage).filter((sent) => sent.id.msgId === msgId)
        .length;
}

function readOriginReceipts(origin: TestWebSocket): readonly OriginReceipt[] {
    return origin.sent.map(decodePersistedALMessage).flatMap((sent) => {
        const control = parseALControlMessage(sent);
        return control?.type === 'receipt'
            ? [{
                phase: control.payload.phase,
                expected: control.payload.expectedRecipientPeerIds,
                confirmed: control.payload.confirmedRecipientPeerIds
            }]
            : [];
    });
}

function roomSession(sessionId: string): GroupPresenceSession {
    return {
        applicationId: ROOM.applicationId,
        workspaceId: ROOM.workspaceId,
        groupId: ROOM.groupId,
        sessionId,
        principalId: sessionId,
        generationId: `generation-${sessionId}`,
        connectionGenerationId: `ws-generation-${sessionId}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 3,
        status: 'active',
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 3,
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}
