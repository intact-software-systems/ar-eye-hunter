import { spyOn, test } from 'bun:test';
import type { WSContext } from 'hono/ws';
import assert from 'node:assert/strict';

import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import { configureGroupStateSnapshotRepository } from '@shared/repository/group-state-snapshots-repository.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, socketClockRequest } from '@shared/websocket/socket-clock.ts';

import { createJsonWebSocketEvents } from '../../src/runtime/create-json-web-socket-events.ts';
import { RoomGuestSocket } from '../../src/runtime/room-guest-socket.ts';
import type { BunServerSocket } from '../../src/runtime/to-compressing-server-socket.ts';
import { TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';

test.each([
    { id: 'b1d5e0c4a7f2963e8d0b1c2a3f4e5d6c7b8a9f01', committedAtEpochMs: 1_799_999_000_000 },
    null
])('the socket clock reply states the build the server states on /api/time: %p', async (build: PlatformBuild | null) => {
    const sent: string[] = [];
    const socket: ConnectionContext.Socket = {
        readyState: 1,
        send: (text) => sent.push(text),
        close: () => undefined
    };
    const ws = { raw: socket } as WSContext<ConnectionContext.Socket>;
    const events = createJsonWebSocketEvents(
        new JsonWebSocketServer(),
        { id: 'session-1', generationId: 'generation-1', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'node-a', nowEpochMs: () => 2_000, build }
    );
    const nonce = crypto.randomUUID();

    events.onOpen?.(new Event('open'), ws);
    await events.onMessage?.(new MessageEvent('message', { data: socketClockRequest(nonce) }), ws);

    const prefix = SOCKET_CLOCK_REPLY_PREFIX + nonce + ' ';
    assert.equal(sent.length, 1);
    assert.ok(sent[0]?.startsWith(prefix));
    assert.deepEqual(JSON.parse(sent[0].slice(prefix.length)), { serverPeerId: 'node-a', serverNowEpochMs: 2_000, build });
});

test('a frame arriving after the server closed its socket gets no clock reply and reaches no message callback', async () => {
    const sent: string[] = [];
    const dispatched: string[] = [];
    const socket: ConnectionContext.Socket = {
        readyState: 1,
        send: (text) => sent.push(text),
        close: () => undefined
    };
    const ws = { raw: socket } as WSContext<ConnectionContext.Socket>;
    const socketServer = new JsonWebSocketServer().onMessageDo('recorder', {
        onMessage: (_connection, decode) => {
            dispatched.push(JSON.stringify(decode()));
            return Promise.resolve();
        }
    });
    const events = createJsonWebSocketEvents(
        socketServer,
        { id: 'session-1', generationId: 'generation-1', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'node-a', nowEpochMs: () => 2_000, build: null }
    );
    events.onOpen?.(new Event('open'), ws);
    await events.onMessage?.(new MessageEvent('message', { data: '{"before":"close"}' }), ws);

    assert.equal(socketServer.closeConnection('session-1', 1000, 'auth-logout'), true);
    events.onClose?.(new CloseEvent('close', { code: 1000, reason: 'auth-logout' }), ws);
    await events.onMessage?.(new MessageEvent('message', { data: socketClockRequest(crypto.randomUUID()) }), ws);
    await events.onMessage?.(new MessageEvent('message', { data: '{"after":"close"}' }), ws);

    assert.deepEqual({ sent, dispatched }, { sent: [], dispatched: ['{"before":"close"}'] });
});

const LARGEST_MESSAGE = 'a'.repeat(128 * 1_024);
const OVERSIZED_MESSAGE = LARGEST_MESSAGE + 'a';

/** What the server does to one connection whose messages arrive each at its own instant, warnings as Bun prints them. */
async function observeConnection(
    messages: readonly { readonly data: string; readonly atEpochMs: number; }[],
    guestSocket?: RoomGuestSocket
): Promise<{ readonly closeCodes: readonly (number | undefined)[]; readonly warnings: readonly string[]; }> {
    const closeCodes: (number | undefined)[] = [];
    const warnings: string[] = [];
    let nowEpochMs = 0;
    const socket: ConnectionContext.Socket = {
        readyState: 1,
        send: (text) => text.length,
        // Bun runs the close event inside the close call.
        close: (code, reason) => {
            closeCodes.push(code);
            events.onClose?.(new CloseEvent('close', { code, reason }), ws);
        }
    };
    const ws = { raw: socket } as WSContext<ConnectionContext.Socket>;
    const events = createJsonWebSocketEvents(
        new JsonWebSocketServer().onMessageDo('limited', {
            maxMessageBytes: AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes,
            onMessage: () => Promise.resolve()
        }),
        { id: 'session-1', generationId: 'generation-1', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'node-a', nowEpochMs: () => nowEpochMs, build: null, guestSocket }
    );
    const warn = spyOn(console, 'warn').mockImplementation((...values) => {
        warnings.push(values.map((value) => typeof value === 'string' ? value : Bun.inspect(value)).join(' '));
    });
    try {
        events.onOpen?.(new Event('open'), ws);
        for (const { data, atEpochMs } of messages) {
            nowEpochMs = atEpochMs;
            await events.onMessage?.(new MessageEvent('message', { data }), ws);
        }
        return { closeCodes, warnings };
    }
    finally {
        warn.mockRestore();
    }
}

const LEFT_OPEN = { closeCodes: [], warnings: [] };
const CLOSED_ONCE = { closeCodes: [1009], warnings: ['WebSocket session-1 closed: too many oversized messages'] };

test.each([
    { name: 'the tenth within 10 s closes, once', data: OVERSIZED_MESSAGE, count: 11, everyMs: 1_111, observed: CLOSED_ONCE },
    { name: 'nine at once do not', data: OVERSIZED_MESSAGE, count: 9, everyMs: 0, observed: LEFT_OPEN },
    { name: 'a steady nine in 10 s do not', data: OVERSIZED_MESSAGE, count: 40, everyMs: 1_112, observed: LEFT_OPEN },
    { name: 'messages of exactly 128 KiB do not', data: LARGEST_MESSAGE, count: 40, everyMs: 0, observed: LEFT_OPEN }
])('messages over 128 KiB on one connection: $name', async ({ data, count, everyMs, observed }) => {
    const messages = Array.from({ length: count }, (_, index) => ({ data, atEpochMs: index * everyMs }));

    assert.deepEqual(await observeConnection(messages), observed);
});

test('the tenth message over 128 KiB closes a guest too, whose socket refuses every message', async () => {
    configureGroupStateSnapshotRepository({ ttlMs: 10_000 });
    const guestSocket = new RoomGuestSocket({
        guest: { roomRef: { ...TEST_GROUP_SCOPE, groupId: 'market' }, clientId: 'guest', sessionId: 'session-1' },
        readSnapshot: () => Promise.resolve(undefined),
        now: () => 0,
        serverPeerId: 'node-a'
    });

    const messages = Array.from({ length: 11 }, () => ({ data: OVERSIZED_MESSAGE, atEpochMs: 0 }));

    assert.deepEqual(await observeConnection(messages, guestSocket), CLOSED_ONCE);
});

test('a clock reply that has to wait counts in what its connection holds, a guest\'s too', async () => {
    configureGroupStateSnapshotRepository({ ttlMs: 10_000 });
    let unsentBytes = 0;
    const socket: BunServerSocket = {
        readyState: 1,
        getBufferedAmount: () => unsentBytes,
        send: (text) => {
            unsentBytes += text.length;
            return -1;
        },
        close: () => undefined
    };
    const ws = { raw: socket } as WSContext<ConnectionContext.Socket>;
    const socketServer = new JsonWebSocketServer();
    const guestSocket = new RoomGuestSocket({
        guest: { roomRef: { ...TEST_GROUP_SCOPE, groupId: 'market' }, clientId: 'guest', sessionId: 'session-1' },
        readSnapshot: () => Promise.resolve(undefined),
        now: () => 0,
        serverPeerId: 'node-a'
    });
    const events = createJsonWebSocketEvents(
        socketServer,
        { id: 'session-1', generationId: 'generation-1', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'node-a', nowEpochMs: () => 2_000, build: null, guestSocket }
    );
    events.onOpen?.(new Event('open'), ws);

    await events.onMessage?.(new MessageEvent('message', { data: socketClockRequest(crypto.randomUUID()) }), ws);

    const connection = socketServer.connections.get('session-1');
    assert.ok(unsentBytes > 0);
    assert.equal(connection?.socket.getQueuedBytes?.(), unsentBytes);
    guestSocket.close();
});

test.each([
    { sendStatus: 143, expectedCount: 1 },
    { sendStatus: 0, expectedCount: 0 }
])('a clock reply counts as a sent frame unless the socket dropped it: %p', async ({ sendStatus, expectedCount }) => {
    const sent: string[] = [];
    const socket: ConnectionContext.Socket = {
        readyState: 1,
        send: (text) => {
            sent.push(text);
            return sendStatus;
        },
        close: () => undefined
    };
    const ws = { raw: socket } as WSContext<ConnectionContext.Socket>;
    const reported: JsonWebSocketServer.SentFrame[] = [];
    const events = createJsonWebSocketEvents(
        new JsonWebSocketServer().onWebsocketCallbacksDo('sent-frames', {
            onFrameSent: (frame) => reported.push(frame)
        }),
        { id: 'session-1', generationId: 'generation-1', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'node-å', nowEpochMs: () => 2_000, build: null }
    );

    events.onOpen?.(new Event('open'), ws);
    await events.onMessage?.(
        new MessageEvent('message', { data: socketClockRequest(crypto.randomUUID()) }),
        ws
    );

    assert.deepEqual(
        reported,
        Array.from({ length: expectedCount }, () => ({
            topicId: 'rallar.clock.reply.v1',
            byteLength: Buffer.byteLength(sent[0])
        }))
    );
});
