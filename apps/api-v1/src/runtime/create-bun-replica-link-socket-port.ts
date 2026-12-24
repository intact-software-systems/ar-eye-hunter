import type {
    ReplicaLinkDialInput,
    ReplicaLinkListener,
    ReplicaLinkListenInput,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkSocketPort,
    ReplicaLinkTlsMaterial
} from '@shared-server/rallar-system/replica-link/replica-link-socket-port.ts';

interface AcceptedSocketData {
    events: ReplicaLinkSocketEvents | undefined;
}

/**
 * Bun's `WebSocket` takes connection options, TLS among them, as its second argument. This project compiles
 * against the DOM declaration, which knows only protocols there.
 */
interface BunWebSocketConstructor {
    new(url: string, options: Bun.WebSocketOptions): WebSocket;
}

/** Replica links on the native Bun WebSocket (D1123): `Bun.serve` accepts, the global `WebSocket` dials. */
export function createBunReplicaLinkSocketPort(): ReplicaLinkSocketPort {
    return { listen: listenForReplicaLinks, dial: dialReplicaLink };
}

/** A listener of its own: no route of the public API server reaches a link. */
function listenForReplicaLinks(input: ReplicaLinkListenInput): Promise<ReplicaLinkListener> {
    const server = Bun.serve<AcceptedSocketData>({
        hostname: input.hostname,
        port: input.port,
        ...(input.tls === undefined
            ? {}
            : { tls: { ...toBunTls(input.tls), requestCert: true, rejectUnauthorized: true } }),
        fetch: (request, bunServer) =>
            bunServer.upgrade(request, { data: { events: undefined } })
                ? undefined
                : new Response(null, { status: 426 }),
        websocket: {
            open: (socket) => {
                socket.data.events = input.onSocket({
                    send: (text) => {
                        socket.send(text);
                    },
                    close: (code, reason) => socket.close(code, reason)
                });
            },
            message: (socket, message) => {
                if (typeof message === 'string') {
                    socket.data.events?.onText(message);
                }
            },
            close: (socket, code) => socket.data.events?.onClose(code)
        }
    });
    return Promise.resolve({ stop: () => server.stop(true) });
}

function dialReplicaLink(input: ReplicaLinkDialInput): ReplicaLinkSocket {
    const socket = input.tls === undefined
        ? new WebSocket(input.address)
        : new (WebSocket as unknown as BunWebSocketConstructor)(input.address, { tls: toBunTls(input.tls) });
    socket.addEventListener('open', input.onOpen);
    socket.addEventListener('message', (event) => {
        if (typeof event.data === 'string') {
            input.events.onText(event.data);
        }
    });
    socket.addEventListener('close', (event) => input.events.onClose(event.code));
    return {
        send: (text) => socket.send(text),
        close: (code, reason) => socket.close(code, reason)
    };
}

function toBunTls(tls: ReplicaLinkTlsMaterial): { key: string; cert: string; ca: string; } {
    return { key: tls.privateKey, cert: tls.certificate, ca: tls.certificateAuthority };
}
