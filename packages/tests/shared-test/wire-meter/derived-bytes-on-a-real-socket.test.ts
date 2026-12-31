import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { connect } from 'node:net';
import path from 'node:path';
import { expect, it } from 'vitest';

import { computeWireFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import type { WireFrame } from '@shared-test/wire-meter/wire-window.ts';

import { MIN_COMPRESSED_FRAME_CHARACTERS } from '../../../../apps/api-v1/src/runtime/to-compressing-server-socket.ts';

const SERVER = path.resolve(import.meta.dirname, '../../../../apps/api-v1/test/runtime/serve-compressed-frames.ts');
const CLOSE_FRAME_BYTES = 4;

/** What a match sends: whole states of about 8 KB of which little changes, and a clock reply's size of text between. */
function toText(index: number): string {
    return index % 6 === 5
        ? `rallar.clock.reply.v1 ${toHash(`nonce ${index}`)} ${'0123456789'.repeat(5)}`
        : JSON.stringify({
            id: { msgId: toHash(`message ${index}`), ts: 1_766_600_000_000 + index * 120 },
            route: { topicId: 'app.match' },
            payload: { typeId: 'match.frame', resource: JSON.stringify(JSON.stringify(toMatchState(index))) }
        });
}

/** The window starts on a connection whose context already holds what it carried before. */
const EARLIER_TEXTS = Array.from({ length: 40 }, (_, index) => toText(index));
const WINDOW_TEXTS = Array.from({ length: 80 }, (_, index) => toText(index + 40));

function toFrames(texts: readonly string[]): readonly WireFrame[] {
    return texts.map((text) => ({ atMs: 1, direction: 'received', text }));
}

function toMatchState(step: number) {
    return {
        players: Array.from({ length: 12 }, (_, player) => ({
            id: toHash(`player ${player}`),
            x: Math.sin(player * 7 + step / 9) * 50,
            y: Math.cos(player * 3 + step / 5) * 50,
            state: 'walking'
        })),
        props: Array.from({ length: 40 }, (_, prop) => ({
            id: `prop-${prop}`,
            kind: ['bench', 'lamp', 'bin'][prop % 3],
            x: Math.sin(prop) * 50,
            taken: false
        }))
    };
}

function toHash(name: string): string {
    return createHash('sha256').update(name).digest('hex');
}

/** What a client that accepts compression receives after the handshake, up to the close frame. */
async function readReceivedByteLength(compression: string, texts: readonly string[]): Promise<number> {
    const server = spawn('bun', ['run', SERVER, compression], { stdio: ['pipe', 'pipe', 'inherit'] });
    server.stdin.end(JSON.stringify(texts));
    const [port] = await once(server.stdout, 'data') as [Buffer];
    const client = connect(Number(port), '127.0.0.1');
    client.write([
        'GET / HTTP/1.1',
        'Host: 127.0.0.1',
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Version: 13',
        `Sec-WebSocket-Key: ${Buffer.alloc(16).toString('base64')}`,
        'Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits',
        '\r\n'
    ].join('\r\n'));
    const received = Buffer.concat(await client.toArray());
    expect(received.subarray(-CLOSE_FRAME_BYTES)).toEqual(Buffer.from([0x88, 0x02, 0x03, 0xe8]));
    return received.length - received.indexOf('\r\n\r\n') - 4 - CLOSE_FRAME_BYTES;
}

it('derives what a compressing API-v1 socket puts on the wire, to the byte', async () => {
    const figures = await computeWireFigures({
        workload: 'room',
        compression: 'off',
        run: 1,
        windowMs: 1_000,
        serverBytesByTopicId: {},
        serverCompressesFromCharacters: MIN_COMPRESSED_FRAME_CHARACTERS,
        pacingTopicId: null,
        members: [{
            role: 'guest',
            earlierFrames: toFrames(EARLIER_TEXTS),
            frames: toFrames(WINDOW_TEXTS),
            exchanges: [],
            connectionBytes: { received: 0, sent: 0 },
            httpConnectionBytes: null
        }]
    });
    const { deflated, resetDeflated } = figures.members[0].directions.received.captured;

    const readWindowByteLength = async (compression: string) =>
        await readReceivedByteLength(compression, [...EARLIER_TEXTS, ...WINDOW_TEXTS]) -
        await readReceivedByteLength(compression, EARLIER_TEXTS);

    expect({ deflated, resetDeflated }).toEqual({
        deflated: await readWindowByteLength('dedicated'),
        resetDeflated: await readWindowByteLength('shared')
    });
});
