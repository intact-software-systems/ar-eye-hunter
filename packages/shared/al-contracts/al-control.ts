import { isSameGroupRef } from '../api/api-type-utils.ts';
import type { GroupRef } from '../api/group-types.ts';
import { computeUtf8ByteLength } from '../encoding/compute-utf8-byte-length.ts';
import { toStrictAppInboxQueueKey } from '../queuebox/AppQueueIdentity.ts';
import { isKeysEqual } from '../queuebox/ResourceEntry.ts';
import { Either } from '../resilience/Either.ts';
import type { SignatureProof } from '../signature/signature-proof.ts';
import { readALTargetGroupRef, type ALMessage } from './al-contract.ts';
import {
    AL_CONTROL_ACK_BUNDLE_TYPE_ID,
    AL_CONTROL_ACK_TYPE_ID,
    AL_CONTROL_NACK_TYPE_ID,
    AL_CONTROL_ORDERING_REPORT_TYPE_ID,
    AL_CONTROL_RECEIPT_TYPE_ID,
    AL_CONTROL_REPAIR_TYPE_ID,
    isALControlTypeId,
    isALServerControlMessage
} from './al-control-type-ids.ts';
import {
    AL_ACK_STATUSES,
    decodeALAckPayload,
    decodeALNackPayload,
    decodeALOrderingReportPayload,
    decodeALReceiptPayload,
    decodeALRepairPayload,
    type ALDeliveryCarrier
} from './al-control-value-codec.ts';
import {
    decodeALMessageValue,
    type ALMessageRejection
} from './al-message-persistence-validation.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS
} from './al-message-resource-limits.ts';
import type { ALSeqRange } from './al-runtime.ts';
import { isALOwnWord } from './receipt-proof/al-receipt-proof.ts';

/**
 * `subtree-complete-not-subscribed` ends the hop of a frozen recipient that delivered nothing, having answered
 * `not-subscribed`: it completes that hop and confirms no recipient, so no hop relays or counts it as a confirmation.
 */
export type ALAckStatus = typeof AL_ACK_STATUSES[number];
export type ALNackReason =
    | 'duplicate'
    | 'gap'
    | 'resync-required'
    | 'expired'
    | 'unauthorized'
    | 'no-route'
    | 'overloaded'
    | 'stale'
    | 'not-yet-in-sync'
    | 'membership-fenced'
    | 'no-leader'
    | 'held-by-other'
    | 'unsupported'
    | 'no-publish-grant'
    | 'not-subscribed'
    | 'before-entry'
    | 'identity-conflict'
    | 'none-kept';
export type ALRepairReason = 'missing-seq' | 'retransmit' | 'resync';

/** `proof: null`: no recipient signature; the carrier's admission authenticates this control's sender. */
export interface ALAckPayload {
    readonly ackedMsgId: string;
    readonly fromPeerId: string;
    readonly toPeerId: string;
    /** The acknowledged message's sender, whose receipt this ACK completes. */
    readonly originPeerId: string;
    /** The recipient this ACK speaks for; a relay sends one ACK upward per recipient it confirmed. */
    readonly logicalRecipientPeerId: string;
    /**
     * The carrier the ACK travels on. The sender names the carrier it sends on; a store that records
     * the ACK stamps the carrier it arrived on.
     */
    readonly carrier: ALDeliveryCarrier;
    readonly status: ALAckStatus;
    readonly observedAtEpochMs: number;
    readonly proof: SignatureProof | null;
}

/** An origin whose values of the channel the NACK's sender keeps none of. */
export interface ALNackRefusedOrigin {
    readonly peerId: string;
    /**
     * How long after its deadline the newest refused value came. The receiver measured it and no one can check it: a
     * member of the room can state a false figure, about its own copies only.
     */
    readonly lateByMs: number;
}

/** The room, topic and type of the refused values: what the server judges a `none-kept` NACK by, as it kept nothing of them. */
export interface ALNackRefusedChannel {
    readonly groupRef: GroupRef;
    readonly topicId: string;
    readonly typeId: string;
    /** Each once, `AL_MESSAGE_RESOURCE_LIMITS.collectionEntries` at most. The server hands each a NACK that names it alone. */
    readonly origins: readonly [ALNackRefusedOrigin, ...ALNackRefusedOrigin[]];
}

/** `originPeerId`: the refused message's sender, checked against the owner row at a relay and at the origin as an ACK's is. */
export interface ALNackPayload {
    readonly msgId: string;
    readonly fromPeerId: string;
    readonly toPeerId: string;
    /** The recipient this NACK speaks for; a relay that forwards it rewrites only `fromPeerId` and `toPeerId`. */
    readonly logicalRecipientPeerId: string;
    readonly originPeerId: string;
    readonly reason: ALNackReason;
    readonly observedAtEpochMs: number;
    readonly orderingKey?: string;
    readonly expectedSeq?: number;
    readonly missingRanges?: readonly ALSeqRange[];
    /** Which request for the sequences it names this is, 1 for a report an arrival causes; present exactly on a `gap`. */
    readonly gapRequestNumber?: number;
    /**
     * How many more relays may forward it toward the origin; present exactly on a `gap`. Each relay forwards it one
     * lower, so it lies outside the recipient's signature, as `fromPeerId` and `toPeerId` do.
     */
    readonly relayHopsLeft?: number;
    readonly serverSnapshotVersion?: number;
    /** Present exactly on a `none-kept`. It names a channel and no single value, so its `msgId` is its own. */
    readonly refusedChannel?: ALNackRefusedChannel;
    readonly proof: SignatureProof | null;
}

export interface ALRepairPayload {
    readonly msgId: string;
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly reason: ALRepairReason;
    readonly observedAtEpochMs: number;
    readonly orderingKey?: string;
    readonly expectedSeq?: number;
    readonly missingRanges?: readonly ALSeqRange[];
    /** The number of the gap NACK it travels with; present exactly on a `missing-seq` request. */
    readonly gapRequestNumber?: number;
}

/** The WS server's word to an origin: the frozen audience at admission, the aggregate at completion or timeout. */
export interface ALReceiptPayload {
    readonly msgId: string;
    readonly originPeerId: string;
    readonly expectedRecipientPeerIds: readonly string[];
    readonly confirmedRecipientPeerIds: readonly string[];
    readonly outsideAudienceRecipientPeerIds: readonly string[];
    /** The room snapshot version the expected set was read at; 0 when no room was read, as for a room-less unicast. */
    readonly snapshotVersion: number;
    readonly phase: 'admitted' | 'complete' | 'timed-out';
    readonly observedAtEpochMs: number;
}

/**
 * The WS server's word to a browser origin about one WS-leg row that asked for it (`ordering.reportAudience`), sent
 * live once at the row's first dequeue, receipted or not: whom the server routed the sequence to. A session outside
 * the audience, or one the report names dropped, was not sent `seq`.
 */
export interface ALOrderingReportPayload {
    readonly msgId: string;
    readonly originPeerId: string;
    readonly orderingKey: string;
    readonly seq: number;
    /** The audience the server routed the send to at ingress. */
    readonly audiencePeerIds: readonly string[];
    /** The sessions of that audience the dequeue's re-check removed: the server sent them nothing. */
    readonly droppedPeerIds: readonly string[];
    readonly observedAtEpochMs: number;
}

/**
 * How long a receipt outlives its message's deadline, on both sides of the receipt contract: the server
 * keeps each receipt's outbox row this long past it, and the origin keeps its receipt row this long past
 * it. The server sweeps an aggregate at the deadline, so its `timed-out` receipt is written after it and
 * still has to cross the cluster.
 */
export const AL_RECEIPT_DEADLINE_GRACE_MS = 30_000;

export type ALControlPayload =
    | ALAckPayload
    | ALNackPayload
    | ALRepairPayload
    | ALReceiptPayload
    | ALOrderingReportPayload;

export type ALParsedControlMessage =
    | Readonly<{ type: 'ack'; payload: ALAckPayload; }>
    | Readonly<{ type: 'nack'; payload: ALNackPayload; }>
    | Readonly<{ type: 'repair'; payload: ALRepairPayload; }>
    | Readonly<{ type: 'receipt'; payload: ALReceiptPayload; }>
    | Readonly<{ type: 'ordering-report'; payload: ALOrderingReportPayload; }>;

/** A control the WS server sends an origin about the origin's own message: a receipt, or an ordering report. */
export type ALServerControlMessage = Extract<
    ALParsedControlMessage,
    Readonly<{ type: 'receipt' | 'ordering-report'; }>
>;

/** A control one peer sends another about a message; the server's own controls travel apart. */
export type ALPeerControlMessage = Exclude<ALParsedControlMessage, ALServerControlMessage>;

/** A peer control that asks for a repair: a NACK, or a repair request. */
export type ALPeerRepairControlMessage = Exclude<ALPeerControlMessage, Readonly<{ type: 'ack'; }>>;

/**
 * The completion of a hop itself: the delivered ACK of a leaf, or the terminal ACK of a relay whose
 * subtree completed, a not-subscribed recipient's included.
 * A relay that passes on an ACK for a recipient below it speaks for that recipient, not for its hop.
 */
export function isALHopCompletionAck(ack: ALAckPayload): boolean {
    return isALOwnWord(ack) &&
        (ack.status === 'delivered' || ack.status === 'subtree-complete' ||
            ack.status === 'subtree-complete-not-subscribed');
}

export interface ALCompletedPendingAck {
    readonly msgId: string;
    readonly toPeerId: string;
    readonly status: ALAckStatus;
    readonly expireAtTimestamp?: number;
}

export interface ALControlAcceptance {
    readonly handled: boolean;
    readonly completedPendingAcks: readonly ALCompletedPendingAck[];
}

/**
 * How a relay tracks one message it forwarded: the child hops it waits on, and those whose subtree
 * completed. A child ACK is relayed upward as it arrives when the origin counts its recipient and no earlier
 * child ACK named it; the row completes once this peer is ready and every child hop completed, and stays until
 * it expires so a late child ACK is still relayed.
 */
export interface ALPendingAckSnapshot {
    readonly toPeerId: string;
    readonly status: ALAckStatus;
    readonly localReady: boolean;
    readonly expectedFromPeerIds: readonly string[];
    /** The child hops whose own completion ACK arrived, never a hop that only relayed a recipient below it. */
    readonly ackedFromPeerIds: readonly string[];
    /**
     * The frozen audience of a `receiver` or `leader` message, the only recipients its origin counts: a child
     * ACK for anyone else is not relayed. Absent for any other message, whose child ACKs are all relayed.
     */
    readonly upwardAudiencePeerIds?: readonly string[];
    /**
     * The recipients a stored control recorded outside the audience (a `not-subscribed` NACK, or a hop-end that
     * confirms nobody): each distinct statement about one is relayed upward once and again on a retried copy, and a
     * recipient stays listed after a confirming ACK of another statement was admitted and forwarded; a row stored
     * before it reads none.
     */
    readonly outsideAudiencePeerIds: readonly string[];
    readonly expireAtTimestamp?: number;
    /** The carrier the acknowledged data message arrived on. */
    readonly carrier: ALDeliveryCarrier;
}

export type ALControlPersistenceValue =
    | Readonly<{ kind: 'acks'; values: readonly ALAckPayload[]; }>
    | Readonly<{ kind: 'nacks'; values: readonly ALNackPayload[]; }>
    | Readonly<{ kind: 'repairs'; values: readonly ALRepairPayload[]; }>
    | Readonly<{ kind: 'pending'; value: ALPendingAckSnapshot; }>;

export function parseALControlMessage(msg: ALMessage): ALParsedControlMessage | undefined {
    switch (msg.payload.typeId) {
        case AL_CONTROL_ACK_TYPE_ID:
            return { type: 'ack', payload: decodeALAckPayload(parseControlPayload(msg.payload.resource)) };
        case AL_CONTROL_NACK_TYPE_ID:
            return { type: 'nack', payload: decodeALNackPayload(parseControlPayload(msg.payload.resource)) };
        case AL_CONTROL_REPAIR_TYPE_ID:
            return { type: 'repair', payload: decodeALRepairPayload(parseControlPayload(msg.payload.resource)) };
        case AL_CONTROL_RECEIPT_TYPE_ID:
            return { type: 'receipt', payload: decodeALReceiptPayload(parseControlPayload(msg.payload.resource)) };
        case AL_CONTROL_ORDERING_REPORT_TYPE_ID:
            return {
                type: 'ordering-report',
                payload: decodeALOrderingReportPayload(parseControlPayload(msg.payload.resource))
            };
        default:
            return undefined;
    }
}

export function decodeALControlMessage(msg: ALMessage): Either<ALMessageRejection, ALParsedControlMessage> {
    const decodedEnvelope = decodeALMessageValue(msg);
    if (decodedEnvelope.left) {
        return Either.ofLeft(decodedEnvelope.left);
    }
    if (!isALControlTypeId(msg.payload.typeId) || msg.payload.typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID) {
        return Either.ofLeft({ code: 'unsupported', message: 'AL control type is unsupported' });
    }
    try {
        const parsed = parseALControlMessage(msg)!;
        const issues = validateControlEnvelope(msg, parsed);
        return issues.length === 0
            ? Either.ofRight(parsed)
            : Either.ofLeft({ code: 'malformed', message: issues.join('; ') });
    }
    catch (error) {
        return Either.ofLeft({
            code: 'malformed',
            message: error instanceof TypeError ? error.message : 'AL control message is malformed'
        });
    }
}

/** A peer's control about a message it holds; the server's own controls are refused here and admitted apart. */
export function decodeALPeerControlMessage(msg: ALMessage): Either<ALMessageRejection, ALPeerControlMessage> {
    const decoded = decodeALControlMessage(msg);
    if (decoded.left) {
        return Either.ofLeft(decoded.left);
    }
    const control = decoded.right!;
    return isALServerControlMessage(control)
        ? Either.ofLeft({ code: 'unsupported', message: `AL ${control.type} control is not a peer control` })
        : Either.ofRight(control);
}

export function newALAckControlMessage(id: ALMessage['id'], payload: ALAckPayload): ALMessage {
    return newALControlMessage(id, { type: 'ack', payload: decodeALAckPayload(payload) });
}

export function newALNackControlMessage(id: ALMessage['id'], payload: ALNackPayload): ALMessage {
    return newALControlMessage(id, { type: 'nack', payload: decodeALNackPayload(payload) });
}

export function newALRepairControlMessage(id: ALMessage['id'], payload: ALRepairPayload): ALMessage {
    return newALControlMessage(id, { type: 'repair', payload: decodeALRepairPayload(payload) });
}

/**
 * A control the WS server sends an origin about the origin's own message: its envelope sender is the server that
 * aggregated the receipt or dequeued the reported row, and the payload names only the origin it is for.
 */
export function newALServerControlMessage(id: ALMessage['id'], control: ALServerControlMessage): ALMessage {
    return newALControlMessage(
        id,
        control.type === 'receipt'
            ? { type: 'receipt', payload: decodeALReceiptPayload(control.payload) }
            : { type: 'ordering-report', payload: decodeALOrderingReportPayload(control.payload) }
    );
}

/** The peer a control is addressed to: the payload's receiver, or the origin a server control is for. */
export function toALControlRecipientPeerId(control: ALParsedControlMessage): string {
    return toALControlAddress(control).toPeerId;
}

/** Advisory NACKs may be unrepresentable even when their referenced envelope was valid. */
export function prepareALNackControlMessage(
    id: ALMessage['id'],
    payload: ALNackPayload
): Either<ALMessageRejection, ALMessage> {
    if (
        typeof payload.toPeerId === 'string' && payload.toPeerId.length > AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters
    ) {
        return Either.ofLeft({ code: 'oversized', message: 'Control receiver exceeds the character limit' });
    }
    if (utf8Length(JSON.stringify(payload)) > AL_MESSAGE_RESOURCE_LIMITS.payloadBytes) {
        return Either.ofLeft({ code: 'oversized', message: 'Control payload exceeds the byte limit' });
    }
    const control: ALParsedControlMessage = { type: 'nack', payload: decodeALNackPayload(payload) };
    const message = computeALControlMessage({ id, control, resource: JSON.stringify(control.payload) });
    const rejection = decodeALControlMessage(message).left;
    if (rejection?.code === 'oversized') {
        return Either.ofLeft(rejection);
    }
    if (rejection) {
        throw new TypeError(rejection.message);
    }
    return Either.ofRight(message);
}

function newALControlMessage(id: ALMessage['id'], control: ALParsedControlMessage): ALMessage {
    const resource = JSON.stringify(control.payload);
    if (utf8Length(resource) > AL_MESSAGE_RESOURCE_LIMITS.payloadBytes) {
        throw new TypeError('Control payload exceeds the byte limit');
    }
    const message = computeALControlMessage({ id, control, resource });
    const rejection = decodeALControlMessage(message).left;
    if (rejection) {
        throw new TypeError(rejection.message);
    }
    return message;
}

interface ALControlMessageInput {
    readonly id: ALMessage['id'];
    readonly control: ALParsedControlMessage;
    readonly resource: string;
}

interface ALControlAddress {
    readonly referencedMsgId: string;
    /** The sender the payload names; a server control names none, since its server stays anonymous. */
    readonly senderPeerId: string | undefined;
    readonly toPeerId: string;
    /** The room a `none-kept` NACK is addressed in; undefined for every other control. */
    readonly groupRef: GroupRef | undefined;
}

const AL_CONTROL_TYPE_IDS: Readonly<Record<ALParsedControlMessage['type'], string>> = {
    ack: AL_CONTROL_ACK_TYPE_ID,
    nack: AL_CONTROL_NACK_TYPE_ID,
    repair: AL_CONTROL_REPAIR_TYPE_ID,
    receipt: AL_CONTROL_RECEIPT_TYPE_ID,
    'ordering-report': AL_CONTROL_ORDERING_REPORT_TYPE_ID
};

function computeALControlMessage(input: ALControlMessageInput): ALMessage {
    const address = toALControlAddress(input.control);
    return {
        id: input.id,
        route: toALControlRoute(address),
        targets: {
            mode: 'unicast',
            toPeerId: address.toPeerId,
            ...(address.groupRef === undefined ? {} : { groupRef: address.groupRef })
        },
        qos: {
            delivery: { algo: 'best-effort' },
            durability: { algo: 'volatile' },
            ack: { algo: 'none', opts: { timeoutMs: 250 } }
        },
        payload: {
            typeId: AL_CONTROL_TYPE_IDS[input.control.type],
            contentType: 'application/json',
            resource: input.resource
        }
    };
}

function toALControlAddress(control: ALParsedControlMessage): ALControlAddress {
    switch (control.type) {
        case 'ack':
            return {
                referencedMsgId: control.payload.ackedMsgId,
                senderPeerId: control.payload.fromPeerId,
                toPeerId: control.payload.toPeerId,
                groupRef: undefined
            };
        case 'nack':
            return {
                referencedMsgId: control.payload.msgId,
                senderPeerId: control.payload.fromPeerId,
                toPeerId: control.payload.toPeerId,
                groupRef: control.payload.refusedChannel?.groupRef
            };
        case 'repair':
            return {
                referencedMsgId: control.payload.msgId,
                senderPeerId: control.payload.fromPeerId,
                toPeerId: control.payload.toPeerId,
                groupRef: undefined
            };
        case 'receipt':
        case 'ordering-report':
            return {
                referencedMsgId: control.payload.msgId,
                senderPeerId: undefined,
                toPeerId: control.payload.originPeerId,
                groupRef: undefined
            };
    }
}

function validateControlEnvelope(msg: ALMessage, control: ALParsedControlMessage): readonly string[] {
    const address = toALControlAddress(control);
    const issues: string[] = [];
    if (address.senderPeerId !== undefined && address.senderPeerId !== msg.id.senderId) {
        issues.push('Control payload sender does not match its envelope identity');
    }
    if (msg.targets?.mode !== 'unicast' || address.toPeerId !== msg.targets.toPeerId) {
        issues.push('Control payload receiver does not match its unicast target');
    }
    const targetGroupRef = readALTargetGroupRef(msg);
    if (
        address.groupRef !== undefined &&
        (targetGroupRef === undefined || !isSameGroupRef(targetGroupRef, address.groupRef))
    ) {
        issues.push('Control payload room does not match its unicast target');
    }
    if (!isKeysEqual(msg.route, toALControlRoute(address))) {
        issues.push('Control route does not match its payload identities');
    }
    if (msg.delivery && (msg.delivery.reliability !== 'best-effort' || msg.delivery.ack !== 'none')) {
        issues.push('Control messages cannot request reliable delivery or acknowledgements');
    }
    if (
        msg.qos?.delivery?.algo !== 'best-effort' || msg.qos.durability?.algo !== 'volatile' ||
        msg.qos.ack?.algo !== 'none' || (msg.qos.retry !== undefined && msg.qos.retry.algo !== 'none')
    ) {
        issues.push('Control QoS must be volatile, best effort, and acknowledgement free');
    }
    return issues;
}

function toALControlRoute(address: ALControlAddress): ALMessage['route'] {
    // The bounded locator routes a control; authorization compares its full payload identities.
    return toStrictAppInboxQueueKey({
        topicId: 'al-control',
        resourceId: address.referencedMsgId,
        contextId: address.toPeerId
    });
}

function parseControlPayload(resource: string): unknown {
    if (utf8Length(resource) > AL_MESSAGE_RESOURCE_LIMITS.payloadBytes) {
        throw new TypeError('Control payload exceeds the byte limit');
    }
    let value: unknown;
    try {
        value = JSON.parse(resource);
    }
    catch {
        throw new TypeError('Control payload must contain valid JSON');
    }
    return value;
}

function utf8Length(value: string): number {
    return value.length > AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
        ? value.length
        : computeUtf8ByteLength(value);
}
