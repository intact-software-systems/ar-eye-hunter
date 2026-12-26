import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import path from 'node:path';
import { constants, createDeflateRaw } from 'node:zlib';

import type { WireCapture, WireCaptureFrame } from '../wire-recorder.ts';
import { SOCKET_COMPRESSION_MODES, type SocketCompressionMode } from './socket-compression-modes.ts';

/**
 * What compression costs a server: plays one recorded Grumpy Town window to and from many sockets, unpaced.
 * `bun bench-socket-compression.ts` runs every mode three times, each in a process of its own.
 */
const CONNECTIONS = 300;
const capture = readCapture();
const [host, guest] = capture.members;

const [role, mode, port] = process.argv.slice(2) as [string | undefined, SocketCompressionMode, string];
if (role === 'server') {
    await runServer();
}
else if (role === 'clients') {
    await runClients(Number(port));
}
else {
    console.log('| Mode | send, ms CPU per guest second | receive, ms CPU per host second | KiB per connection |');
    console.log('| --- | --- | --- | --- |');
    for (const name of Object.keys(SOCKET_COMPRESSION_MODES)) {
        const runs = [1, 2, 3].map(() => {
            const { stdout } = Bun.spawnSync([process.execPath, import.meta.path, 'server', name], {
                stderr: 'inherit'
            });
            return JSON.parse(stdout.toString()) as { sendMs: number; receiveMs: number; kibPerConnection: number; };
        });
        const toRange = (key: keyof (typeof runs)[number], digits: number) => {
            const [low, median, high] = runs.map((run) => run[key]).toSorted((left, right) => left - right);
            return `${median.toFixed(digits)} (${low.toFixed(digits)}–${high.toFixed(digits)})`;
        };
        console.log(
            `| ${name} | ${toRange('sendMs', 2)} | ${toRange('receiveMs', 2)} | ${toRange('kibPerConnection', 0)} |`
        );
    }
}

async function runServer(): Promise<void> {
    const down = readTexts(guest.frames, 'received');
    const upCount = readTexts(host.frames, 'sent').length * CONNECTIONS;
    const sockets: Bun.ServerWebSocket<undefined>[] = [];
    let receivedCount = 0;
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: (request: Request, self: Bun.Server<undefined>) =>
            self.upgrade(request) ? undefined : new Response(null, { status: 400 }),
        websocket: {
            perMessageDeflate: SOCKET_COMPRESSION_MODES[mode],
            open: (socket: Bun.ServerWebSocket<undefined>) => void sockets.push(socket),
            message: () => void (receivedCount += 1)
        }
    } as never);
    Bun.gc(true);
    const rssBefore = process.memoryUsage.rss();
    const clients = Bun.spawn([process.execPath, import.meta.path, 'clients', mode, String(server.port)], {
        stdin: 'pipe',
        stderr: 'inherit'
    });
    await waitUntil(() => sockets.length === CONNECTIONS);

    const sendFrom = process.cpuUsage();
    for (const text of down) {
        for (const socket of sockets) {
            socket.send(text, mode !== 'off');
        }
        await waitUntil(() => sockets.every((socket) => socket.getBufferedAmount() === 0));
    }
    const sendMs = readCpuMs(sendFrom);

    const receiveFrom = process.cpuUsage();
    clients.stdin.write('send\n');
    await clients.stdin.flush();
    await waitUntil(() => receivedCount === upCount);
    const receiveMs = readCpuMs(receiveFrom);

    Bun.gc(true);
    const connectionSeconds = CONNECTIONS * capture.windowMs / 1000;
    console.log(JSON.stringify({
        sendMs: sendMs / connectionSeconds,
        receiveMs: receiveMs / connectionSeconds,
        kibPerConnection: (process.memoryUsage.rss() - rssBefore) / 1024 / CONNECTIONS
    }));
    clients.kill();
    process.exit();
}

async function runClients(serverPort: number): Promise<void> {
    const upload = await toClientFrames(readTexts(host.frames, 'sent'));
    const sockets = await Promise.all(Array.from({ length: CONNECTIONS }, () => openSocket(serverPort)));
    for await (const _line of console) {
        for (const frame of upload) {
            await Promise.all(sockets.map((socket) => new Promise((resolve) => socket.write(frame, resolve))));
        }
    }
}

/** A bare TCP client that reads and drops what it is sent, so that it costs the machine little. */
async function openSocket(serverPort: number): Promise<Socket> {
    const socket = connect(serverPort, '127.0.0.1');
    socket.write(
        'GET / HTTP/1.1\r\nHost: bench\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
            'Sec-WebSocket-Key: MTIzNDU2Nzg5MDEyMzQ1Ng==\r\nSec-WebSocket-Version: 13\r\n' +
            'Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits\r\n\r\n'
    );
    await new Promise((resolve) => socket.once('data', resolve));
    return socket.resume();
}

/** The same bytes suit every client, since each starts from the same empty context and masks with zero. */
async function toClientFrames(texts: readonly string[]): Promise<readonly Buffer[]> {
    const options = SOCKET_COMPRESSION_MODES[mode];
    if (options === false) {
        return texts.map((text) => toFrame(Buffer.from(text), false));
    }
    const frames: Buffer[] = [];
    let deflate = createDeflateRaw();
    for (const text of texts) {
        if (options.decompress === 'shared') {
            deflate = createDeflateRaw();
        }
        const chunks: Buffer[] = [];
        const collect = (chunk: Buffer) => chunks.push(chunk);
        deflate.on('data', collect);
        deflate.write(text);
        await new Promise<void>((resolve) => deflate.flush(constants.Z_SYNC_FLUSH, resolve));
        deflate.off('data', collect);
        frames.push(toFrame(Buffer.concat(chunks).subarray(0, -4), true));
    }
    return frames;
}

function toFrame(payload: Buffer, isCompressed: boolean): Buffer {
    const head = Buffer.alloc(14);
    head[0] = isCompressed ? 0xc1 : 0x81;
    head[1] = 0x80 | 127;
    head.writeBigUInt64BE(BigInt(payload.length), 2);
    return Buffer.concat([head, payload]);
}

function readCapture(): WireCapture {
    const folder = path.resolve(import.meta.dirname, '../../../../../tmp/perf/wire/captures');
    return JSON.parse(readFileSync(path.join(folder, 'grumpy-town-moving-2-1.json'), 'utf8'));
}

function readTexts(frames: readonly WireCaptureFrame[], direction: WireCaptureFrame['direction']): readonly string[] {
    return frames.filter((frame) => frame.direction === direction).map(({ text }) => text);
}

function readCpuMs(from: NodeJS.CpuUsage): number {
    const { user, system } = process.cpuUsage(from);
    return (user + system) / 1000;
}

async function waitUntil(isDone: () => boolean): Promise<void> {
    while (!isDone()) {
        await Bun.sleep(1);
    }
}
