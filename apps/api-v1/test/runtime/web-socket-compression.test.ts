import { spyOn, test } from 'bun:test';
import { Hono } from 'hono';
import { upgradeWebSocket, websocket } from 'hono/bun';
import assert from 'node:assert/strict';
import { connect, type Socket } from 'node:net';
import { constants, deflateRawSync } from 'node:zlib';

import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { JsonWebSocketServer, type TopicWebSocketMessage } from '@shared/websocket/json-web-socket-server.ts';

import defaultsSource from '../../resources/configuration/defaults-config.json' with { type: 'json' };

import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import { createJsonWebSocketEvents } from '../../src/runtime/create-json-web-socket-events.ts';
import { toApiBunServeOptions } from '../../src/runtime/to-api-bun-serve-options.ts';
import { validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';

const FINAL_TEXT_FRAME = 0x81;
const FINAL_COMPRESSED_TEXT_FRAME = 0xc1;

const ROOM_MESSAGE = { route: { topicId: 'room.position' }, text: 'a player moved to the next tile, '.repeat(20) };
const SMALL_MESSAGE = { route: { topicId: 'room.ready' } };

const MAX_MESSAGE_BYTES = 1_048_576;

function decodeWithEnvironment(values: Record<string, string>) {
    const environment = readApiV1ConfigurationEnvironment(values);
    return decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        defaultsSource,
        environmentSource: { ...environment.environmentSource, group: { roomOwnedAppDataBindings: [] } }
    });
}

interface ServedSocketServer {
    readonly port: number;
    readonly connected: Promise<void>;
    send(message: TopicWebSocketMessage): void;
    readonly received: readonly string[];
    stop(): Promise<void>;
}

/** The served options and socket events API-v1 runs with, on a free port. */
function serveSocketServer(environment: Record<string, string>, maxMessageBytes?: number): ServedSocketServer {
    const received: string[] = [];
    const opened = Promise.withResolvers<void>();
    const socketServer = new JsonWebSocketServer().onMessageDo('recorder', {
        maxMessageBytes,
        onMessage: (_connection, _message, event) => {
            received.push(event.data);
            return Promise.resolve();
        }
    }).onWebsocketCallbacksDo('opened', { onConnection: () => opened.resolve() });
    const app = new Hono().get(
        '/',
        upgradeWebSocket(() =>
            createJsonWebSocketEvents(
                socketServer,
                { id: 'session-1', generationId: 'generation-1', generationStartedAtEpochMs: 1, generationVersion: 1 },
                { serverPeerId: 'node-a', nowEpochMs: () => 2_000, build: null }
            )
        )
    );
    const server = Bun.serve({
        ...toApiBunServeOptions(decodeWithEnvironment(environment), { fetch: app.fetch, websocket }),
        hostname: '127.0.0.1',
        port: 0
    });
    return {
        port: Number(server.port),
        connected: opened.promise,
        send: (message) => socketServer.sendEncoded('session-1', socketServer.encode(message)),
        received,
        stop: () => server.stop(true)
    };
}

interface RawSocketClient {
    readonly acceptedExtensions: string;
    /** The first bytes of the frames the server sent, one entry per frame, once `count` arrived. */
    readFrames(count: number): Promise<readonly RawFrame[]>;
    write(bytes: Buffer): void;
    readonly closed: Promise<void>;
    close(): void;
}

interface RawFrame {
    readonly firstByte: number;
    readonly payloadBytes: number;
}

/** A plain TCP client, because Bun's own client does not tell whether a frame arrived compressed. */
async function connectRawClient(port: number, offeredExtensions: string | null): Promise<RawSocketClient> {
    const socket: Socket = connect({ host: '127.0.0.1', port });
    let bytes: Buffer = Buffer.alloc(0);
    let arrived = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    socket.on('close', () => closed.resolve());
    socket.on('data', (chunk: Buffer) => {
        bytes = Buffer.concat([bytes, chunk]);
        arrived.resolve();
        arrived = Promise.withResolvers<void>();
    });
    socket.write([
        'GET / HTTP/1.1',
        'Host: 127.0.0.1',
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Version: 13',
        `Sec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}`,
        ...(offeredExtensions === null ? [] : [`Sec-WebSocket-Extensions: ${offeredExtensions}`]),
        '\r\n'
    ].join('\r\n'));
    while (!bytes.includes('\r\n\r\n')) {
        await arrived.promise;
    }
    const headerBytes = bytes.indexOf('\r\n\r\n') + 4;
    const header = bytes.subarray(0, headerBytes).toString();
    return {
        acceptedExtensions: /sec-websocket-extensions: (.*)\r\n/i.exec(header)?.[1] ?? '',
        readFrames: async (count) => {
            while (toRawFrames(bytes.subarray(headerBytes)).length < count) {
                await arrived.promise;
            }
            return toRawFrames(bytes.subarray(headerBytes));
        },
        write: (frame) => socket.write(frame),
        closed: closed.promise,
        close: () => socket.destroy()
    };
}

/** Whole server frames only; the messages here stay under the 64 KiB that needs a wider length field. */
function toRawFrames(bytes: Buffer): readonly RawFrame[] {
    const frames: RawFrame[] = [];
    let offset = 0;
    while (offset + 4 <= bytes.length) {
        const short = bytes[offset + 1];
        const headerBytes = short === 126 ? 4 : 2;
        const payloadBytes = short === 126 ? bytes.readUInt16BE(offset + 2) : short;
        if (offset + headerBytes + payloadBytes > bytes.length) {
            break;
        }
        frames.push({ firstByte: bytes[offset], payloadBytes });
        offset += headerBytes + payloadBytes;
    }
    return frames;
}

async function readTwoIdenticalFrames(
    environment: Record<string, string>,
    offeredExtensions: string | null
): Promise<{ readonly acceptedExtensions: string; readonly frames: readonly RawFrame[]; }> {
    const server = serveSocketServer(environment);
    const client = await connectRawClient(server.port, offeredExtensions);
    try {
        await server.connected;
        server.send(ROOM_MESSAGE);
        server.send(ROOM_MESSAGE);
        return { acceptedExtensions: client.acceptedExtensions, frames: await client.readFrames(2) };
    }
    finally {
        client.close();
        await server.stop();
    }
}

test('by default a connection keeps its compression context, so a repeated message costs a few bytes', async () => {
    const { acceptedExtensions, frames } = await readTwoIdenticalFrames({}, 'permessage-deflate');

    assert.match(acceptedExtensions, /permessage-deflate/);
    assert.doesNotMatch(acceptedExtensions, /no_context_takeover/);
    assert.deepEqual(frames.map((frame) => frame.firstByte), [FINAL_COMPRESSED_TEXT_FRAME, FINAL_COMPRESSED_TEXT_FRAME]);
    assert.ok(frames[0].payloadBytes < JSON.stringify(ROOM_MESSAGE).length / 4);
    assert.ok(frames[1].payloadBytes < frames[0].payloadBytes / 2);
});

test('RALLAR_WS_COMPRESSION=shared compresses each message on its own in both directions', async () => {
    const { acceptedExtensions, frames } = await readTwoIdenticalFrames(
        { RALLAR_WS_COMPRESSION: 'shared' },
        'permessage-deflate'
    );

    assert.match(acceptedExtensions, /client_no_context_takeover/);
    assert.match(acceptedExtensions, /server_no_context_takeover/);
    assert.equal(frames[0].firstByte, FINAL_COMPRESSED_TEXT_FRAME);
    assert.equal(frames[1].payloadBytes, frames[0].payloadBytes);
});

test('RALLAR_WS_COMPRESSION=off negotiates no compression and sends every frame as it is', async () => {
    const { acceptedExtensions, frames } = await readTwoIdenticalFrames(
        { RALLAR_WS_COMPRESSION: 'off' },
        'permessage-deflate'
    );

    assert.equal(acceptedExtensions, '');
    assert.deepEqual(
        frames,
        Array(2).fill({
            firstByte: FINAL_TEXT_FRAME,
            payloadBytes: JSON.stringify(ROOM_MESSAGE).length
        })
    );
});

test('a client that offers no compression receives plain frames from a compressing server', async () => {
    const { acceptedExtensions, frames } = await readTwoIdenticalFrames({}, null);

    assert.equal(acceptedExtensions, '');
    assert.deepEqual(frames.map((frame) => frame.firstByte), [FINAL_TEXT_FRAME, FINAL_TEXT_FRAME]);
});

test('a small frame is sent as it is on a compressing connection', async () => {
    const server = serveSocketServer({});
    const client = await connectRawClient(server.port, 'permessage-deflate');
    try {
        await server.connected;
        server.send(SMALL_MESSAGE);

        assert.deepEqual(await client.readFrames(1), [{
            firstByte: FINAL_TEXT_FRAME,
            payloadBytes: JSON.stringify(SMALL_MESSAGE).length
        }]);
    }
    finally {
        client.close();
        await server.stop();
    }
});

test.each(['dedicated', 'shared', 'off'])('with %s both sides read every message back unchanged and in order', async (compression) => {
    const server = serveSocketServer({ RALLAR_WS_COMPRESSION: compression });
    const messages = Array.from(
        { length: 50 },
        (_, index) => index % 5 === 0 ? { ...SMALL_MESSAGE, index } : { ...ROOM_MESSAGE, index, name: 'Ærlig 🐻 '.repeat(index) }
    );
    const clientReceived: string[] = [];
    const client = new WebSocket(`ws://127.0.0.1:${server.port}`);
    const done = Promise.withResolvers<void>();
    client.onmessage = (event) => {
        clientReceived.push(event.data);
        if (clientReceived.length === messages.length) {
            done.resolve();
        }
    };
    try {
        await server.connected;
        await new Promise<void>((resolve) => client.readyState === WebSocket.OPEN ? resolve() : client.onopen = () => resolve());
        messages.forEach((message) => client.send(JSON.stringify(message)));
        while (server.received.length < messages.length) {
            await Bun.sleep(1);
        }
        messages.forEach((message) => server.send(message));
        await done.promise;

        const texts = messages.map((message) => JSON.stringify(message));
        assert.deepEqual(server.received, texts);
        assert.deepEqual(clientReceived, texts);
    }
    finally {
        client.close();
        await server.stop();
    }
});

/** A JSON message of exactly `bytes` bytes. */
function toMessageText(bytes: number): string {
    return JSON.stringify({ text: 'a'.repeat(bytes - JSON.stringify({ text: '' }).length) });
}

/** A masked client frame (the mask is zero) whose compressed payload needs the 16-bit length field. */
function toCompressedClientFrame(text: string): Buffer {
    const flushed = deflateRawSync(text, { finishFlush: constants.Z_SYNC_FLUSH });
    const payload = flushed.subarray(0, flushed.length - 4);
    const header = Buffer.from([FINAL_COMPRESSED_TEXT_FRAME, 0x80 | 126, 0, 0, 0, 0, 0, 0]);
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
}

test('a small compressed frame that unpacks past 1 MiB closes the connection unread', async () => {
    const server = serveSocketServer({});
    const client = await connectRawClient(server.port, 'permessage-deflate');
    try {
        await server.connected;
        const largest = toCompressedClientFrame(toMessageText(MAX_MESSAGE_BYTES));
        assert.ok(largest.length < 2_048);
        client.write(largest);
        client.write(toCompressedClientFrame(toMessageText(MAX_MESSAGE_BYTES + 1)));
        await client.closed;

        assert.deepEqual(server.received.map((text) => text.length), [MAX_MESSAGE_BYTES]);
    }
    finally {
        client.close();
        await server.stop();
    }
});

test.each(['dedicated', 'shared', 'off'])('with %s a client that sends over 1 MiB reads close code 1009', async (compression) => {
    const server = serveSocketServer({ RALLAR_WS_COMPRESSION: compression });
    const client = new WebSocket(`ws://127.0.0.1:${server.port}`);
    const closeCode = new Promise<number>((resolve) => client.onclose = (event) => resolve(event.code));
    try {
        await new Promise<void>((resolve) => client.onopen = () => resolve());
        client.send(toMessageText(MAX_MESSAGE_BYTES + 1));

        assert.equal(await closeCode, 1009);
        assert.deepEqual(server.received, []);
    }
    finally {
        client.close();
        await server.stop();
    }
});

test('a client that keeps sending small frames that unpack past 128 KiB is closed once, after ten', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const server = serveSocketServer({}, AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes);
    const client = await connectRawClient(server.port, 'permessage-deflate');
    try {
        await server.connected;
        const frame = toCompressedClientFrame(toMessageText(MAX_MESSAGE_BYTES));
        const readable = toCompressedClientFrame(toMessageText(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes));
        client.write(Buffer.concat([
            ...Array<Buffer>(9).fill(frame),
            readable,
            ...Array<Buffer>(191).fill(frame),
            readable
        ]));
        await client.closed;

        assert.deepEqual(server.received.map((text) => text.length), [AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes]);
        assert.equal(warn.mock.calls.length, 1);
    }
    finally {
        client.close();
        await server.stop();
        warn.mockRestore();
    }
});

test('an unknown compression mode is a configuration error', () => {
    assert.throws(
        () => decodeWithEnvironment({ RALLAR_WS_COMPRESSION: 'gzip' }),
        (error) =>
            error instanceof ApiV1ConfigurationError &&
            error.issues.some((issue) => issue.path === 'http.webSocketCompression')
    );
});
