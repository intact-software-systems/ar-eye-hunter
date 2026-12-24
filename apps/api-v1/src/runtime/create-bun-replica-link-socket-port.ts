import { X509Certificate } from 'node:crypto';

import { isCertificateForAddress } from '@shared-server/rallar-system/replica-link/is-certificate-for-address.ts';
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

/**
 * `Bun.serve` closes a connection that sends a frame over `maxPayloadLength` and tells its own close handler
 * code 1006 with this reason (observed on Bun 1.4.5); the peer is told 1009. The port reports what the peer was told.
 */
const BUN_TOO_BIG_REASON = 'Received too big message';
const MESSAGE_TOO_BIG = 1009;

/** The names Bun's TLS options give the material of a link. */
interface BunTlsMaterial {
    readonly key: string;
    readonly cert: string;
    readonly ca: string;
}

/**
 * Replica links on the native Bun WebSocket (D1123): `Bun.serve` accepts, the global `WebSocket` dials, and both
 * require a certificate of the link authority from the other end. What each end learns of the other beyond that
 * differs. The dialing end sees the accepting end's certificate, and has TLS end a connection whose certificate
 * does not name the host dialed. The accepting end sees only the address the connection came from: `Bun.serve` does not show a
 * client's certificate to its handlers, so the dialing end proves which certificate it holds inside the
 * connection (D1268) and the service fills it in.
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
                    { remoteAddress: socket.data.remoteAddress, certificate: undefined }
                );
            },
            message: (socket, message) => {
                if (typeof message === 'string') {
                    socket.data.events?.onText(message);
                }
            },
            close: (socket, code, reason) =>
                socket.data.events?.onClose(reason === BUN_TOO_BIG_REASON ? MESSAGE_TOO_BIG : code)
        }
    });
    return Promise.resolve({ stop: () => server.stop(true) });
}

/**
 * Dials `wss:` only: an address of any other scheme throws, so nothing of a link is ever sent in the clear.
 *
 * The dialing end has no frame bound before delivery. Bun's client `WebSocket` takes protocols, headers, TLS, a
 * proxy and `perMessageDeflate`, and nothing that limits a message (Bun 1.4.5: `maxPayloadLength`, `maxPayload`
 * and `maxMessageSize` were each passed and ignored). A frame of 64 MiB from the accepting end was delivered
 * whole, and the dialing process's resident memory went from 23 MB to 156 to 159 MB (5 runs each). The link ends
 * the connection at the first frame over the bound, so the cost is one such frame per dial, and only the host
 * whose certificate TLS accepted for the address dialed can send it.
 */
function dialReplicaLink(input: ReplicaLinkDialInput): ReplicaLinkSocket {
    if (new URL(input.address).protocol !== 'wss:') {
        throw new TypeError('A replica link address must be a wss: URL.');
    }
    let certificate: string | undefined;
    const socket = openTlsWebSocket(input.address, {
        tls: {
            ...toBunTls(input.tls),
            checkServerIdentity: (_hostname, presented) => {
                certificate = presented.raw.toString('base64');
                return isCertificateForAddress(new X509Certificate(presented.raw), input.address)
                    ? undefined
                    : new Error('The certificate does not name the host dialed.');
            }
        }
    });
    socket.addEventListener('open', () => input.onOpen({ remoteAddress: undefined, certificate }));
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

function toBunTls(tls: ReplicaLinkTlsMaterial): BunTlsMaterial {
    return { key: tls.privateKey, cert: tls.certificate, ca: tls.certificateAuthority };
}
