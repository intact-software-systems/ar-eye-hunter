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
    readonly members: readonly WireMember[];
}
