import { test } from 'bun:test';
import type { WSContext } from 'hono/ws';
import assert from 'node:assert/strict';

import type { PlatformBuild } from '@shared/api/api-config.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, socketClockRequest } from '@shared/websocket/socket-clock.ts';

import { createJsonWebSocketEvents } from '../../src/runtime/create-json-web-socket-events.ts';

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
        onMessage: (_connection, message) => {
            dispatched.push(JSON.stringify(message));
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
