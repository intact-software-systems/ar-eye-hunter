import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { Either } from '@shared/resilience/Either.ts';

import { computeSum } from './compute-sum.ts';
import type { WireDirection } from './wire-window.ts';

export namespace WireByteProxy {
    export interface Route {
        /** 0 takes any free port. */
        readonly listenPort: number;
        readonly upstreamPort: number;
    }

    export interface Span {
        readonly fromMs: number;
        readonly toMs: number;
    }

    export interface WindowInput extends Span {
        /** The path and query of the connection's upgrade request, which no two connections share. */
        readonly target: string;
    }

    /** What one browser's TLS connections carried: the bytes of every record, its handshake included. */
    export interface TlsByteLengths {
        readonly webSocket: Readonly<Record<WireDirection, number>>;
        /** Every other connection, so also the requests a browser sends for itself, such as a preflight. */
        readonly http: Readonly<Record<WireDirection, number>>;
    }
}

const HEADER_END = '\r\n\r\n';
const UPGRADE_REQUEST = /^GET (\S+) HTTP\/1\.1\r\n[^]*?\r\nupgrade: websocket\r\n/i;
/** The first byte a TLS client sends. */
const TLS_HANDSHAKE_RECORD = 0x16;
/** What a browser offers on every connection but a WebSocket's, which it opens for HTTP/1.1 only. */
const HTTP2_OFFER = Buffer.from('\x02h2\x08http/1.1', 'latin1');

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
    /** Of a WebSocket without TLS only the bytes after its handshake. */
    readonly byteLength: number;
}

type ConnectionCarrier = 'plain' | 'tls-web-socket' | 'tls-http';

/** What one connection carried. The browser speaks first, and its first bytes tell what the connection is for. */
class RelayedConnection {
    readonly #request = new FirstHeader();
    readonly #answer = new FirstHeader();
    readonly #transfers: Transfer[] = [];
    #carrier: ConnectionCarrier | undefined;

    get carrier(): ConnectionCarrier | undefined {
        return this.#carrier;
    }

    /** The path and query of its upgrade request; undefined for any other connection. */
    get target(): string | undefined {
        return this.#request.isWhole ? UPGRADE_REQUEST.exec(this.#request.text)?.[1] : undefined;
    }

    append(direction: WireDirection, chunk: Buffer): void {
        this.#carrier ??= toCarrier(chunk);
        const header = direction === 'sent' ? this.#request : this.#answer;
        const byteLength = this.#carrier === 'plain' ? header.append(chunk) : chunk.length;
        this.#transfers.push({ atMs: Date.now(), direction, byteLength });
    }

    computeByteLength({ fromMs, toMs }: WireByteProxy.Span): Readonly<Record<WireDirection, number>> {
        const byteLength = { received: 0, sent: 0 };
        for (const transfer of this.#transfers) {
            if (transfer.atMs >= fromMs && transfer.atMs < toMs) {
                byteLength[transfer.direction] += transfer.byteLength;
            }
        }
        return byteLength;
    }
}

function toCarrier(firstChunk: Buffer): ConnectionCarrier {
    if (firstChunk[0] !== TLS_HANDSHAKE_RECORD) {
        return 'plain';
    }
    return firstChunk.includes(HTTP2_OFFER) ? 'tls-http' : 'tls-web-socket';
}

/**
 * Passes loopback TCP through unchanged and counts what each connection carries, named from the browser's side and
 * without TCP overhead. Of a WebSocket without TLS that is the compressed payloads and the frame headers. TLS hides what
 * a connection carries, so there a proxy serves one browser and counts all bytes.
 */
export class WireByteProxy {
    readonly #upstreamPort: number;
    readonly #server: Server;
    readonly #sockets = new Set<Socket>();
    readonly #connections: RelayedConnection[] = [];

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
        { target, ...span }: WireByteProxy.WindowInput
    ): Either<string, Readonly<Record<WireDirection, number>>> {
        const connection = this.#connections.find((relayed) => relayed.target === target);
        return connection === undefined
            ? Either.ofLeft('The proxy saw no upgrade request for a WebSocket connection it was asked about.')
            : Either.ofRight(connection.computeByteLength(span));
    }

    /** Left: the browser's traffic was not one WebSocket and HTTP, all over TLS, so its bytes cannot be told apart. */
    computeTlsByteLengths(span: WireByteProxy.Span): Either<string, WireByteProxy.TlsByteLengths> {
        const carried = this.#connections
            .map((connection) => ({ carrier: connection.carrier, byteLength: connection.computeByteLength(span) }))
            .filter(({ byteLength }) => byteLength.received + byteLength.sent > 0);
        const webSockets = carried.filter(({ carrier }) => carrier === 'tls-web-socket');
        const plainCount = this.#connections.filter(({ carrier }) => carrier === 'plain').length;
        if (webSockets.length !== 1 || plainCount > 0) {
            return Either.ofLeft(
                `The proxy saw ${webSockets.length} WebSocket connections over TLS, not one, and ${plainCount} without TLS.`
            );
        }
        const http = carried.filter(({ carrier }) => carrier === 'tls-http').map(({ byteLength }) => byteLength);
        return Either.ofRight({
            webSocket: webSockets[0].byteLength,
            http: {
                received: computeSum(http.map(({ received }) => received)),
                sent: computeSum(http.map(({ sent }) => sent))
            }
        });
    }

    async close(): Promise<void> {
        const closed = once(this.#server, 'close');
        this.#server.close();
        for (const socket of this.#sockets) {
            socket.destroy();
        }
        await closed;
    }

    #relay(browser: Socket): void {
        const upstream = connect(this.#upstreamPort, '127.0.0.1');
        const connection = new RelayedConnection();
        this.#connections.push(connection);
        browser.on('data', (chunk: Buffer) => connection.append('sent', chunk));
        upstream.on('data', (chunk: Buffer) => connection.append('received', chunk));
        for (const [from, to] of [[browser, upstream], [upstream, browser]]) {
            this.#sockets.add(from);
            from.pipe(to);
            from.on('error', () => to.destroy());
            from.on('close', () => {
                this.#sockets.delete(from);
                to.destroy();
            });
        }
    }
}
