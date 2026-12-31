import { createServer, request, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import { connect, type Socket } from 'node:net';

interface RoundRobinRelayInput {
    readonly port: number;
    readonly upstreamPorts: readonly number[];
}

/**
 * Passes each request and each WebSocket to the next API process in turn, and to the one after it when a process does
 * not answer, as the hosted front does.
 */
export async function startRoundRobinRelay({ port, upstreamPorts }: RoundRobinRelayInput): Promise<void> {
    let turn = 0;
    function takeUpstreams(): readonly number[] {
        const first = turn++ % upstreamPorts.length;
        return [...upstreamPorts.slice(first), ...upstreamPorts.slice(0, first)];
    }
    const server = createServer((incoming, outgoing) => {
        const chunks: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
        incoming.on('end', () => {
            relayRequest({ incoming, outgoing, body: Buffer.concat(chunks) }, takeUpstreams());
        });
    });
    server.on('upgrade', (incoming: IncomingMessage, socket: Socket, head: Buffer) => {
        relayWebSocket({ incoming, socket, head }, takeUpstreams());
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });
}

interface RelayedRequest {
    readonly incoming: IncomingMessage;
    readonly outgoing: ServerResponse;
    readonly body: Buffer;
}

function relayRequest(relayed: RelayedRequest, [upstream, ...others]: readonly number[]): void {
    const { incoming, outgoing, body } = relayed;
    if (upstream === undefined) {
        outgoing.writeHead(502).end();
        return;
    }
    const isConfiguration = incoming.url === '/api/config';
    // A compressed configuration could not be changed below.
    const headers = isConfiguration ? { ...incoming.headers, 'accept-encoding': 'identity' } : incoming.headers;
    const outbound = request({
        host: '127.0.0.1',
        port: upstream,
        method: incoming.method,
        path: incoming.url,
        headers,
        // A kept connection can close just as the next request goes out on it, which would look like a server error.
        agent: false
    }, (answer) => {
        if (isConfiguration) {
            relayConfiguration(answer, { outgoing, upstream, askedHost: incoming.headers.host ?? '' });
            return;
        }
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(outgoing);
        answer.once('error', () => outgoing.destroy());
    });
    outbound.once('error', (error: NodeJS.ErrnoException) => {
        if (outgoing.headersSent) {
            outgoing.destroy();
            return;
        }
        // Only a request that no process received is safe to send again.
        relayRequest(relayed, error.code === 'ECONNREFUSED' || error.code === 'ConnectionRefused' ? others : []);
    });
    outbound.end(body);
}

/**
 * Each local process states an address of its own, and a page opens its WebSocket only at the host it asked. The hosted
 * processes all state the public one, and the edge of Rallar Table puts its own in its place.
 */
function relayConfiguration(
    answer: IncomingMessage,
    { outgoing, upstream, askedHost }: {
        readonly outgoing: ServerResponse;
        readonly upstream: number;
        readonly askedHost: string;
    }
): void {
    const chunks: Buffer[] = [];
    answer.once('error', () => outgoing.destroy());
    answer.on('data', (chunk: Buffer) => chunks.push(chunk));
    answer.once('end', () => {
        const text = Buffer.concat(chunks).toString().replaceAll(`127.0.0.1:${upstream}`, askedHost);
        const headers: OutgoingHttpHeaders = { ...answer.headers, 'content-length': Buffer.byteLength(text) };
        delete headers['transfer-encoding'];
        outgoing.writeHead(answer.statusCode ?? 502, headers).end(text);
    });
}

interface RelayedWebSocket {
    readonly incoming: IncomingMessage;
    readonly socket: Socket;
    readonly head: Buffer;
}

function relayWebSocket(relayed: RelayedWebSocket, [upstream, ...others]: readonly number[]): void {
    const { incoming, socket, head } = relayed;
    if (upstream === undefined) {
        socket.destroy();
        return;
    }
    const outbound = connect(upstream, '127.0.0.1');
    let connected = false;
    outbound.once('connect', () => {
        connected = true;
        const headers = Array.from(
            { length: incoming.rawHeaders.length / 2 },
            (_, index) => `${incoming.rawHeaders[2 * index]}: ${incoming.rawHeaders[2 * index + 1]}\r\n`
        ).join('');
        outbound.write(`GET ${incoming.url} HTTP/1.1\r\n${headers}\r\n`);
        outbound.write(head);
        outbound.pipe(socket);
        socket.pipe(outbound);
    });
    outbound.on('error', () => {
        if (connected) {
            socket.destroy();
        }
        else {
            relayWebSocket(relayed, others);
        }
    });
    outbound.once('close', () => connected && socket.destroy());
    socket.once('error', () => outbound.destroy());
    socket.once('close', () => outbound.destroy());
}
