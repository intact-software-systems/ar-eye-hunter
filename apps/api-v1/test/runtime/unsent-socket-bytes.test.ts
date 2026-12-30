import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';

import { configureGroupStateSnapshotRepository } from '@shared/repository/group-state-snapshots-repository.ts';
import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { RoomGuestSocket } from '../../src/runtime/room-guest-socket.ts';
import { toCompressingServerSocket } from '../../src/runtime/to-compressing-server-socket.ts';
import { TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';

const LARGE_TEXT = 'x'.repeat(64 * 1024);
/** Far more than the operating system takes for a client that does not read. */
const HELD_BYTES = 8 * 1024 * 1024;

test('a real socket says how much waits in it and how far it has drained, a guest\'s socket too', async () => {
    configureGroupStateSnapshotRepository({ ttlMs: 10_000 });
    const opened = Promise.withResolvers<ConnectionContext.Socket>();
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: (request, bunServer) => bunServer.upgrade(request) ? undefined : new Response(null, { status: 400 }),
        websocket: { open: (socket) => opened.resolve(toCompressingServerSocket(socket)), message: () => undefined }
    });
    const client = connect({ host: '127.0.0.1', port: Number(server.port) });
    client.on('data', () => undefined);
    client.write([
        'GET / HTTP/1.1',
        'Host: 127.0.0.1',
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Version: 13',
        `Sec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}`,
        '\r\n'
    ].join('\r\n'));
    const guest = new RoomGuestSocket({
        guest: { roomRef: { ...TEST_GROUP_SCOPE, groupId: 'market' }, clientId: 'guest', sessionId: 'guest-session' },
        readSnapshot: async () => undefined,
        now: Date.now,
        serverPeerId: 'server'
    });
    try {
        const socket = await opened.promise;
        const guestSocket = guest.wrap(socket);
        socket.send('a frame that passes at once');
        assert.deepEqual(readCounts(socket), { unsent: 0, queued: 0 });

        client.pause();
        while (readCounts(socket).unsent < HELD_BYTES) {
            socket.send(LARGE_TEXT);
        }
        const full = readCounts(socket);
        assert.equal(full.queued, full.unsent);

        client.resume();
        while (readCounts(socket).unsent === full.unsent) {
            await Bun.sleep(0);
        }
        client.pause();
        const partlyDrained = readCounts(socket);
        assert.ok(partlyDrained.unsent > 0);
        assert.equal(partlyDrained.queued, full.queued);
        assert.deepEqual(readCounts(guestSocket), partlyDrained);

        // The write may drain the socket too and then hides its own frame; it never counts more than its frame.
        socket.send(LARGE_TEXT);
        const grownBytes = readCounts(socket).queued - partlyDrained.queued;
        assert.ok(grownBytes >= 0 && grownBytes <= LARGE_TEXT.length + 10);
    }
    finally {
        guest.close();
        client.destroy();
        await server.stop(true);
    }
});

function readCounts(socket: ConnectionContext.Socket) {
    return { unsent: socket.getUnsentBytes?.(), queued: socket.getQueuedBytes?.() } as { unsent: number; queued: number; };
}
