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
import { afterEach, beforeEach, jest, test } from 'bun:test';
import type { WSContext } from 'hono/ws';
import assert from 'node:assert/strict';

import { decodeSentALMessage } from '../../../../packages/tests/shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { createJsonWebSocketEvents } from '../../src/runtime/create-json-web-socket-events.ts';
import { allowsGuestRoomFrame } from '../../src/runtime/room-guest-frame-policy.ts';
import { RoomGuestSocket } from '../../src/runtime/room-guest-socket.ts';
import { createGroupStateRouteSnapshotWithMember, TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';

const GUEST = { roomRef: { ...TEST_GROUP_SCOPE, groupId: 'court' }, clientId: 'guest', sessionId: 'guest-session' };
const court = createGroupStateRouteSnapshotWithMember('court', 'guest', 'active');
const SNAPSHOT: GroupSnapshot = {
    ...court,
    members: court.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 10_000_000 } }))
};
/** How often the server sends in a test. */
const TICK_MS = 100;

beforeEach(() => void jest.useFakeTimers({ now: 1_000 }));
afterEach(() => void jest.useRealTimers());

/** A guest's page on the real server sockets, with the time that a check of its room takes in the test's hands. */
async function connectGuest() {
    configureGroupStateSnapshotRepository({ ttlMs: 10_000_000 });
    const received: { readonly topicId: string; readonly atMs: number; }[] = [];
    const counted: string[] = [];
    const room = { checkMs: 0 };
    const guestSocket = new RoomGuestSocket({
        guest: GUEST,
        readSnapshot: async () => {
            if (room.checkMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, room.checkMs));
            }
            return SNAPSHOT;
        },
        now: Date.now,
        serverPeerId: 'server'
    });
    assert.equal(await guestSocket.authorizeUpgrade(), true);
    const socketServer = new JsonWebSocketServer().onWebsocketCallbacksDo('counted', { onFrameSent: ({ topicId }) => counted.push(topicId) });
    const ws = {
        raw: {
            readyState: 1,
            send: (text) => received.push({ topicId: decodeSentALMessage(text).route.topicId, atMs: Date.now() }),
            close: () => undefined
        } satisfies ConnectionContext.Socket
    } as object as WSContext<ConnectionContext.Socket>;
    const events = createJsonWebSocketEvents(
        socketServer,
        { id: GUEST.sessionId, generationId: 'generation', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'server', nowEpochMs: Date.now, build: null, guestSocket }
    );
    events.onOpen?.(new Event('open'), ws);
    const send = (message: ALMessage): boolean =>
        socketServer.trySendEncodedToContext(socketServer.connections.get(GUEST.sessionId)!, socketServer.encode(message));
    return {
        room,
        socketServer,
        counted,
        send,
        receivedTopics: () => received.map(({ topicId }) => topicId),
        resyncTimes: () => received.filter(({ topicId }) => topicId === AppTopics.viewResync).map(({ atMs }) => atMs),
        /** Lets the time pass while the server sends `message` every 100 ms; answers when the last one was held back. */
        pass: async (ms: number, message?: ALMessage): Promise<number> => {
            let lastMissedAtMs = 0;
            for (let passed = 0; passed < ms; passed += TICK_MS) {
                jest.advanceTimersByTime(TICK_MS);
                for (let step = 0; step < 10; step++) {
                    await Promise.resolve();
                }
                lastMissedAtMs = message && !send(message) ? Date.now() : lastMissedAtMs;
            }
            return lastMissedAtMs;
        },
        close: () => events.onClose?.(new CloseEvent('close', { code: 1000 }), ws)
    };
}

function toMoveNotice(groupId = GUEST.roomRef.groupId): ALMessage {
    const publication = computeViewInvalidationPublication({
        scope: TEST_GROUP_SCOPE,
        groupId,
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
    return decodeSentALMessage(sent[0]);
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
        guest.room.checkMs = 4_000;
        const lastMissedAtMs = await guest.pass(4_500, toMoveNotice());
        assert.ok(lastMissedAtMs > 0);
        guest.room.checkMs = 0;
        await guest.pass(10_000);
        assert.deepEqual(guest.resyncTimes().map((atMs) => atMs > lastMissedAtMs), [true]);
        assert.equal(guest.counted.filter((topicId) => topicId === AppTopics.viewResync).length, 1);
        assert.equal(guest.send(toMoveNotice()), true);
    }
    finally {
        guest.close();
    }
});

test.each<readonly [string, ALMessage | undefined]>([
    ['nothing was sent', undefined],
    ['only another room changed', toMoveNotice('another-court')]
])('a guest is not asked to read after slow checks when %s', async (_name, message) => {
    const guest = await connectGuest();
    try {
        guest.room.checkMs = 1_200;
        await guest.pass(12_500, message);
        guest.room.checkMs = 0;
        await guest.pass(5_000);
        assert.deepEqual(guest.receivedTopics(), []);
    }
    finally {
        guest.close();
    }
});

test('a guest reads again once the slow checks are over, and not after each of them', async () => {
    const guest = await connectGuest();
    try {
        guest.room.checkMs = 1_200;
        const lastMissedAtMs = await guest.pass(12_500, toMoveNotice());
        assert.deepEqual(guest.resyncTimes(), []);
        guest.room.checkMs = 0;
        await guest.pass(5_000);
        assert.deepEqual(guest.resyncTimes().map((atMs) => atMs > lastMissedAtMs), [true]);
    }
    finally {
        guest.close();
    }
});

test('a guest reads again about every half minute while the checks stay slow', async () => {
    const guest = await connectGuest();
    try {
        guest.room.checkMs = 1_200;
        await guest.pass(300_000, toMoveNotice());
        const gaps = guest.resyncTimes().map((atMs, index, times) => atMs - (times[index - 1] ?? 1_000));
        assert.ok(gaps.length >= 8, String(gaps));
        assert.ok(gaps.every((gapMs) => gapMs >= 30_000 && gapMs <= 36_000), String(gaps));
    }
    finally {
        guest.close();
    }
});
