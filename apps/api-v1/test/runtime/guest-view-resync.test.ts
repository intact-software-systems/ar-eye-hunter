import { computeViewInvalidationPublication } from '@shared-server/rallar-system/websocket/outbox/compute-view-invalidation-publication.ts';
import { writeViewResync } from '@shared-server/rallar-system/websocket/write-view-resync.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { configureGroupStateSnapshotRepository } from '@shared/repository/group-state-snapshots-repository.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { test } from 'bun:test';
import type { WSContext } from 'hono/ws';
import assert from 'node:assert/strict';

import { createJsonWebSocketEvents } from '../../src/runtime/create-json-web-socket-events.ts';
import { allowsGuestRoomFrame } from '../../src/runtime/room-guest-frame-policy.ts';
import { RoomGuestSocket } from '../../src/runtime/room-guest-socket.ts';
import { createGroupStateRouteSnapshotWithMember, TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';

const GUEST = { roomRef: { ...TEST_GROUP_SCOPE, groupId: 'court' }, clientId: 'guest', sessionId: 'guest-session' };
const room = createGroupStateRouteSnapshotWithMember('court', 'guest', 'active');
const SNAPSHOT: GroupSnapshot = {
    ...room,
    members: room.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 100_000 } }))
};

/** A guest's page on the real server sockets, with the clock and the answers of the room read in the test's hands. */
async function connectGuest() {
    configureGroupStateSnapshotRepository({ ttlMs: 100_000 });
    const received: ALMessage[] = [];
    const counted: string[] = [];
    const clock = { now: 100 };
    const reads = { fail: false };
    const guestSocket = new RoomGuestSocket({
        guest: GUEST,
        readSnapshot: () => reads.fail ? Promise.reject(new Error('The database does not answer.')) : Promise.resolve(SNAPSHOT),
        now: () => clock.now,
        serverPeerId: 'server'
    });
    assert.equal(await guestSocket.authorizeUpgrade(), true);
    const socketServer = new JsonWebSocketServer().onWebsocketCallbacksDo('counted', { onFrameSent: ({ topicId }) => counted.push(topicId) });
    const ws = {
        raw: { readyState: 1, send: (text) => received.push(JSON.parse(text)), close: () => undefined } satisfies ConnectionContext.Socket
    } as object as WSContext<ConnectionContext.Socket>;
    const events = createJsonWebSocketEvents(
        socketServer,
        { id: GUEST.sessionId, generationId: 'generation', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'server', nowEpochMs: () => clock.now, build: null, guestSocket }
    );
    events.onOpen?.(new Event('open'), ws);
    return {
        socketServer,
        counted,
        receivedTopics: () => received.map(({ route }) => route.topicId),
        /** The server cannot check the room for longer than it may rely on the last check. */
        startLapse: () => {
            reads.fail = true;
            clock.now += 2_000;
        },
        /** The next check of the room, which every frame of the guest asks for while there is no recent one. */
        endLapse: async () => {
            reads.fail = false;
            await guestSocket.allowsInbound(toMoveNotice());
        },
        send: (message: ALMessage) => socketServer.trySendEncodedToContext(socketServer.connections.get(GUEST.sessionId)!, socketServer.encode(message)),
        close: () => events.onClose?.(new CloseEvent('close', { code: 1000 }), ws)
    };
}

function toMoveNotice(): ALMessage {
    const publication = computeViewInvalidationPublication({
        scope: TEST_GROUP_SCOPE,
        groupId: GUEST.roomRef.groupId,
        resource: 'room-move-list',
        principalIds: [GUEST.clientId],
        changeId: 'move',
        createdAtEpochMs: 1_000,
        retentionMs: 60_000,
        serviceId: 'server',
        traceId: 'test'
    });
    return decodePersistedALMessageRow(publication.outbox[0].entry);
}

/** What the server really sends after its notification listener connected again. */
function sendServerResync(socket: JsonWebSocketServer): void {
    const service = createDefaultWsQueueBoxServerService({
        name: 'server',
        socket,
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        readAuthenticatedConnectionScope: () => ({ scope: TEST_GROUP_SCOPE, principalId: GUEST.clientId, expiresAtEpochMs: Date.now() + 60_000 })
    });
    writeViewResync(service, { messageId: 'resync', createdAtEpochMs: 1_000 });
    service.dispose();
}

function readServerResync(): ALMessage {
    const sent: string[] = [];
    const socket = new JsonWebSocketServer();
    socket.registerConnection(new ConnectionContext({ id: 'account', socket: { readyState: 1, send: (text) => sent.push(text), close: () => undefined } }), 1);
    sendServerResync(socket);
    return JSON.parse(sent[0]);
}

test('a guest hears that the server may have missed notices', async () => {
    const guest = await connectGuest();
    try {
        sendServerResync(guest.socketServer);
        assert.deepEqual(guest.receivedTopics(), [AppTopics.viewResync]);
    }
    finally {
        guest.close();
    }
});

test('a guest takes only the exact resync of the server, and sends none', () => {
    const resync = readServerResync();
    const context = { direction: 'outbound', guest: GUEST, snapshot: SNAPSHOT, now: 100 } as const;
    assert.equal(allowsGuestRoomFrame(resync, context), true);
    assert.equal(allowsGuestRoomFrame({ ...resync, id: { ...resync.id, senderId: GUEST.sessionId } }, { ...context, direction: 'inbound' }), false);
    const others: readonly ALMessage[] = [
        { ...resync, payload: { ...resync.payload, resource: '{"version":1,"principalId":"other"}' } },
        { ...resync, payload: { ...resync.payload, resource: 'no JSON' } },
        { ...resync, payload: { ...resync.payload, typeId: 'chat' } },
        { ...resync, targets: { mode: 'unicast', toPeerId: 'other' } }
    ];
    assert.deepEqual(others.map((message) => allowsGuestRoomFrame(message, context)), [false, false, false, false]);
});

test('a guest reads again, once, after the server could not check its room for a moment', async () => {
    const guest = await connectGuest();
    try {
        guest.startLapse();
        assert.equal(guest.send(toMoveNotice()), false);
        assert.equal(guest.send(toMoveNotice()), false);
        assert.deepEqual(guest.receivedTopics(), []);
        await guest.endLapse();
        await guest.endLapse();
        assert.deepEqual(guest.receivedTopics(), [AppTopics.viewResync]);
        assert.deepEqual(guest.counted, [AppTopics.viewResync]);
        assert.equal(guest.send(toMoveNotice()), true);
    }
    finally {
        guest.close();
    }
});

test('a guest who missed nothing meanwhile is asked to read nothing', async () => {
    const guest = await connectGuest();
    try {
        guest.startLapse();
        await guest.endLapse();
        assert.deepEqual(guest.receivedTopics(), []);
    }
    finally {
        guest.close();
    }
});
