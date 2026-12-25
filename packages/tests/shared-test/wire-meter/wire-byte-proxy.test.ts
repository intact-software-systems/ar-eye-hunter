import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';

import { WireByteProxy } from '@shared-test/wire-meter/wire-byte-proxy.ts';

const UPGRADE = 'GET /ws/one?ticket=a HTTP/1.1\r\nHost: api\r\nUpgrade: websocket\r\n\r\n';
const ANSWER = 'HTTP/1.1 101 Switching Protocols\r\n\r\n';
const closers: (() => object | Promise<void>)[] = [];

afterEach(async () => {
    for (const close of closers.splice(0).toReversed()) {
        await close();
    }
});

/** Answers any upgrade with its first frame in the same write, as a server that sends on open can. */
async function openProxiedServer(firstFrame: Buffer): Promise<WireByteProxy> {
    const server = createServer((socket) => {
        socket.once('data', () => socket.write(Buffer.concat([Buffer.from(ANSWER), firstFrame])));
        socket.on('error', () => undefined);
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    closers.push(() => server.close());
    const proxy = await WireByteProxy.open({ listenPort: 0, upstreamPort: (server.address() as AddressInfo).port });
    closers.push(() => proxy.close());
    return proxy;
}

async function openClient(proxy: WireByteProxy, request: string) {
    const client = connect(proxy.port, '127.0.0.1');
    closers.push(() => client.destroy());
    client.write(request);
    const [answer] = await once(client, 'data') as [Buffer];
    return { client, answer };
}

it('counts the frames of a WebSocket connection and leaves its handshake out', async () => {
    const proxy = await openProxiedServer(Buffer.from([0x81, 0x01, 0x61]));
    const { client, answer } = await openClient(proxy, UPGRADE);
    client.write(Buffer.alloc(9));
    const window = { target: '/ws/one?ticket=a', fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };

    await expect.poll(() => proxy.computeByteLength(window)).toEqual({ received: 3, sent: 9 });
    expect(answer.toString('latin1')).toBe(`${ANSWER}\x81\x01a`);
    expect(proxy.computeByteLength({ ...window, fromMs: window.toMs })).toEqual({ received: 0, sent: 0 });
});

it('passes an ordinary request through and counts no connection for it', async () => {
    const proxy = await openProxiedServer(Buffer.from('body'));
    const { answer } = await openClient(proxy, 'GET /api/config HTTP/1.1\r\nHost: api\r\n\r\n');

    expect(answer.toString()).toBe(`${ANSWER}body`);
    expect(proxy.computeByteLength({ target: '/api/config', fromMs: 0, toMs: Number.MAX_SAFE_INTEGER }))
        .toEqual({ received: 0, sent: 0 });
});
