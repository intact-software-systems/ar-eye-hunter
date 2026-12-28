import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { Either } from '@shared/resilience/Either.ts';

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

const HEADER_END = '\r\n\r\n';
const UPGRADE_REQUEST = /^GET (\S+) HTTP\/1\.1\r\n[^]*?\r\nupgrade: websocket\r\n/i;

/** A connection's first HTTP header, collected to its end however TCP splits it. */
class FirstHeader {
    #text = '';
    #isWhole = false;

    get isWhole(): boolean {
        return this.#isWhole;
    }

    get text(): string {
        return this.#text;
    }

    /** Takes what of the chunk belongs to the header, and returns how many bytes come after it. */
    append(chunk: Buffer): number {
        if (this.#isWhole) {
            return chunk.length;
        }
        const collected = this.#text + chunk.toString('latin1');
        const endIndex = collected.indexOf(HEADER_END);
        this.#isWhole = endIndex >= 0;
        this.#text = this.#isWhole ? collected.slice(0, endIndex + HEADER_END.length) : collected;
        return collected.length - this.#text.length;
    }
}

interface Transfer {
    readonly atMs: number;
    readonly direction: WireDirection;
    readonly byteLength: number;
}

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

    /**
     * The upgrade request and its answer are no frames, so a connection counts from the bytes after them. Left: the proxy
     * saw no upgrade request with the target, so it cannot tell what the connection carried.
     */
    computeByteLength(
        { target, fromMs, toMs }: WireByteProxy.WindowInput
    ): Either<string, Readonly<Record<WireDirection, number>>> {
        const transfers = this.#transfersByTarget.get(target);
        if (transfers === undefined) {
            return Either.ofLeft('The proxy saw no upgrade request for a WebSocket connection it was asked about.');
        }
        const byteLength = { received: 0, sent: 0 };
        for (const transfer of transfers) {
            if (transfer.atMs >= fromMs && transfer.atMs < toMs) {
                byteLength[transfer.direction] += transfer.byteLength;
            }
        }
        return Either.ofRight(byteLength);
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
        const transfers: Transfer[] = [];
        const request = new FirstHeader();
        const answer = new FirstHeader();
        browser.on('data', (chunk: Buffer) => {
            const wasWhole = request.isWhole;
            transfers.push({ atMs: Date.now(), direction: 'sent', byteLength: request.append(chunk) });
            const isComplete = !wasWhole && request.isWhole;
            const target = isComplete ? UPGRADE_REQUEST.exec(request.text)?.[1] : undefined;
            if (target !== undefined) {
                this.#transfersByTarget.set(target, transfers);
            }
        });
        upstream.on('data', (chunk: Buffer) => {
            transfers.push({ atMs: Date.now(), direction: 'received', byteLength: answer.append(chunk) });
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
