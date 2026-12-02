import { isBase64UrlOfByteLength } from '../encoding/base64url.ts';
import { ECDSA_P256_KEY_ID_BYTES, ECDSA_P256_SIGNATURE_BYTES } from '../signature/ecdsa-p256-signature.ts';
import type { SignatureProof } from '../signature/signature-proof.ts';
import {
    decodeControlIdentifier,
    decodeControlIdentifierArray,
    decodeControlNumber,
    decodeControlRecord,
    isControlRecord,
    readControlArrayEntries,
    validateControlRecordFields,
    type ControlRecord
} from './al-control-field-decoders.ts';
import type {
    ALAckPayload,
    ALAckStatus,
    ALNackPayload,
    ALNackReason,
    ALPendingAckSnapshot,
    ALReceiptPayload,
    ALRepairPayload,
    ALRepairReason
} from './al-control.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT, AL_MESSAGE_RESOURCE_LIMITS } from './al-message-resource-limits.ts';
import type { ALSeqRange } from './al-runtime.ts';
import { decodeALSeqRanges } from './al-seq-range.ts';

export function decodeALAckPayload(value: unknown): ALAckPayload {
    const record = decodeControlRecord(value, [
        'ackedMsgId',
        'fromPeerId',
        'toPeerId',
        'originPeerId',
        'logicalRecipientPeerId',
        'carrier',
        'status',
        'observedAtEpochMs',
        'proof'
    ]);
    return {
        ackedMsgId: decodeControlIdentifier(
            record.ackedMsgId,
            'ACK message ID',
            AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
        ),
        fromPeerId: decodeControlIdentifier(record.fromPeerId, 'ACK sender identity'),
        toPeerId: decodeControlIdentifier(record.toPeerId, 'ACK receiver identity'),
        originPeerId: decodeControlIdentifier(record.originPeerId, 'ACK origin identity'),
        logicalRecipientPeerId: decodeControlIdentifier(
            record.logicalRecipientPeerId,
            'ACK logical recipient identity'
        ),
        carrier: decodeALDeliveryCarrier(record.carrier, 'ACK carrier'),
        status: decodeAckStatus(record.status),
        observedAtEpochMs: decodeControlNumber(record.observedAtEpochMs, 'ACK observation time'),
        proof: decodeControlProof(record.proof)
    };
}

export function decodeALReceiptPayload(value: unknown): ALReceiptPayload {
    const record = decodeControlRecord(value, [
        'msgId',
        'originPeerId',
        'expectedRecipientPeerIds',
        'confirmedRecipientPeerIds',
        'outsideAudienceRecipientPeerIds',
        'snapshotVersion',
        'phase',
        'observedAtEpochMs'
    ]);
    return {
        msgId: decodeALReceiptIdentifier(record.msgId, 'receipt message ID', 'message-id'),
        originPeerId: decodeALReceiptIdentifier(record.originPeerId, 'receipt origin identity', 'peer-id'),
        expectedRecipientPeerIds: decodeControlIdentifierArray(
            record.expectedRecipientPeerIds,
            'receipt expected recipient identity'
        ),
        confirmedRecipientPeerIds: decodeControlIdentifierArray(
            record.confirmedRecipientPeerIds,
            'receipt confirmed recipient identity'
        ),
        outsideAudienceRecipientPeerIds: decodeControlIdentifierArray(
            record.outsideAudienceRecipientPeerIds,
            'receipt outside-audience recipient identity'
        ),
        snapshotVersion: decodeControlNumber(record.snapshotVersion, 'receipt snapshot version'),
        phase: decodeReceiptPhase(record.phase),
        observedAtEpochMs: decodeControlNumber(record.observedAtEpochMs, 'receipt observation time')
    };
}

/**
 * An identity a receipt names, as the receipt control accepts it, else a `TypeError`: its message id, or a peer (its
 * origin or a recipient).
 */
export function decodeALReceiptIdentifier(value: unknown, label: string, identity: 'message-id' | 'peer-id'): string {
    return decodeControlIdentifier(value, label, AL_RECEIPT_IDENTIFIER_MAXIMUM_CHARACTERS[identity]);
}

const AL_RECEIPT_IDENTIFIER_MAXIMUM_CHARACTERS = {
    'message-id': AL_MESSAGE_RESOURCE_LIMITS.payloadBytes,
    'peer-id': AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters
} as const;

export function decodeALNackPayload(value: unknown): ALNackPayload {
    const record = decodeControlRecord(
        value,
        [
            'msgId',
            'fromPeerId',
            'toPeerId',
            'logicalRecipientPeerId',
            'originPeerId',
            'reason',
            'observedAtEpochMs',
            'proof'
        ],
        ['orderingKey', 'expectedSeq', 'missingRanges', 'gapRequestNumber', 'relayHopsLeft', 'serverSnapshotVersion']
    );
    const reason = decodeNackReason(record.reason);
    return {
        ...decodeControlRoute(record, 'NACK'),
        logicalRecipientPeerId: decodeControlIdentifier(
            record.logicalRecipientPeerId,
            'NACK logical recipient identity'
        ),
        originPeerId: decodeControlIdentifier(record.originPeerId, 'NACK origin identity'),
        reason,
        ...decodeOptionalIdentifier(record, 'orderingKey', 'NACK ordering key'),
        ...decodeOptionalNumber(record, 'expectedSeq', 'NACK expected sequence'),
        ...decodeOptionalSeqRanges(record, 'missingRanges', 'NACK missing ranges'),
        ...decodeGapOnlyNumber(record, reason === 'gap', {
            key: 'gapRequestNumber',
            misplaced: 'NACK gap request number is required on a gap and refused on any other reason',
            label: 'NACK gap request number',
            range: GAP_REQUEST_NUMBER_RANGE
        }),
        ...decodeGapOnlyNumber(record, reason === 'gap', {
            key: 'relayHopsLeft',
            misplaced: 'NACK relay hop count is required on a gap and refused on any other reason',
            label: 'NACK relay hop count',
            range: { minimum: 0, maximum: AL_GAP_NACK_RELAY_HOP_LIMIT }
        }),
        ...decodeOptionalNumber(record, 'serverSnapshotVersion', 'NACK server snapshot version'),
        proof: decodeControlProof(record.proof)
    };
}

export function decodeALRepairPayload(value: unknown): ALRepairPayload {
    const record = decodeControlRecord(
        value,
        ['msgId', 'fromPeerId', 'toPeerId', 'reason', 'observedAtEpochMs'],
        ['orderingKey', 'expectedSeq', 'missingRanges', 'gapRequestNumber']
    );
    const reason = decodeRepairReason(record.reason);
    const missingRanges = decodeOptionalSeqRanges(record, 'missingRanges', 'repair missing ranges');
    if (namesMissingRange(missingRanges) !== (reason === 'missing-seq')) {
        throw new TypeError(
            'Repair missing ranges are required on a missing-seq request and refused on any other reason'
        );
    }
    return {
        ...decodeControlRoute(record, 'repair'),
        reason,
        ...decodeOptionalIdentifier(record, 'orderingKey', 'repair ordering key'),
        ...decodeOptionalNumber(record, 'expectedSeq', 'repair expected sequence'),
        ...missingRanges,
        ...decodeGapOnlyNumber(record, reason === 'missing-seq', {
            key: 'gapRequestNumber',
            misplaced: 'Repair gap request number is required on a missing-seq request and refused on any other reason',
            label: 'Repair gap request number',
            range: GAP_REQUEST_NUMBER_RANGE
        })
    };
}

export function decodeALPendingAckSnapshot(value: unknown): ALPendingAckSnapshot {
    const record = decodeControlRecord(
        value,
        [
            'toPeerId',
            'status',
            'localReady',
            'expectedFromPeerIds',
            'ackedFromPeerIds',
            'carrier'
        ],
        ['expireAtTimestamp', 'upwardAudiencePeerIds', 'outsideAudiencePeerIds']
    );
    if (typeof record.localReady !== 'boolean') {
        throw new TypeError('Pending ACK readiness is invalid');
    }
    return {
        toPeerId: decodeControlIdentifier(record.toPeerId, 'pending ACK receiver identity'),
        status: decodeAckStatus(record.status),
        localReady: record.localReady,
        expectedFromPeerIds: decodeControlIdentifierArray(
            record.expectedFromPeerIds,
            'pending ACK expected peer identity'
        ),
        ackedFromPeerIds: decodeControlIdentifierArray(
            record.ackedFromPeerIds,
            'pending ACK acknowledged peer identity'
        ),
        ...decodeOptionalNumber(record, 'expireAtTimestamp', 'pending ACK expiry'),
        ...(Object.hasOwn(record, 'upwardAudiencePeerIds')
            ? {
                upwardAudiencePeerIds: decodeControlIdentifierArray(
                    record.upwardAudiencePeerIds,
                    'pending ACK upward audience identity'
                )
            }
            : {}),
        // A row the WS server stored before the list existed records nobody outside the audience.
        outsideAudiencePeerIds: Object.hasOwn(record, 'outsideAudiencePeerIds')
            ? decodeControlIdentifierArray(
                record.outsideAudiencePeerIds,
                'pending ACK outside-audience recipient identity'
            )
            : [],
        carrier: decodeALDeliveryCarrier(record.carrier, 'pending ACK carrier')
    };
}

const CONTROL_PROOF_FIELDS: readonly string[] = ['alg', 'keyId', 'signature'];

/** `null`, or the persisted proof's shape: ES256, a 43-character key id and an 86-character signature in strict base64url. */
function decodeControlProof(value: unknown): SignatureProof | null {
    if (value === null) {
        return null;
    }
    if (
        !isControlRecord(value) || validateControlRecordFields(value, CONTROL_PROOF_FIELDS, []).length > 0 ||
        value.alg !== 'ES256' ||
        typeof value.keyId !== 'string' || !isBase64UrlOfByteLength(value.keyId, ECDSA_P256_KEY_ID_BYTES) ||
        typeof value.signature !== 'string' || !isBase64UrlOfByteLength(value.signature, ECDSA_P256_SIGNATURE_BYTES)
    ) {
        throw new TypeError('Control proof is invalid');
    }
    return { alg: value.alg, keyId: value.keyId, signature: value.signature };
}

function decodeControlRoute(
    record: ControlRecord,
    label: string
): Pick<ALNackPayload, 'msgId' | 'fromPeerId' | 'toPeerId' | 'observedAtEpochMs'> {
    return {
        msgId: decodeControlIdentifier(record.msgId, `${label} message ID`, AL_MESSAGE_RESOURCE_LIMITS.payloadBytes),
        fromPeerId: decodeControlIdentifier(record.fromPeerId, `${label} sender identity`),
        toPeerId: decodeControlIdentifier(record.toPeerId, `${label} receiver identity`),
        observedAtEpochMs: decodeControlNumber(record.observedAtEpochMs, `${label} observation time`)
    };
}

function decodeOptionalIdentifier(
    record: ControlRecord,
    key: string,
    label: string
): Readonly<Record<string, string>> {
    return Object.hasOwn(record, key)
        ? { [key]: decodeControlIdentifier(record[key], label, AL_MESSAGE_RESOURCE_LIMITS.payloadBytes) }
        : {};
}

function decodeOptionalNumber(
    record: ControlRecord,
    key: string,
    label: string
): Readonly<Record<string, number>> {
    return Object.hasOwn(record, key) ? { [key]: decodeControlNumber(record[key], label) } : {};
}

/**
 * A `missing-seq` request names at least one missing range; a repair request of any other reason names none. NACKs are
 * not held to it: the WS server observes every track, so its `expired` or `overloaded` NACK for a copy on a gapped
 * track carries that gap.
 */
function namesMissingRange(decoded: Readonly<Record<string, readonly ALSeqRange[]>>): boolean {
    return (decoded.missingRanges?.length ?? 0) > 0;
}

/** The control field a gap request number becomes: present exactly when there is a number. */
export function toALGapRequestNumberField(
    gapRequestNumber: number | undefined
): Readonly<{ gapRequestNumber?: number; }> {
    return gapRequestNumber === undefined ? {} : { gapRequestNumber };
}

/** A number a control carries exactly when its reason names a gap, and the refusals that name it. */
interface GapOnlyNumberRule {
    readonly key: 'gapRequestNumber' | 'relayHopsLeft';
    readonly misplaced: string;
    /** The number's name in its `<label> is invalid` refusal. */
    readonly label: string;
    readonly range: Readonly<{ minimum: number; maximum: number; }>;
}

/** A request number is a safe integer of at least 1. */
const GAP_REQUEST_NUMBER_RANGE = { minimum: 1, maximum: Number.MAX_SAFE_INTEGER } as const;

/** The gap-only numbers a NACK and a repair request carry, each named by its own field. */
type GapOnlyNumberField = Readonly<Partial<Pick<ALNackPayload, GapOnlyNumberRule['key']>>>;

/** Present exactly when the control's reason names a gap; a safe integer within the rule's range. */
function decodeGapOnlyNumber(record: ControlRecord, namesGap: boolean, rule: GapOnlyNumberRule): GapOnlyNumberField {
    if (Object.hasOwn(record, rule.key) !== namesGap) {
        throw new TypeError(rule.misplaced);
    }
    if (!namesGap) {
        return {};
    }
    const value = decodeControlNumber(record[rule.key], rule.label);
    if (value < rule.range.minimum || value > rule.range.maximum) {
        throw new TypeError(`${rule.label} is invalid`);
    }
    return { [rule.key]: value };
}

function decodeOptionalSeqRanges(
    record: ControlRecord,
    key: string,
    label: string
): Readonly<Record<string, readonly ALSeqRange[]>> {
    if (!Object.hasOwn(record, key)) {
        return {};
    }
    const validated = decodeALSeqRanges(record[key]);
    if (validated.left) {
        throw new TypeError(`${label} are invalid: ${validated.left.message}`);
    }
    return { [key]: validated.right! };
}

export const AL_ACK_STATUSES = [
    'accepted',
    'delivered',
    'forwarded',
    'subtree-complete',
    'subtree-complete-not-subscribed'
] as const;

function decodeAckStatus(value: unknown): ALAckStatus {
    const status = AL_ACK_STATUSES.find((candidate) => candidate === value);
    if (status === undefined) {
        throw new TypeError('Control ACK status is invalid');
    }
    return status;
}

/** The one carrier decoder for every persisted or wire `ALDeliveryCarrier` value. */
export function decodeALDeliveryCarrier(value: unknown, label: string): ALDeliveryCarrier {
    if (value !== 'rtc' && value !== 'ws') {
        throw new TypeError(`${label} is invalid`);
    }
    return value;
}

/** The carrier one copy of a message travels: the RTC overlay or the WS server. */
export type ALDeliveryCarrier = 'rtc' | 'ws';

/** The one enumeration of `ALDeliveryCarrier` values, for a decoder that must find the matching one. */
export const AL_DELIVERY_CARRIERS: readonly ALDeliveryCarrier[] = ['rtc', 'ws'];

/**
 * Every NACK reason an inbound plan names: `planNack`'s, the RTC room and publication refusals', and the two that place
 * the receiver outside the audience, `not-subscribed` and `before-entry`.
 */
export const AL_INBOUND_NACK_PLAN_REASONS = [
    'resync-required',
    'gap',
    'expired',
    'overloaded',
    'held-by-other',
    'not-yet-in-sync',
    'membership-fenced',
    'unauthorized',
    'not-subscribed',
    'before-entry'
] as const;

export type ALInboundNackPlanReason = typeof AL_INBOUND_NACK_PLAN_REASONS[number];

function decodeNackReason(value: unknown): ALNackReason {
    if (
        value !== 'duplicate' && value !== 'gap' && value !== 'resync-required' && value !== 'expired' &&
        value !== 'unauthorized' && value !== 'no-route' && value !== 'overloaded' && value !== 'stale' &&
        value !== 'not-yet-in-sync' && value !== 'membership-fenced' && value !== 'no-leader' &&
        value !== 'held-by-other' && value !== 'unsupported' && value !== 'no-publish-grant' &&
        value !== 'not-subscribed' && value !== 'before-entry'
    ) {
        throw new TypeError('Control NACK reason is invalid');
    }
    return value;
}

function decodeReceiptPhase(value: unknown): ALReceiptPayload['phase'] {
    if (value !== 'admitted' && value !== 'complete' && value !== 'timed-out') {
        throw new TypeError('Control receipt phase is invalid');
    }
    return value;
}

function decodeRepairReason(value: unknown): ALRepairReason {
    if (value !== 'missing-seq' && value !== 'retransmit' && value !== 'resync') {
        throw new TypeError('Control repair reason is invalid');
    }
    return value;
}
