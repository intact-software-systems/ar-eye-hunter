import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { decodeJsonWireText, type JsonWireObject, type JsonWireValue } from '../protocol/json-wire-identity.ts';

/**
 * Stated in every hello. During a rollout that restarts the API processes one after another (D1261), a process
 * refuses a peer that speaks another version instead of guessing what its frames mean.
 */
export const REPLICA_LINK_PROTOCOL_VERSION = 4;

/**
 * The largest frame an end reads before the link is up. The largest frame of the handshake is the certificate; it
 * travels apart from its proof so that each fits. 1 KiB keeps an end that is not admitted from making a process
 * parse more.
 */
export const REPLICA_LINK_MAX_FRAME_BYTES = 1_024;

/**
 * The largest frame an end reads on a link that is up: the largest message a client may send, with its scope and the
 * ids of about 1,600 recipients. A direct message to more recipients on other processes is dropped as too large.
 */
export const REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES = AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes + 64 * 1_024;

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

/** What a direct message is: an RTC signal, or a message an application sent as fast (D1425). */
export type ReplicaLinkDirectMessageKind = 'signal' | 'fast';

/** A client's message on its way to the processes that may hold its recipients' connections. */
export interface ReplicaLinkDirectMessage {
    readonly kind: ReplicaLinkDirectMessageKind;
    /** The scope the sending process authenticated the sender in. */
    readonly scope: StateScope;
    /** The recipients the sending process let it pass to and has no connection of. */
    readonly recipientSessionIds: readonly string[];
    readonly message: ALMessage;
}

/**
 * A direct message as it is read from a link: the message is JSON its reader still has to decode, so one that this
 * process's build does not take costs that message and not the link.
 */
export interface ReplicaLinkDirectMessageFrame extends Omit<ReplicaLinkDirectMessage, 'message'> {
    readonly message: JsonWireObject;
}

/** A direct message a peer sent over its link. */
export interface ReplicaLinkReceivedDirectMessage extends Omit<ReplicaLinkDirectMessageFrame, 'kind'> {
    readonly peerStreamId: string;
}

/** What one API process tells the others. The link carries it as JSON; its reader decodes it, as with a direct message. */
export interface ReplicaLinkNoticeFrame {
    readonly kind: 'notice';
    readonly notice: JsonWireObject;
}

/** A notice a peer sent over its link. The link proves who sent it, so its reader can refuse one about another process. */
export interface ReplicaLinkReceivedNotice extends Omit<ReplicaLinkNoticeFrame, 'kind'> {
    readonly peerStreamId: string;
}

/** The frames of the handshake and the heartbeat. */
export type ReplicaLinkControlFrame =
    | ReplicaLinkHelloFrame
    | ReplicaLinkChallengeFrame
    | ReplicaLinkCertificateFrame
    | ReplicaLinkProofFrame
    | ReplicaLinkHeartbeatFrame;

export type ReplicaLinkFrame = ReplicaLinkControlFrame | ReplicaLinkMessageFrame;

/** The frames that carry something for a reader beyond the link. */
export type ReplicaLinkMessageFrame = ReplicaLinkDirectMessageFrame | ReplicaLinkNoticeFrame;

export function encodeReplicaLinkFrame(frame: ReplicaLinkControlFrame): string {
    return JSON.stringify(frame);
}

export function encodeReplicaLinkDirectMessage(
    { kind, scope, recipientSessionIds, message }: ReplicaLinkDirectMessage
): string {
    return JSON.stringify({ kind, scope, recipientSessionIds, message });
}

export function isReplicaLinkMessage(frame: ReplicaLinkFrame | undefined): frame is ReplicaLinkMessageFrame {
    return frame?.kind === 'signal' || frame?.kind === 'fast' || frame?.kind === 'notice';
}

export function encodeReplicaLinkNotice(notice: object): string {
    return JSON.stringify({ kind: 'notice', notice });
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

/** The stream id of the end that sent a hello of this protocol version to `streamId`; undefined for any other frame. */
export function readReplicaLinkHelloSender(frame: ReplicaLinkFrame | undefined, streamId: string): string | undefined {
    return frame?.kind === 'hello' &&
            frame.protocolVersion === REPLICA_LINK_PROTOCOL_VERSION &&
            frame.peerStreamId === streamId
        ? frame.streamId
        : undefined;
}

/** As `decodeReplicaLinkFrame`, and `undefined` too for text over the bound, which is not parsed. */
export function decodeReplicaLinkFrameWithin(text: string, maxFrameBytes: number): ReplicaLinkFrame | undefined {
    return text.length > maxFrameBytes ? undefined : decodeReplicaLinkFrame(text);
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
    if (wire.kind === 'signal' || wire.kind === 'fast') {
        return toDirectMessageFrame(wire.kind, wire);
    }
    const { sentAtMs, nonce, certificate, signature, notice } = wire;
    if (wire.kind === 'notice') {
        return notice !== undefined && isWireRecord(notice) ? { kind: 'notice', notice } : undefined;
    }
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

function toDirectMessageFrame(
    kind: ReplicaLinkDirectMessageKind,
    { scope, recipientSessionIds, message }: JsonWireObject
): ReplicaLinkDirectMessageFrame | undefined {
    if (
        scope === undefined || message === undefined || !isWireRecord(scope) || !isWireRecord(message) ||
        !Array.isArray(recipientSessionIds) || !recipientSessionIds.every(isNonEmptyWireString)
    ) {
        return undefined;
    }
    const { applicationId, workspaceId } = scope;
    return isNonEmptyWireString(applicationId) && isNonEmptyWireString(workspaceId)
        ? { kind, scope: { applicationId, workspaceId }, recipientSessionIds, message }
        : undefined;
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
