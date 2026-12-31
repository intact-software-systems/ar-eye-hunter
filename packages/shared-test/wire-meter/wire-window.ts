export type WireDirection = 'received' | 'sent';

export interface WireFrame {
    readonly atMs: number;
    readonly direction: WireDirection;
    readonly text: string;
}

export interface WireExchange {
    readonly atMs: number;
    readonly path: string;
    /** A browser sends a preflight for itself, to ask whether the page may send the request that follows. */
    readonly kind: 'request' | 'preflight';
    /** As the browser names it, `h2` for HTTP/2. Undefined when no whole answer came. */
    readonly protocol: string | undefined;
    readonly contentEncoding: string | undefined;
    /** Headers and body as they travelled, so a compressed body counts its compressed bytes. The browser tells 0 for a preflight. */
    readonly receivedBytes: number;
    readonly sentBytes: number;
    /** The headers as text and the body before compression, also of a preflight. */
    readonly plainReceivedBytes: number;
    /** How many sessions a room renewal's answer says the room has; undefined for any other answer. */
    readonly listedSessionCount: number | undefined;
}

export interface WireMember {
    readonly role: string;
    /** What the same connection carried before the window. It fills the compression context and counts in no figure. */
    readonly earlierFrames: readonly WireFrame[];
    readonly frames: readonly WireFrame[];
    readonly exchanges: readonly WireExchange[];
    /**
     * What the member's WebSocket connection carried, counted by the proxy: payloads and frame headers, and over TLS also
     * its records.
     */
    readonly connectionBytes: Readonly<Record<WireDirection, number>>;
    /** The same of its HTTP connections, preflights included; null behind a proxy that counts WebSockets only. */
    readonly httpConnectionBytes: Readonly<Record<WireDirection, number>> | null;
}

/** One steady stretch of a workload. Its frames hold session details: compute figures from it and keep only those. */
export interface WireWindow {
    readonly workload: string;
    readonly compression: string;
    readonly run: number;
    readonly windowMs: number;
    /** What the server's egress counter grew by, over every connection of its process. */
    readonly serverBytesByTopicId: Readonly<Record<string, number>>;
    /** The server sends a frame of fewer characters uncompressed, also when the connection compresses. */
    readonly serverCompressesFromCharacters: number;
    /** The topic whose messages pace the workload, so that runs of another pace compare per message received. */
    readonly pacingTopicId: string | null;
    readonly members: readonly WireMember[];
}

const ROOM_RENEWAL_PATH = /\/groups\/[^/]+\/sessions\/[^/]+\/heartbeat\//;

/** Whether the request renews the member's presence in a room; not so for a renewal of its client session. */
export function isRoomRenewalPath(path: string): boolean {
    return ROOM_RENEWAL_PATH.test(path);
}
