import { decodeJsonWireText, type JsonWireObject, type JsonWireValue } from '../protocol/json-wire-identity.ts';

/**
 * Stated in every hello. During a rollout that restarts the API processes one after another (D1261), a process
 * refuses a peer that speaks another version instead of guessing what its frames mean.
 */
export const REPLICA_LINK_PROTOCOL_VERSION = 2;

/**
 * The largest frame an end reads. The largest frame of this protocol is the certificate; it travels apart from its
 * proof so that each fits. 1 KiB keeps anything that reaches the port from making a process parse megabytes. The
 * step that puts messages on a link raises it to what those need.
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

/** The accepting end's answer to a hello it may admit: the dialing end must sign this nonce. */
export interface ReplicaLinkChallengeFrame {
    readonly kind: 'challenge';
    readonly nonce: string;
}

/** The dialing end's certificate, as base64 of its DER form. */
export interface ReplicaLinkCertificateFrame {
    readonly kind: 'certificate';
    readonly certificate: string;
}

/** The signature of the dialing end's certificate key over the handshake; see `ReplicaLinkProofSubject`. */
export interface ReplicaLinkProofFrame {
    readonly kind: 'proof';
    readonly signature: string;
}

export type ReplicaLinkFrame =
    | ReplicaLinkHelloFrame
    | ReplicaLinkChallengeFrame
    | ReplicaLinkCertificateFrame
    | ReplicaLinkProofFrame
    | ReplicaLinkHeartbeatFrame;

export function encodeReplicaLinkFrame(frame: ReplicaLinkFrame): string {
    return JSON.stringify(frame);
}

/**
 * The largest certificate, in bytes of its DER form, whose frame is within the bound: the frame carries it as
 * base64, four characters for every three bytes, beside the frame's own 39 characters. At a bound of 1,024 that
 * is 738 bytes. Measured with one IP address as the name: an EC P-256 certificate is about 420 bytes, an RSA
 * certificate of 2,048 bits signed by an EC authority about 620; signed by an RSA authority it is about 810, and
 * with an RSA key of 3,072 bits about 755, and neither fits.
 */
export const REPLICA_LINK_MAX_CERTIFICATE_BYTES = 3 * Math.floor(
    (REPLICA_LINK_MAX_FRAME_BYTES - encodeReplicaLinkFrame({ kind: 'certificate', certificate: '' }).length) / 4
);

/** `undefined` for text that is not a frame of this protocol. */
export function decodeReplicaLinkFrame(text: string): ReplicaLinkFrame | undefined {
    const wire = readJsonWireText(text);
    if (wire === undefined || !isWireRecord(wire)) {
        return undefined;
    }
    if (wire.kind === 'hello') {
        return toHelloFrame(wire);
    }
    const { sentAtMs, nonce, certificate, signature } = wire;
    if (wire.kind === 'challenge' && isNonEmptyWireString(nonce)) {
        return { kind: 'challenge', nonce };
    }
    if (wire.kind === 'certificate' && isNonEmptyWireString(certificate)) {
        return { kind: 'certificate', certificate };
    }
    if (wire.kind === 'proof' && isNonEmptyWireString(signature)) {
        return { kind: 'proof', signature };
    }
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
