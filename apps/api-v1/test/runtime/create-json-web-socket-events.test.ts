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

const LARGEST_MESSAGE = 'a'.repeat(128 * 1_024);
const OVERSIZED_MESSAGE = LARGEST_MESSAGE + 'a';

/** The codes the server closes one connection with when each message arrives at its own instant. */
async function readCloseCodes(
    messages: readonly { readonly data: string; readonly atEpochMs: number; }[]
): Promise<readonly (number | undefined)[]> {
    const closeCodes: (number | undefined)[] = [];
    let nowEpochMs = 0;
    const socket: ConnectionContext.Socket = {
        readyState: 1,
        send: (text) => text.length,
        close: (code) => closeCodes.push(code)
    };
    const ws = { raw: socket } as WSContext<ConnectionContext.Socket>;
    const events = createJsonWebSocketEvents(
        new JsonWebSocketServer(),
        { id: 'session-1', generationId: 'generation-1', generationStartedAtEpochMs: 1, generationVersion: 1 },
        { serverPeerId: 'node-a', nowEpochMs: () => nowEpochMs, build: null }
    );
    events.onOpen?.(new Event('open'), ws);
    for (const { data, atEpochMs } of messages) {
        nowEpochMs = atEpochMs;
        await events.onMessage?.(new MessageEvent('message', { data }), ws);
    }
    return closeCodes;
}

test.each([
    { name: 'the tenth within 10 s closes', data: OVERSIZED_MESSAGE, count: 10, everyMs: 1_111, codes: [1009] },
    { name: 'nine at once do not', data: OVERSIZED_MESSAGE, count: 9, everyMs: 0, codes: [] },
    { name: 'a steady nine in 10 s do not', data: OVERSIZED_MESSAGE, count: 40, everyMs: 1_112, codes: [] },
    { name: 'messages of exactly 128 KiB do not', data: LARGEST_MESSAGE, count: 40, everyMs: 0, codes: [] }
])('messages over 128 KiB on one connection: $name', async ({ data, count, everyMs, codes }) => {
    const messages = Array.from({ length: count }, (_, index) => ({ data, atEpochMs: index * everyMs }));

    assert.deepEqual(await readCloseCodes(messages), codes);
});
