/**
 * Stated in every hello. During a rollout that restarts the API processes one after another (D1261), a process
 * refuses a peer that speaks another version instead of guessing what its frames mean.
 */
export const REPLICA_LINK_PROTOCOL_VERSION = 1;

/** WebSocket close codes of a link, from the range the protocol leaves to applications. */
export const REPLICA_LINK_CLOSE = {
    refused: 4401,
    silent: 4408,
    superseded: 4409,
    stopped: 4410
} as const;

export interface ReplicaLinkHelloFrame {
    readonly kind: 'hello';
    readonly protocolVersion: number;
    /** The sender's own stream id. */
    readonly streamId: string;
    /** The stream id the sender believes it is talking to. */
    readonly peerStreamId: string;
}

export interface ReplicaLinkHeartbeatFrame {
    readonly kind: 'ping' | 'pong';
    /** The pinging end's clock at the ping; the pong returns it unchanged. */
    readonly sentAtMs: number;
}

export type ReplicaLinkFrame = ReplicaLinkHelloFrame | ReplicaLinkHeartbeatFrame;

export function encodeReplicaLinkFrame(frame: ReplicaLinkFrame): string {
    return JSON.stringify(frame);
}

/** `undefined` for text that is not a frame of this protocol. */
export function decodeReplicaLinkFrame(text: string): ReplicaLinkFrame | undefined {
    const value = parseJsonObject(text);
    if (value === undefined) {
        return undefined;
    }
    if (value.kind === 'hello') {
        return toHelloFrame(value);
    }
    if ((value.kind === 'ping' || value.kind === 'pong') && Number.isFinite(value.sentAtMs)) {
        return { kind: value.kind, sentAtMs: value.sentAtMs as number };
    }
    return undefined;
}

function toHelloFrame(value: Record<string, unknown>): ReplicaLinkHelloFrame | undefined {
    const { protocolVersion, streamId, peerStreamId } = value;
    if (!Number.isInteger(protocolVersion) || !isNonEmptyString(streamId) || !isNonEmptyString(peerStreamId)) {
        return undefined;
    }
    return { kind: 'hello', protocolVersion: protocolVersion as number, streamId, peerStreamId };
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
    try {
        const value: unknown = JSON.parse(text);
        return typeof value === 'object' && value !== null && !Array.isArray(value)
            ? value as Record<string, unknown>
            : undefined;
    }
    catch {
        return undefined;
    }
}
