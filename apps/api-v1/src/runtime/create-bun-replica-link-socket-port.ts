import { checkServerIdentity, type PeerCertificate } from 'node:tls';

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
    readonly remoteAddress: string | undefined;
}

/** The names Bun's TLS options give the material of a link. */
interface BunTlsMaterial {
    readonly key: string;
    readonly cert: string;
    readonly ca: string;
}

/**
 * Replica links on the native Bun WebSocket (D1123): `Bun.serve` accepts, the global `WebSocket` dials, and both
 * require a certificate of the link authority from the other end. What each end learns of the other beyond that
 * differs. The dialing end sees the accepting end's certificate, and TLS has already checked that it names the
 * host dialed. The accepting end sees only the address the connection came from: `Bun.serve` does not show a
 * client's certificate to its handlers.
 */
export function createBunReplicaLinkSocketPort(): ReplicaLinkSocketPort {
    return { listen: listenForReplicaLinks, dial: dialReplicaLink };
}

/**
 * A listener of its own: no route of the public API server reaches a link. A request with an Origin header comes
 * from a page in a browser, which no API process is, so it is refused before the upgrade.
 */
function listenForReplicaLinks(input: ReplicaLinkListenInput): Promise<ReplicaLinkListener> {
    const server = Bun.serve<AcceptedSocketData>({
        hostname: input.hostname,
        port: input.port,
        tls: { ...toBunTls(input.tls), requestCert: true, rejectUnauthorized: true },
        fetch: (request, bunServer) => {
            if (request.headers.has('origin')) {
                return new Response(null, { status: 403 });
            }
            const data = { events: undefined, remoteAddress: bunServer.requestIP(request)?.address };
            return bunServer.upgrade(request, { data }) ? undefined : new Response(null, { status: 426 });
        },
        websocket: {
            maxPayloadLength: input.maxFrameBytes,
            open: (socket) => {
                socket.data.events = input.onSocket(
                    {
                        send: (text) => {
                            socket.send(text);
                        },
                        close: (code, reason) => socket.close(code, reason)
                    },
                    { remoteAddress: socket.data.remoteAddress, certificateNames: [] }
                );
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

/** Dials `wss:` only: an address of any other scheme throws, so nothing of a link is ever sent in the clear. */
function dialReplicaLink(input: ReplicaLinkDialInput): ReplicaLinkSocket {
    if (new URL(input.address).protocol !== 'wss:') {
        throw new TypeError('A replica link address must be a wss: URL.');
    }
    let certificateNames: readonly string[] = [];
    const socket = openTlsWebSocket(input.address, {
        tls: {
            ...toBunTls(input.tls),
            checkServerIdentity: (hostname, certificate) => {
                certificateNames = readCertificateNames(certificate);
                return checkServerIdentity(hostname, certificate);
            }
        }
    });
    socket.addEventListener('open', () => input.onOpen({ remoteAddress: undefined, certificateNames }));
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

/**
 * Bun's `WebSocket` takes connection options, TLS among them, as its second argument. This project compiles
 * against the DOM declaration, which knows only protocols there, so the constructor is called by reflection; the
 * tests of this port fail when the options do not reach it, because no connection opens without the certificate.
 */
function openTlsWebSocket(address: string, options: Bun.WebSocketOptions): WebSocket {
    return Reflect.construct(WebSocket, [address, options]);
}

/** The subject alternative names of a certificate, without their kind: `IP Address:10.0.0.2, DNS:a.test` gives both values. */
function readCertificateNames(certificate: PeerCertificate): readonly string[] {
    return (certificate.subjectaltname ?? '')
        .split(', ')
        .map((entry) => entry.slice(entry.indexOf(':') + 1))
        .filter((name) => name.length > 0);
}

function toBunTls(tls: ReplicaLinkTlsMaterial): BunTlsMaterial {
    return { key: tls.privateKey, cert: tls.certificate, ca: tls.certificateAuthority };
}
