import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { constants, deflateRawSync } from 'node:zlib';

/**
 * Shows that the server sends text uncompressed while a compressed frame of the client has arrived only in part. It
 * prints what the frames of the server were like before, during and after. Usage:
 * bun server.ts dedicated (it prints its port), then: node client.ts <port>
 */
type Phase = 'before' | 'half a frame has arrived' | 'the frame is complete';
const seen: Record<Phase, string[]> = { before: [], 'half a frame has arrived': [], 'the frame is complete': [] };
let phase: Phase = 'before';
let received = Buffer.alloc(0);
let isUpgraded = false;

const socket = connect(Number(process.argv[2]), '127.0.0.1');
socket.write([
    'GET / HTTP/1.1',
    'Host: probe',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
    'Sec-WebSocket-Version: 13',
    'Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits',
    '\r\n'
].join('\r\n'));
socket.on('data', (data) => {
    received = Buffer.concat([received, data]);
    if (!isUpgraded) {
        received = received.subarray(received.indexOf('\r\n\r\n') + 4);
        isUpgraded = true;
    }
    readFrames();
});

function readFrames(): void {
    while (received.length >= 4) {
        const isLong = (received[1]! & 127) === 126;
        const header = isLong ? 4 : 2;
        const length = isLong ? received.readUInt16BE(2) : received[1]! & 127;
        if (received.length < header + length) {
            return;
        }
        seen[phase].push(`${received[0]! & 0x40 ? 'compressed' : 'plain'} ${length}`);
        received = received.subarray(header + length);
    }
}

const text = deflateRawSync(randomBytes(3000).toString('hex'), { finishFlush: constants.Z_SYNC_FLUSH }).subarray(0, -4);
const mask = randomBytes(4);
const frame = Buffer.concat([
    Buffer.from([0xc1, 0x80 | 126, text.length >> 8, text.length & 255]),
    mask,
    Buffer.from(text.map((byte, index) => byte ^ mask[index % 4]!))
]);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
await wait(900);
phase = 'half a frame has arrived';
socket.write(frame.subarray(0, 1000));
await wait(1000);
phase = 'the frame is complete';
socket.write(frame.subarray(1000));
await wait(1000);
for (const [name, frames] of Object.entries(seen)) {
    console.log(`${name}: ${[...new Set(frames)].join(', ')} (${frames.length} frames)`);
}
process.exit(0);
