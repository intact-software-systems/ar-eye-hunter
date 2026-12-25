/** The key, certificate and trusted authority of one end, as PEM text; both ends present and require a certificate. */
export interface ReplicaLinkTlsMaterial {
    readonly certificate: string;
    readonly privateKey: string;
    readonly certificateAuthority: string;
}

/**
 * What the transport itself knows of the other end of a connection, apart from anything the peer says in a frame.
 * Which half is known depends on the end and on the runtime: see the socket port that fills it.
 */
export interface ReplicaLinkTransportIdentity {
    /** The network address the connection came from; known to the end that accepted it. */
    readonly remoteAddress: string | undefined;
    /** The certificate the peer presented, in DER as base64; undefined when the runtime does not show it. */
    readonly certificate: string | undefined;
}

/** What a verifier decides on: the stream id a peer claims in its hello, with what the transport knows of that peer. */
export interface ReplicaLinkPeerClaim {
    readonly streamId: string;
    readonly transport: ReplicaLinkTransportIdentity;
}

/** One end of a connection between two API processes, as the runtime exposes it. */
export interface ReplicaLinkSocket {
    send(text: string): void;
    close(code: number, reason: string): void;
}

/**
 * What a connection reports to the link that owns it. The runtime calls `onText` once per frame, in arrival order,
 * and `onClose` at most once, with the close code the other end sent or the runtime's own for a lost connection.
 */
export interface ReplicaLinkSocketEvents {
    onText(text: string): void;
    onClose(code: number): void;
}

export interface ReplicaLinkListenInput {
    readonly hostname: string;
    readonly port: number;
    readonly tls: ReplicaLinkTlsMaterial;
    /** The listener closes a connection that sends a larger frame, before the frame reaches `onText`. */
    readonly maxFrameBytes: number;
    /** Called once per accepted connection, which is open; the answer receives that connection's events. */
    readonly onSocket: (socket: ReplicaLinkSocket, identity: ReplicaLinkTransportIdentity) => ReplicaLinkSocketEvents;
}

export interface ReplicaLinkListener {
    /** Stops accepting and closes every accepted connection that is still open. */
    stop(): Promise<void>;
}

export interface ReplicaLinkDialInput {
    readonly address: string;
    readonly tls: ReplicaLinkTlsMaterial;
    /** Called at most once, when the connection opens; a failed connect calls `events.onClose` alone. */
    readonly onOpen: (identity: ReplicaLinkTransportIdentity) => void;
    readonly events: ReplicaLinkSocketEvents;
}

/**
 * The runtime's sockets (D1123: the native Bun WebSocket), behind the two operations a link needs. Both take TLS
 * material and there is no plain mode: a link is never opened without mutual TLS.
 */
export interface ReplicaLinkSocketPort {
    listen(input: ReplicaLinkListenInput): Promise<ReplicaLinkListener>;
    /** Throws when `address` is not one the runtime can dial. */
    dial(input: ReplicaLinkDialInput): ReplicaLinkSocket;
}
