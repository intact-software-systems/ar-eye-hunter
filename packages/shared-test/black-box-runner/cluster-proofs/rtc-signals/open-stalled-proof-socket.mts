import { randomBytes } from 'node:crypto';
import { connect, type Socket } from 'node:net';

import { toApiWsUrl, type ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';

/** A client that upgrades and then reads nothing more, so that what the server writes to it piles up on the way. */
export async function openStalledProofSocket(target: ToApiWsUrlInput): Promise<Socket> {
    const url = new URL(toApiWsUrl(target));
    const socket = connect({ host: url.hostname, port: Number(url.port) });
    socket.write([
        `GET ${url.pathname}${url.search} HTTP/1.1`,
        `Host: ${url.host}`,
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Version: 13',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        '\r\n'
    ].join('\r\n'));
    await new Promise<void>((resolve, reject) => {
        socket.once('error', reject);
        socket.once('data', (head) => {
            const statusLine = head.toString('latin1').split('\r\n', 1)[0]!;
            if (statusLine.includes(' 101 ')) {
                resolve();
                return;
            }
            reject(new Error(`the stalled socket's upgrade was answered ${statusLine}`));
        });
    });
    socket.pause();
    return socket;
}
