import { decodeJsonWireText, type JsonWireObject, type JsonWireValue } from '../protocol/json-wire-identity.ts';

/**
 * Stated in every hello. During a rollout that restarts the API processes one after another (D1261), a process
 * refuses a peer that speaks another version instead of guessing what its frames mean.
 */
export const REPLICA_LINK_PROTOCOL_VERSION = 1;

/**
 * The largest frame an end reads. The largest frame of this protocol is the hello, about 150 bytes with two UUIDs,
 * so 1 KiB leaves room and keeps anything that reaches the port from making a process parse megabytes. The step
 * that puts messages on a link raises it to what those need.
 */
export const REPLICA_LINK_MAX_FRAME_BYTES = 1_024;

/** WebSocket close codes of a link, from the range the protocol leaves to applications. */
export const REPLICA_LINK_CLOSE = {
    refused: 4401,
    silent: 4408,
    superseded: 4409,
    stopped: 4410,
    busy: 4429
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
    const wire = readJsonWireText(text);
    if (wire === undefined || !isWireRecord(wire)) {
        return undefined;
    }
    if (wire.kind === 'hello') {
        return toHelloFrame(wire);
    }
    const { sentAtMs } = wire;
    if ((wire.kind === 'ping' || wire.kind === 'pong') && typeof sentAtMs === 'number') {
        return { kind: wire.kind, sentAtMs };
    }
    return undefined;
}

function toHelloFrame(wire: JsonWireObject): ReplicaLinkHelloFrame | undefined {
    const { protocolVersion, streamId, peerStreamId } = wire;
    if (
        typeof protocolVersion !== 'number' || !Number.isInteger(protocolVersion) ||
        !isNonEmptyWireString(streamId) || !isNonEmptyWireString(peerStreamId)
    ) {
        return undefined;
    }
    return { kind: 'hello', protocolVersion, streamId, peerStreamId };
}

function readJsonWireText(text: string): JsonWireValue | undefined {
    try {
        return decodeJsonWireText(text, 'Replica link frame');
    }
    catch {
        return undefined;
    }
}

function isWireRecord(value: JsonWireValue): value is JsonWireObject {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyWireString(value: JsonWireValue): value is string {
    return typeof value === 'string' && value.length > 0;
}
