import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';

import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { RoomGuestSocket } from '../../src/runtime/room-guest-socket.ts';
import { toCompressingServerSocket } from '../../src/runtime/to-compressing-server-socket.ts';
import { TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';

const LARGE_TEXT = 'x'.repeat(64 * 1024);

test('a socket whose client stops reading states the bytes the server still holds for it, a guest\'s socket too', async () => {
    const opened = Promise.withResolvers<ConnectionContext.Socket>();
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: (request, bunServer) => bunServer.upgrade(request) ? undefined : new Response(null, { status: 400 }),
        websocket: { open: (socket) => opened.resolve(toCompressingServerSocket(socket)), message: () => undefined }
    });
    const client = connect({ host: '127.0.0.1', port: Number(server.port) });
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
        assert.equal(socket.getUnsentBytes?.(), 0);

        client.pause();
        for (let copy = 0; copy < 1_000 && socket.getUnsentBytes?.() === 0; copy += 1) {
            socket.send(LARGE_TEXT);
        }

        const unsentBytes = socket.getUnsentBytes?.() ?? 0;
        assert.ok(unsentBytes > 0);
        assert.equal(guestSocket.getUnsentBytes?.(), unsentBytes);
    }
    finally {
        guest.close();
        client.destroy();
        await server.stop(true);
    }
});
