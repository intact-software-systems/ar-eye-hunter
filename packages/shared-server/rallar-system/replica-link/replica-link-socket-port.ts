/** The key, certificate and trusted authority of one end, as PEM text; both ends present and require a certificate. */
export interface ReplicaLinkTlsMaterial {
    readonly certificate: string;
    readonly privateKey: string;
    readonly certificateAuthority: string;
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
    /** Absent, the listener takes plain connections. */
    readonly tls: ReplicaLinkTlsMaterial | undefined;
    /** Called once per accepted connection, which is open; the answer receives that connection's events. */
    readonly onSocket: (socket: ReplicaLinkSocket) => ReplicaLinkSocketEvents;
}

export interface ReplicaLinkListener {
    /** Stops accepting and closes every accepted connection that is still open. */
    stop(): Promise<void>;
}

export interface ReplicaLinkDialInput {
    readonly address: string;
    readonly tls: ReplicaLinkTlsMaterial | undefined;
    /** Called at most once, when the connection opens; a failed connect calls `events.onClose` alone. */
    readonly onOpen: () => void;
    readonly events: ReplicaLinkSocketEvents;
}

/** The runtime's sockets (D1123: the native Bun WebSocket), behind the two operations a link needs. */
export interface ReplicaLinkSocketPort {
    listen(input: ReplicaLinkListenInput): Promise<ReplicaLinkListener>;
    dial(input: ReplicaLinkDialInput): ReplicaLinkSocket;
}
