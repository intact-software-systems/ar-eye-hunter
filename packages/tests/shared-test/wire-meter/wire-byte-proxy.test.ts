import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect as connectTls } from 'node:tls';
import { afterEach, expect, it } from 'vitest';

import { WireByteProxy } from '@shared-test/wire-meter/wire-byte-proxy.ts';

const UPGRADE = 'GET /ws/one?ticket=a HTTP/1.1\r\nHost: api\r\nUpgrade: websocket\r\n\r\n';
const ANSWER = 'HTTP/1.1 101 Switching Protocols\r\n\r\n';
const FRAME = Buffer.from([0x81, 0x01, 0x61]);
const WINDOW = { target: '/ws/one?ticket=a', fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };
/** Long enough for loopback TCP to deliver two writes apart. */
const CHUNK_GAP_MS = 50;
const closers: (() => object | Promise<void>)[] = [];

afterEach(async () => {
    for (const close of closers.splice(0).toReversed()) {
        await close();
    }
});

/** Answers any request with the given writes, each of which reaches the proxy as a chunk of its own. */
async function openProxiedServer(...writes: readonly Buffer[]): Promise<WireByteProxy> {
    const server = createServer((socket) => {
        let request = '';
        socket.on('data', async (chunk) => {
            request += chunk.toString('latin1');
            if (!request.endsWith('\r\n\r\n')) {
                return;
            }
            for (const bytes of writes) {
                socket.write(bytes);
                await sleep(CHUNK_GAP_MS);
            }
        });
        socket.on('error', () => undefined);
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    closers.push(() => server.close());
    const proxy = await WireByteProxy.open({ listenPort: 0, upstreamPort: (server.address() as AddressInfo).port });
    closers.push(() => proxy.close());
    return proxy;
}

/** As a server that sends on open can: the first frame in the write that ends the answer. */
function toAnswer(firstFrame: Buffer): Buffer {
    return Buffer.concat([Buffer.from(ANSWER), firstFrame]);
}

async function openClient(proxy: WireByteProxy, ...requestParts: readonly string[]) {
    const client = connect(proxy.port, '127.0.0.1');
    closers.push(() => client.destroy());
    const answered = once(client, 'data');
    for (const part of requestParts) {
        client.setNoDelay(true).write(part);
        await sleep(CHUNK_GAP_MS);
    }
    const [answer] = await answered as [Buffer];
    return { client, answer };
}

it('counts the frames of a WebSocket connection and leaves its handshake out', async () => {
    const proxy = await openProxiedServer(toAnswer(FRAME));
    const { client, answer } = await openClient(proxy, UPGRADE);
    client.write(Buffer.alloc(9));

    await expect.poll(() => proxy.computeByteLength(WINDOW).right).toEqual({ received: 3, sent: 9 });
    expect(answer.toString('latin1')).toBe(`${ANSWER}\x81\x01a`);
    expect(proxy.computeByteLength({ ...WINDOW, fromMs: WINDOW.toMs }).right).toEqual({ received: 0, sent: 0 });
});

it('leaves a handshake out whose request or answer arrives in two chunks', async () => {
    const answer = toAnswer(FRAME);
    const proxy = await openProxiedServer(answer.subarray(0, 20), answer.subarray(20));
    const { client } = await openClient(proxy, UPGRADE.slice(0, 40), UPGRADE.slice(40));
    client.write(Buffer.alloc(9));

    await expect.poll(() => proxy.computeByteLength(WINDOW).right).toEqual({ received: 3, sent: 9 });
});

it('passes an ordinary request through, and refuses to count a WebSocket it saw no upgrade request for', async () => {
    const proxy = await openProxiedServer(toAnswer(Buffer.from('body')));
    const { answer } = await openClient(proxy, 'GET /api/config HTTP/1.1\r\nHost: api\r\n\r\n');

    expect(answer.toString()).toBe(`${ANSWER}body`);
    expect(proxy.computeByteLength({ ...WINDOW, target: '/api/config' }).left).toContain('no upgrade request');
});

/**
 * A real TLS client's first record, offering the protocols a browser offers. The upstream answers it with 100 bytes that
 * are no TLS, because the proxy must count without reading them.
 */
async function openTlsClient(proxy: WireByteProxy, alpnProtocols: readonly string[]): Promise<void> {
    const client = connectTls({ port: proxy.port, host: '127.0.0.1', ALPNProtocols: [...alpnProtocols] });
    closers.push(() => client.destroy());
    await once(client, 'error');
}

async function openProxiedTlsServer(): Promise<Readonly<{ proxy: WireByteProxy; sentByteLengths: number[]; }>> {
    const sentByteLengths: number[] = [];
    const server = createServer((socket) => {
        socket.on('error', () => undefined);
        socket.once('data', (chunk) => {
            sentByteLengths.push(chunk.length);
            socket.write(Buffer.alloc(100));
        });
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    closers.push(() => server.close());
    const proxy = await WireByteProxy.open({ listenPort: 0, upstreamPort: (server.address() as AddressInfo).port });
    closers.push(() => proxy.close());
    return { proxy, sentByteLengths };
}

it('counts every byte of a browser\'s TLS connections, and tells its WebSocket from its HTTP by what it offers', async () => {
    const { proxy, sentByteLengths } = await openProxiedTlsServer();
    await openTlsClient(proxy, ['h2', 'http/1.1']);
    await openTlsClient(proxy, ['http/1.1']);
    await openTlsClient(proxy, ['h2', 'http/1.1']);

    const { webSocket, http } = proxy.computeTlsByteLengths(WINDOW).right!;
    expect({ webSocket: webSocket.received, http: http.received }).toEqual({ webSocket: 100, http: 200 });
    expect(webSocket.sent).toBeGreaterThanOrEqual(sentByteLengths[1]);
    expect(http.sent).toBeGreaterThanOrEqual(sentByteLengths[0] + sentByteLengths[2]);
    expect(proxy.computeTlsByteLengths({ ...WINDOW, fromMs: WINDOW.toMs }).left).toContain('0 WebSocket connections');
});

it('refuses to count a browser with two WebSockets, with none, or with a connection without TLS', async () => {
    const { proxy } = await openProxiedTlsServer();
    await openTlsClient(proxy, ['h2', 'http/1.1']);
    expect(proxy.computeTlsByteLengths(WINDOW).left).toContain('0 WebSocket connections');

    await openTlsClient(proxy, ['http/1.1']);
    expect(proxy.computeTlsByteLengths(WINDOW).left).toBeUndefined();
    await openTlsClient(proxy, ['http/1.1']);
    expect(proxy.computeTlsByteLengths(WINDOW).left).toContain('2 WebSocket connections');

    const other = await openProxiedTlsServer();
    await openTlsClient(other.proxy, ['http/1.1']);
    await openClient(other.proxy, 'GET /api/config HTTP/1.1\r\nHost: api\r\n\r\n');
    expect(other.proxy.computeTlsByteLengths(WINDOW).left).toContain('1 without TLS');
});
