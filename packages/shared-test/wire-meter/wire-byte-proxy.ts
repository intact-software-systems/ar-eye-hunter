import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import type { WireDirection } from './wire-window.ts';

export namespace WireByteProxy {
    export interface Route {
        /** 0 takes any free port. */
        readonly listenPort: number;
        readonly upstreamPort: number;
    }

    export interface WindowInput {
        /** The path and query of the connection's upgrade request, which no two connections share. */
        readonly target: string;
        readonly fromMs: number;
        readonly toMs: number;
    }
}

interface Transfer {
    readonly atMs: number;
    readonly direction: WireDirection;
    readonly byteLength: number;
}

const UPGRADE_REQUEST = /^GET (\S+) HTTP\/1\.1\r\n[^]*?\r\nupgrade: websocket\r\n/i;

/**
 * Passes loopback TCP through unchanged and counts what each WebSocket connection carries, named from the browser's
 * side. The bytes are the compressed payloads and the frame headers, without TCP or TLS overhead.
 */
export class WireByteProxy {
    readonly #upstreamPort: number;
    readonly #server: Server;
    readonly #connections = new Set<Socket>();
    readonly #transfersByTarget = new Map<string, Transfer[]>();

    private constructor(upstreamPort: number) {
        this.#upstreamPort = upstreamPort;
        this.#server = createServer((browser) => this.#relay(browser));
    }

    static async open(route: WireByteProxy.Route): Promise<WireByteProxy> {
        const proxy = new WireByteProxy(route.upstreamPort);
        proxy.#server.listen(route.listenPort, '127.0.0.1');
        await once(proxy.#server, 'listening');
        return proxy;
    }

    get port(): number {
        return (this.#server.address() as AddressInfo).port;
    }

    /** The upgrade request and its answer are no frames, so a connection counts from the bytes after them. */
    computeByteLength({ target, fromMs, toMs }: WireByteProxy.WindowInput): Readonly<Record<WireDirection, number>> {
        const byteLength = { received: 0, sent: 0 };
        for (const transfer of this.#transfersByTarget.get(target) ?? []) {
            if (transfer.atMs >= fromMs && transfer.atMs < toMs) {
                byteLength[transfer.direction] += transfer.byteLength;
            }
        }
        return byteLength;
    }

    async close(): Promise<void> {
        const closed = once(this.#server, 'close');
        this.#server.close();
        for (const connection of this.#connections) {
            connection.destroy();
        }
        await closed;
    }

    #relay(browser: Socket): void {
        const upstream = connect(this.#upstreamPort, '127.0.0.1');
        let transfers: Transfer[] | undefined;
        let isAnswered = false;
        browser.on('data', (chunk) => {
            if (transfers !== undefined) {
                transfers.push({ atMs: Date.now(), direction: 'sent', byteLength: chunk.length });
                return;
            }
            const target = UPGRADE_REQUEST.exec(chunk.toString('latin1'))?.[1];
            if (target !== undefined) {
                transfers = [];
                this.#transfersByTarget.set(target, transfers);
            }
        });
        upstream.on('data', (chunk) => {
            if (transfers === undefined) {
                return;
            }
            const answerLength = isAnswered ? 0 : chunk.indexOf('\r\n\r\n') + 4;
            isAnswered = true;
            transfers.push({ atMs: Date.now(), direction: 'received', byteLength: chunk.length - answerLength });
        });
        for (const [from, to] of [[browser, upstream], [upstream, browser]]) {
            this.#connections.add(from);
            from.pipe(to);
            from.on('error', () => to.destroy());
            from.on('close', () => {
                this.#connections.delete(from);
                to.destroy();
            });
        }
    }
}
