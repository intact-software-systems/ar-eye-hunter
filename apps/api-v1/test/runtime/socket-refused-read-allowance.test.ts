import { spyOn, test } from 'bun:test';
import type { WSContext } from 'hono/ws';
import assert from 'node:assert/strict';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALSlimWireText } from '@shared/al-contracts/wire-form/to-al-slim-wire-text.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { configureGroupStateSnapshotRepository } from '@shared/repository/group-state-snapshots-repository.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createDefaultWsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer, type ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { createJsonWebSocketEvents } from '../../src/runtime/create-json-web-socket-events.ts';
import { RoomGuestSocket } from '../../src/runtime/room-guest-socket.ts';
import { createGroupStateRouteSnapshotWithMember, TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';

const GUEST = { roomRef: { ...TEST_GROUP_SCOPE, groupId: 'market' }, clientId: 'guest', sessionId: 'session-1' };
const LARGEST_FRAME_BYTES = AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes;
/** The frame-bytes burst is 2 MiB: sixteen of the largest frames are admitted, and sixteen refused ones are read. */
const LARGEST_FRAMES_A_BURST = 16;

type SocketKind = 'account' | 'guest';

/** One socket on the real WS service, through the events API-v1 gives Bun; the clock stands still until it is moved. */
async function openSocket(kind: SocketKind, readRoom: () => Promise<GroupSnapshot | undefined> = () => Promise.resolve(createGuestRoom())) {
    const clock = { epochMs: Date.now() };
    const now = spyOn(Date, 'now').mockImplementation(() => clock.epochMs);
    configureGroupStateSnapshotRepository({ ttlMs: 10_000 });
    const guestSocket = kind === 'account' ? undefined : new RoomGuestSocket({
        guest: GUEST,
        readSnapshot: readRoom,
        now: () => clock.epochMs,
        serverPeerId: 'server'
    });
    await guestSocket?.authorizeUpgrade();
    const socketServer = new JsonWebSocketServer();
    const counts = createDefaultWsQueueBoxServerCapacityCounts();
    const authorized: string[] = [];
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(),
        socket: socketServer,
        name: 'server',
        queueEngine: engine,
        capacityCounts: counts,
        readAuthenticatedConnectionScope: () => ({ scope: TEST_GROUP_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER })
    });
    service.authorizeInboundMessagesWith({
        sendNacks: false,
        authorize: (message) => {
            authorized.push(message.id.msgId);
            return Promise.resolve({ authorized: true });
        }
    });
    const sent: string[] = [];
    const connect = (generationVersion: number) => {
        const serverSocket: ConnectionContext.Socket = {
            readyState: 1,
            send: (text) => sent.push(text),
            close: () => undefined
        };
        const ws = { raw: serverSocket } as WSContext<ConnectionContext.Socket>;
        const events = createJsonWebSocketEvents(
            socketServer,
            { id: GUEST.sessionId, generationId: `generation-${generationVersion}`, generationStartedAtEpochMs: 1, generationVersion },
            { serverPeerId: 'server', nowEpochMs: () => clock.epochMs, build: null, guestSocket }
        );
        events.onOpen?.(new Event('open'), ws);
        return async (data: string | ArrayBuffer): Promise<void> => {
            await events.onMessage?.(new MessageEvent('message', { data }), ws);
        };
    };
    return {
        clock,
        connect,
        receive: connect(1),
        counts,
        authorized,
        send: (message: ALMessage) => socketServer.sendEncoded(GUEST.sessionId, socketServer.encode(message)),
        sent,
        isOpen: () => socketServer.connections.get(GUEST.sessionId)?.isOpen === true,
        readNackedIds: () =>
            sent.flatMap((text) => {
                const control = parseALControlMessage(JSON.parse(text) as ALMessage);
                return control?.type === 'nack' ? [control.payload.msgId] : [];
            }),
        close: async () => {
            guestSocket?.close();
            await service.dispose();
            await engine.stop();
            now.mockRestore();
        }
    };
}

function createGuestRoom(): GroupSnapshot {
    const room = createGroupStateRouteSnapshotWithMember('market', 'guest', 'active');
    return {
        ...room,
        members: room.members.map((member) => ({
            ...member,
            guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
        }))
    };
}

function createRoomMessage(msgId: string): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: GUEST.sessionId,
        groupRef: GUEST.roomRef,
        route: { topicId: 'events', resourceId: 'input', contextId: 'market' },
        typeId: 'input',
        resource: {},
        options: { reliability: 'at-least-once', ack: 'receiver' }
    });
    return { ...message, id: { ...message.id, msgId } };
}

const toLargestFrame = (message: ALMessage) => JSON.stringify(message).padEnd(LARGEST_FRAME_BYTES);

async function countParses(text: string, run: () => Promise<void>): Promise<number> {
    const parse = spyOn(JSON, 'parse');
    try {
        await run();
        return parse.mock.calls.filter(([parsedText]) => parsedText === text).length;
    }
    finally {
        parse.mockRestore();
    }
}

test.each<SocketKind>(['account', 'guest'])('%s: a message in the slim form reaches authorization as the same message', async (kind) => {
    const socket = await openSocket(kind);
    try {
        await socket.receive('al5{}');
        await socket.receive(toALSlimWireText(createRoomMessage('slim-message'))!);

        assert.deepEqual(socket.authorized, ['slim-message']);
        assert.equal(socket.isOpen(), true);
    }
    finally {
        await socket.close();
    }
});

test.each<SocketKind>(['account', 'guest'])('%s: the server writes the slim form once it has read it, and JSON before', async (kind) => {
    const socket = await openSocket(kind);
    try {
        const message = createRoomMessage('from-the-server');
        socket.send(message);
        await socket.receive(toALSlimWireText(createRoomMessage('slim-message'))!);
        socket.send(message);

        assert.deepEqual(socket.sent, [JSON.stringify(message), toALSlimWireText(message)]);
    }
    finally {
        await socket.close();
    }
});

test.each<SocketKind>(['account', 'guest'])('%s: junk is parsed once a frame, up to 2 MiB admitted and 2 MiB refused', async (kind) => {
    const socket = await openSocket(kind);
    try {
        const junk = JSON.stringify({ text: 'a'.repeat(LARGEST_FRAME_BYTES - JSON.stringify({ text: '' }).length) });

        const parses = await countParses(junk, async () => {
            for (let index = 0; index < 100; index += 1) {
                await socket.receive(junk);
            }
        });

        assert.equal(parses, 2 * LARGEST_FRAMES_A_BURST);
        assert.equal(socket.counts.getCounts().refused.frameBytes, 100 - LARGEST_FRAMES_A_BURST);
        assert.deepEqual(socket.counts.getCounts().refusalNacks, { sent: 0, withheld: 68, unaddressed: LARGEST_FRAMES_A_BURST });
        assert.equal(socket.isOpen(), true);
    }
    finally {
        await socket.close();
    }
});

test.each<SocketKind>(['account', 'guest'])('%s: the sender reads an overloaded NACK for a refused message, and none past the allowance', async (kind) => {
    const socket = await openSocket(kind);
    try {
        for (let index = 0; index < LARGEST_FRAMES_A_BURST; index += 1) {
            await socket.receive(toLargestFrame(createRoomMessage(`admitted-${index}`)));
        }
        await socket.receive(toLargestFrame(createRoomMessage('refused')));
        const junk = 'a'.repeat(LARGEST_FRAME_BYTES);
        for (let index = 1; index < LARGEST_FRAMES_A_BURST; index += 1) {
            await socket.receive(junk);
        }
        await socket.receive(toLargestFrame(createRoomMessage('unread')));

        assert.deepEqual(socket.readNackedIds(), ['refused']);
        assert.deepEqual(socket.counts.getCounts().refusalNacks, { sent: 1, withheld: 1, unaddressed: LARGEST_FRAMES_A_BURST - 1 });

        // Half a second returns four of the largest frames to each bucket.
        socket.clock.epochMs += 500;
        for (let index = 0; index < 4; index += 1) {
            await socket.receive(junk);
        }
        await socket.receive(toLargestFrame(createRoomMessage('refused-later')));

        assert.deepEqual(socket.readNackedIds(), ['refused', 'refused-later']);
    }
    finally {
        await socket.close();
    }
});

test('a guest\'s message outside its room and its binary frame reach no authority', async () => {
    const socket = await openSocket('guest');
    try {
        const outside = { ...createRoomMessage('outside'), targets: { mode: 'broadcast', scope: 'world' } } satisfies ALMessage;
        await socket.receive(JSON.stringify(outside));
        await socket.receive(new TextEncoder().encode(JSON.stringify(createRoomMessage('binary'))).buffer);
        await socket.receive(JSON.stringify(createRoomMessage('inside')));

        assert.deepEqual(socket.authorized, ['inside']);
        assert.deepEqual(socket.readNackedIds(), []);
    }
    finally {
        await socket.close();
    }
});

test('a guest\'s refused message outside its room gets no NACK, as before', async () => {
    const socket = await openSocket('guest');
    try {
        const outside = { ...createRoomMessage('outside'), targets: { mode: 'broadcast', scope: 'world' } } satisfies ALMessage;
        for (let index = 0; index < LARGEST_FRAMES_A_BURST; index += 1) {
            await socket.receive('a'.repeat(LARGEST_FRAME_BYTES));
        }
        await socket.receive(toLargestFrame(outside));

        assert.deepEqual(socket.readNackedIds(), []);
        assert.deepEqual(socket.counts.getCounts().refusalNacks, { sent: 0, withheld: 0, unaddressed: 1 });
    }
    finally {
        await socket.close();
    }
});

test('a guest\'s message that waits for its room is dropped when a newer connection replaces its own meanwhile', async () => {
    const roomReads = [Promise.withResolvers<GroupSnapshot | undefined>()];
    let reads = 0;
    const socket = await openSocket('guest', () => {
        reads += 1;
        return reads === 1 ? Promise.resolve(createGuestRoom()) : roomReads[0].promise;
    });
    try {
        socket.clock.epochMs += 2_000;
        const waiting = socket.receive(JSON.stringify(createRoomMessage('on-replaced')));
        socket.connect(2);
        roomReads[0].resolve(createGuestRoom());
        await waiting;

        assert.deepEqual(socket.authorized, []);
    }
    finally {
        await socket.close();
    }
});
