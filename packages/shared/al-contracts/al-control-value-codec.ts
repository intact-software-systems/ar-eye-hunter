import { isBase64UrlOfByteLength } from '../encoding/base64url.ts';
import { ECDSA_P256_KEY_ID_BYTES, ECDSA_P256_SIGNATURE_BYTES } from '../signature/ecdsa-p256-signature.ts';
import type { SignatureProof } from '../signature/signature-proof.ts';
import type { ALAckBundlePayload, ALBundledAck } from './al-ack-bundle.ts';
import type {
    ALAckPayload,
    ALAckStatus,
    ALNackPayload,
    ALNackReason,
    ALOrderingReportPayload,
    ALPendingAckSnapshot,
    ALReceiptPayload,
    ALRepairPayload,
    ALRepairReason
} from './al-control.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT, AL_MESSAGE_RESOURCE_LIMITS } from './al-message-resource-limits.ts';
import type { ALSeqRange } from './al-runtime.ts';
import { decodeALSeqRanges } from './al-seq-range.ts';
import { decodeALNackRefusedChannel } from './none-kept/decode-al-nack-refused-channel.ts';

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

export function decodeALAckBundlePayload(value: unknown): ALAckBundlePayload {
    const record = decodeControlRecord(value, ['ackedMsgId', 'originPeerId', 'confirmations']);
    const { confirmations } = record;
    if (
        !Array.isArray(confirmations) || confirmations.length === 0 ||
        confirmations.length > AL_MESSAGE_RESOURCE_LIMITS.collectionEntries
    ) {
        throw new TypeError('ACK bundle confirmations are invalid');
    }
    return {
        ackedMsgId: decodeControlIdentifier(
            record.ackedMsgId,
            'ACK message ID',
            AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
        ),
        originPeerId: decodeControlIdentifier(record.originPeerId, 'ACK origin identity'),
        confirmations: confirmations.map(decodeALBundledAck)
    };
}

function decodeALBundledAck(value: unknown): ALBundledAck {
    const record = decodeControlRecord(value, ['logicalRecipientPeerId', 'status', 'observedAtEpochMs', 'proof']);
    return {
        logicalRecipientPeerId: decodeControlIdentifier(
            record.logicalRecipientPeerId,
            'ACK logical recipient identity'
        ),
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

/** A report whose dropped sessions lie outside its audience names sessions it never routed to: malformed. */
export function decodeALOrderingReportPayload(value: unknown): ALOrderingReportPayload {
    const record = decodeControlRecord(value, [
        'msgId',
        'originPeerId',
        'orderingKey',
        'seq',
        'audiencePeerIds',
        'droppedPeerIds',
        'observedAtEpochMs'
    ]);
    const audiencePeerIds = decodeControlIdentifierArray(record.audiencePeerIds, 'ordering report audience identity');
    const droppedPeerIds = decodeControlIdentifierArray(record.droppedPeerIds, 'ordering report dropped identity');
    if (droppedPeerIds.some((peerId) => !audiencePeerIds.includes(peerId))) {
        throw new TypeError('Ordering report names a dropped session outside its audience');
    }
    return {
        msgId: decodeALReceiptIdentifier(record.msgId, 'ordering report message ID', 'message-id'),
        originPeerId: decodeALReceiptIdentifier(record.originPeerId, 'ordering report origin identity', 'peer-id'),
        orderingKey: decodeControlIdentifier(
            record.orderingKey,
            'ordering report ordering key',
            AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
        ),
        seq: decodeControlNumberWithin(record.seq, 'ordering report sequence', POSITIVE_CONTROL_NUMBER_RANGE),
        audiencePeerIds,
        droppedPeerIds,
        observedAtEpochMs: decodeControlNumber(record.observedAtEpochMs, 'ordering report observation time')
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
        [
            'orderingKey',
            'expectedSeq',
            'missingRanges',
            'gapRequestNumber',
            'relayHopsLeft',
            'serverSnapshotVersion',
            'refusedChannel'
        ]
    );
    const reason = decodeNackReason(record.reason);
    const missingRanges = decodeOptionalSeqRanges(record, 'missingRanges', 'NACK missing ranges');
    if (reason === 'gap' && !namesMissingRange(missingRanges)) {
        throw new TypeError('NACK missing ranges are required on a gap');
    }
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
        ...missingRanges,
        ...decodeGapOnlyNumber(record, reason === 'gap', {
            key: 'gapRequestNumber',
            misplaced: 'NACK gap request number is required on a gap and refused on any other reason',
            label: 'NACK gap request number',
            range: POSITIVE_CONTROL_NUMBER_RANGE
        }),
        ...decodeGapOnlyNumber(record, reason === 'gap', {
            key: 'relayHopsLeft',
            misplaced: 'NACK relay hop count is required on a gap and refused on any other reason',
            label: 'NACK relay hop count',
            range: { minimum: 0, maximum: AL_GAP_NACK_RELAY_HOP_LIMIT }
        }),
        ...decodeOptionalNumber(record, 'serverSnapshotVersion', 'NACK server snapshot version'),
        ...decodeALNackRefusedChannel(record, reason),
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
            range: POSITIVE_CONTROL_NUMBER_RANGE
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

interface ControlRecord {
    readonly [key: string]: unknown;
}

function isControlRecord(value: unknown): value is ControlRecord {
    return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function decodeControlRecord(
    value: unknown,
    required: readonly string[],
    optional: readonly string[] = []
): ControlRecord {
    if (!isControlRecord(value)) {
        throw new TypeError('Control value must be a plain record');
    }
    const issues = validateControlRecordFields(value, required, optional);
    if (issues.length > 0) {
        throw new TypeError(issues[0]);
    }
    return value;
}

/** A closed record: only `required` and `optional` keys, each an enumerable data property, every required key present. */
function validateControlRecordFields(
    record: ControlRecord,
    required: readonly string[],
    optional: readonly string[]
): readonly string[] {
    const allowed = [...required, ...optional];
    const issues = new Set<string>();
    const keys: string[] = [];
    for (const key of Reflect.ownKeys(record)) {
        if (typeof key !== 'string' || !allowed.includes(key)) {
            issues.add('Control value has unknown fields');
            continue;
        }
        if (!isControlDataProperty(Object.getOwnPropertyDescriptor(record, key))) {
            issues.add('Control fields must be enumerable data properties');
        }
        keys.push(key);
    }
    if (required.some((key) => !keys.includes(key))) {
        issues.add('Control value is missing mandatory fields');
    }
    return [...issues];
}

/** A field or entry a control value may hold: an own enumerable data property, never an accessor. */
function isControlDataProperty(descriptor: PropertyDescriptor | undefined): descriptor is PropertyDescriptor {
    return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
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

function decodeControlIdentifier(
    value: unknown,
    label: string,
    maximumCharacters: number = AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters
): string {
    if (
        typeof value !== 'string' || value.length === 0 ||
        value.length > maximumCharacters
    ) {
        throw new TypeError(`${label} is invalid`);
    }
    return value;
}

function decodeControlNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) {
        throw new TypeError(`${label} is invalid`);
    }
    return value;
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
 * A `missing-seq` request and a gap NACK name at least one missing range; a repair request of any other reason names
 * none. A NACK of another reason may name ranges: the WS server observes every track, so its `expired` or `overloaded`
 * NACK for a copy on a gapped track carries that gap.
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
    readonly range: ControlNumberRange;
}

interface ControlNumberRange {
    readonly minimum: number;
    readonly maximum: number;
}

/** A gap request number and a reported sequence are safe integers of at least 1. */
const POSITIVE_CONTROL_NUMBER_RANGE: ControlNumberRange = { minimum: 1, maximum: Number.MAX_SAFE_INTEGER };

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
    return { [rule.key]: decodeControlNumberWithin(record[rule.key], rule.label, rule.range) };
}

function decodeControlNumberWithin(value: unknown, label: string, range: ControlNumberRange): number {
    const decoded = decodeControlNumber(value, label);
    if (decoded < range.minimum || decoded > range.maximum) {
        throw new TypeError(`${label} is invalid`);
    }
    return decoded;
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

function decodeControlIdentifierArray(value: unknown, label: string): readonly string[] {
    const entries = readControlArrayEntries(value, AL_MESSAGE_RESOURCE_LIMITS.collectionEntries, label);
    const result: string[] = [];
    for (const entry of entries) {
        result.push(decodeControlIdentifier(entry, label));
    }
    return result;
}

function readControlArrayEntries(value: unknown, limit: number, label: string): readonly unknown[] {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > limit) {
        throw new TypeError(`${label} is invalid or exceeds its entry limit`);
    }
    const result: unknown[] = [];
    const keys = Reflect.ownKeys(value);
    if (keys.length !== value.length + 1) {
        throw new TypeError(`${label} must contain dense data entries`);
    }
    for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!isControlDataProperty(descriptor)) {
            throw new TypeError(`${label} must contain dense data entries`);
        }
        result.push(descriptor.value);
    }
    return result;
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
    const carrier = AL_DELIVERY_CARRIERS.find((candidate) => candidate === value);
    if (carrier === undefined) {
        throw new TypeError(`${label} is invalid`);
    }
    return carrier;
}

/** The carrier one copy of a message travels: the RTC overlay or the WS server. */
export type ALDeliveryCarrier = 'rtc' | 'ws';

/** The one enumeration of `ALDeliveryCarrier` values, for a decoder that must find the matching one. */
export const AL_DELIVERY_CARRIERS: readonly ALDeliveryCarrier[] = ['rtc', 'ws'];

/** Each reason keyed to itself, so a new `ALNackReason` fails to compile here until the decoder admits it. */
const AL_NACK_REASONS: { readonly [Reason in ALNackReason]: Reason; } = {
    duplicate: 'duplicate',
    gap: 'gap',
    'resync-required': 'resync-required',
    expired: 'expired',
    unauthorized: 'unauthorized',
    'no-route': 'no-route',
    overloaded: 'overloaded',
    stale: 'stale',
    'not-yet-in-sync': 'not-yet-in-sync',
    'membership-fenced': 'membership-fenced',
    'no-leader': 'no-leader',
    'held-by-other': 'held-by-other',
    unsupported: 'unsupported',
    'no-publish-grant': 'no-publish-grant',
    'not-subscribed': 'not-subscribed',
    'before-entry': 'before-entry',
    'identity-conflict': 'identity-conflict',
    'none-kept': 'none-kept'
};

function decodeNackReason(value: unknown): ALNackReason {
    const reason = Object.values(AL_NACK_REASONS).find((candidate) => candidate === value);
    if (reason === undefined) {
        throw new TypeError('Control NACK reason is invalid');
    }
    return reason;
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
