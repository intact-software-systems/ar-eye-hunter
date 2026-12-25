export type WireDirection = 'received' | 'sent';

export interface WireFrame {
    readonly atMs: number;
    readonly direction: WireDirection;
    readonly text: string;
}

export interface WireExchange {
    readonly atMs: number;
    readonly path: string;
    /** Headers and body as they travelled, so a compressed body counts its compressed bytes. */
    readonly receivedBytes: number;
    readonly sentBytes: number;
}

export interface WireMember {
    readonly role: string;
    /** What the same connection carried before the window. It fills the compression context and counts in no figure. */
    readonly earlierFrames: readonly WireFrame[];
    readonly frames: readonly WireFrame[];
    readonly exchanges: readonly WireExchange[];
    /** What the member's WebSocket connection carried, counted by the proxy: payloads and frame headers. */
    readonly connectionBytes: Readonly<Record<WireDirection, number>>;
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
