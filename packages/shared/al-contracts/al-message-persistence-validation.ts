import { Either } from '../resilience/Either.ts';
import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from './al-contract.ts';
import { assertPersistedALDelivery } from './al-message-persistence/assert-persisted-al-delivery.ts';
import { assertPersistedALProof } from './al-message-persistence/assert-persisted-al-proof.ts';
import { assertPersistedALQos } from './al-message-persistence/assert-persisted-al-qos.ts';
import { assertPersistedALTargets } from './al-message-persistence/assert-persisted-al-targets.ts';
import {
    requireOptionalPersistedALNonEmptyString,
    requireOptionalPersistedALSafeInteger,
    requireOptionalPersistedALStringArray,
    requirePersistedALFields,
    requirePersistedALNonEmptyString,
    requirePersistedALRecord,
    requirePersistedALSafeInteger,
    type PersistedALRecord,
    type PersistedALValue
} from './al-message-persistence/persisted-al-value-validation.ts';
import {
    AL_MESSAGE_RESOURCE_LIMITS,
    validateALMessageResourceLimits,
    validateSerializedALMessageSize,
    type ALMessageByteLimits
} from './al-message-resource-limits.ts';
import { isALMessageIdOfAnotherSender, isALMessageIdOfSender } from './message-id/al-message-id.ts';
import { decodeALTraceId } from './trace/al-trace-id.ts';

/** `capacity`: the WS server's capacity gates refused it, and its sender reads an `overloaded` NACK. */
export interface ALMessageRejection {
    readonly code: 'malformed' | 'oversized' | 'unauthorized' | 'unsupported' | 'capacity';
    readonly message: string;
}

const MESSAGE_SECTIONS = [
    'id',
    'route',
    'targets',
    'forwarding',
    'constraints',
    'ordering',
    'delivery',
    'actions',
    'qos',
    'payload',
    'audit',
    'diagnostics',
    'proof'
] as const;

/** A row that stores one serialized AL message, as a queue row does. */
export interface ALSerializedMessageRow {
    readonly resource: string;
}

interface DecodedALMessageRow {
    readonly resource: string;
    readonly message: ALMessage;
}

/** Rows are immutable values: one row object decodes once, and every later decode of it shares that frozen message. */
const decodedMessageRows = new WeakMap<ALSerializedMessageRow, DecodedALMessageRow>();

interface ALMessageEnvelopeValueInput {
    readonly value: unknown;
    readonly byteLimits: ALMessageByteLimits;
}

interface ALMessageEnvelopeInput {
    readonly serialized: string;
    readonly byteLimits: ALMessageByteLimits;
}

export function decodeALMessageValue(value: unknown): Either<ALMessageRejection, ALMessage> {
    return decodeALMessageEnvelopeValue({ value, byteLimits: AL_MESSAGE_RESOURCE_LIMITS });
}

/** Canonical shape validation with an explicit byte policy supplied by the owning protocol. */
export function decodeALMessageEnvelopeValue(
    input: ALMessageEnvelopeValueInput
): Either<ALMessageRejection, ALMessage> {
    const { value, byteLimits } = input;
    try {
        const resourceIssues = validateALMessageResourceLimits(value, byteLimits);
        if (resourceIssues.length > 0) {
            return Either.ofLeft(resourceIssues[0]);
        }
        if (
            !value || typeof value !== 'object' || Array.isArray(value) ||
            Object.getPrototypeOf(value) !== Object.prototype
        ) {
            return Either.ofLeft({ code: 'malformed', message: 'AL envelope must be a plain object' });
        }
        const message = value as PersistedALRecord;
        requirePersistedALFields(message, MESSAGE_SECTIONS, ['id', 'route', 'payload']);
        const id = requirePersistedALRecord(message.id, 'id');
        if (typeof id.v === 'number' && id.v !== AL_MESSAGE_ENVELOPE_VERSION) {
            return Either.ofLeft({ code: 'unsupported', message: 'AL envelope version is unsupported' });
        }
        assertId(message.id);
        assertRoute(message.route);
        assertPayload(message.payload);
        assertRoutingSections(message);
        assertDeliverySections(message);
        assertProvenanceSections(message);
        return Either.ofRight(value as ALMessage);
    }
    catch (error) {
        return Either.ofLeft({
            code: 'malformed',
            message: error instanceof TypeError ? error.message : 'AL envelope is malformed'
        });
    }
}

export function decodeALMessage(serialized: string): Either<ALMessageRejection, ALMessage> {
    return decodeALMessageEnvelope({ serialized, byteLimits: AL_MESSAGE_RESOURCE_LIMITS });
}

/** Applies the selected envelope ceiling before parsing any persisted or live JSON. */
export function decodeALMessageEnvelope(input: ALMessageEnvelopeInput): Either<ALMessageRejection, ALMessage> {
    const { serialized, byteLimits } = input;
    const resourceIssues = validateSerializedALMessageSize(serialized, byteLimits);
    if (resourceIssues.length > 0) {
        return Either.ofLeft(resourceIssues[0]);
    }
    let value: unknown;
    try {
        value = JSON.parse(serialized);
    }
    catch {
        return Either.ofLeft({ code: 'malformed', message: 'AL envelope must contain valid JSON' });
    }
    return decodeALMessageEnvelopeValue({ value, byteLimits });
}

/** The decode of a row's message, parsed and validated once per row object; the message is deeply frozen. */
export function decodeALMessageRow(row: ALSerializedMessageRow): Either<ALMessageRejection, ALMessage> {
    const held = decodedMessageRows.get(row);
    if (held !== undefined && held.resource === row.resource) {
        return Either.ofRight(held.message);
    }
    const decoded = decodeALMessage(row.resource);
    if (decoded.right === undefined) {
        return decoded;
    }
    const message = freezeDecodedALValue(decoded.right);
    decodedMessageRows.set(row, { resource: row.resource, message });
    return Either.ofRight(message);
}

/** The row with `changes` applied; while its resource stays the same string, the copy shares the row's decode. */
export function toChangedALMessageRow<T extends ALSerializedMessageRow>(row: T, changes: Partial<T>): T {
    const changed = { ...row, ...changes };
    const held = decodedMessageRows.get(row);
    if (held !== undefined && held.resource === changed.resource) {
        decodedMessageRows.set(changed, held);
    }
    return changed;
}

export function decodePersistedALMessageRow(row: ALSerializedMessageRow): ALMessage {
    return decodeALMessageRow(row).fold(throwPersistedALMessageCorruption, (message) => message);
}

/** Persisted invalid envelopes are invariant corruption, not a recoverable live-ingress rejection. */
export function decodePersistedALMessageValue(value: unknown): ALMessage {
    return decodeALMessageValue(value).fold(throwPersistedALMessageCorruption, (message) => message);
}

export function decodePersistedALMessage(serialized: string): ALMessage {
    return decodeALMessage(serialized).fold(throwPersistedALMessageCorruption, (message) => message);
}

function assertRoutingSections(message: PersistedALRecord): void {
    if (message.targets !== undefined) {
        assertPersistedALTargets(message.targets);
    }
    if (message.forwarding !== undefined) {
        const section = requirePersistedALRecord(message.forwarding, 'forwarding');
        requirePersistedALFields(section, ['nextHopPeerIds', 'overlayId', 'fanoutLimit'], []);
        requireOptionalPersistedALStringArray(section.nextHopPeerIds, 'forwarding next hops');
        requireOptionalPersistedALNonEmptyString(section.overlayId, 'forwarding overlay id');
        requireOptionalPersistedALSafeInteger(section.fanoutLimit, 1, 'forwarding fanout limit');
    }
    if (message.constraints !== undefined) {
        const section = requirePersistedALRecord(message.constraints, 'constraints');
        requirePersistedALFields(section, ['ttlHops', 'expiresAtMs'], []);
        requireOptionalPersistedALSafeInteger(section.ttlHops, 0, 'constraint hop ttl');
        requireOptionalPersistedALSafeInteger(section.expiresAtMs, 0, 'constraint expiry');
    }
}

function assertDeliverySections(message: PersistedALRecord): void {
    if (message.ordering !== undefined) {
        const section = requirePersistedALRecord(message.ordering, 'ordering');
        requirePersistedALFields(section, [
            'orderingKey',
            'epoch',
            'seq',
            'priorSeqByRecipient',
            'originPriorSeqByRecipient',
            'carrierPriorSeq',
            'reportAudience'
        ], []);
        requireOptionalPersistedALNonEmptyString(section.orderingKey, 'ordering key');
        requireOptionalPersistedALSafeInteger(section.epoch, 0, 'ordering epoch');
        requireOptionalPersistedALSafeInteger(section.seq, 0, 'ordering sequence');
        if (section.priorSeqByRecipient !== undefined) {
            assertPriorSeqRecord(section.priorSeqByRecipient);
        }
        assertOriginOrderingFields(section);
    }
    if (message.delivery !== undefined) {
        assertPersistedALDelivery(message.delivery);
    }
    if (message.qos !== undefined) {
        assertPersistedALQos(message.qos);
    }
}

/** Its entry count is bounded before any section decodes: the resource walk refuses every oversized collection. */
function assertPriorSeqRecord(value: PersistedALValue): void {
    const record = requirePersistedALRecord(value, 'ordering prior sequences');
    for (const recipientPeerId of Object.keys(record)) {
        requirePersistedALNonEmptyString(recipientPeerId, 'ordering prior sequence recipient');
        requirePersistedALSafeInteger(record[recipientPeerId], 0, 'ordering prior sequence');
    }
}

/**
 * The origin's word to the WS server: its record and carrier prior, stated together, each naming sequences below the
 * copy's own, so neither stands without it; and its ask for the dequeue's audience report, which stands only beside
 * them.
 */
function assertOriginOrderingFields(section: PersistedALRecord): void {
    const { seq, originPriorSeqByRecipient, carrierPriorSeq, reportAudience } = section;
    if (reportAudience !== undefined && reportAudience !== true) {
        throw new TypeError('Persisted AL origin ordering asks for its audience report with true or not at all');
    }
    if (originPriorSeqByRecipient === undefined && carrierPriorSeq === undefined) {
        if (reportAudience !== undefined) {
            throw new TypeError('Persisted AL origin ordering asks for its audience report only beside its word');
        }
        return;
    }
    if (originPriorSeqByRecipient === undefined || carrierPriorSeq === undefined) {
        throw new TypeError('Persisted AL origin ordering states its record and carrier prior together');
    }
    requirePersistedALSafeInteger(seq, 0, 'ordering sequence');
    assertPriorSeqRecord(originPriorSeqByRecipient);
    requirePriorSeqsBelow(Object.values(requirePersistedALRecord(originPriorSeqByRecipient, 'origin record')), seq);
    requirePersistedALSafeInteger(carrierPriorSeq, 0, 'carrier prior sequence');
    requirePriorSeqsBelow([carrierPriorSeq], seq);
}

/** Called on values already checked as safe integers. */
function requirePriorSeqsBelow(priorSeqs: readonly PersistedALValue[], seq: PersistedALValue): void {
    if (priorSeqs.some((priorSeq) => typeof priorSeq !== 'number' || typeof seq !== 'number' || priorSeq >= seq)) {
        throw new TypeError('Persisted AL origin prior sequence is not below its copy sequence');
    }
}

function assertProvenanceSections(message: PersistedALRecord): void {
    if (message.actions !== undefined) {
        const section = requirePersistedALRecord(message.actions, 'actions');
        requirePersistedALFields(section, ['corrId', 'replyToMsgId'], []);
        requireOptionalPersistedALNonEmptyString(section.corrId, 'action correlation id');
        requireOptionalPersistedALNonEmptyString(section.replyToMsgId, 'action reply id');
    }
    if (message.audit !== undefined) {
        const section = requirePersistedALRecord(message.audit, 'audit');
        requirePersistedALFields(section, ['createdBy', 'createdTs'], []);
        requireOptionalPersistedALNonEmptyString(section.createdBy, 'audit creator');
        requireOptionalPersistedALSafeInteger(section.createdTs, 0, 'audit creation time');
    }
    if (message.diagnostics !== undefined) {
        const section = requirePersistedALRecord(message.diagnostics, 'diagnostics');
        requirePersistedALFields(section, ['visitedPeerIds'], []);
        requireOptionalPersistedALStringArray(section.visitedPeerIds, 'diagnostic visited peers');
    }
    if (message.proof !== undefined) {
        assertPersistedALProof(message.proof);
        assertProofBindsExpiry(message);
    }
}

/** The origin signs its admitted, expiry-bound message, so a receiver keeps that expiry instead of setting one. */
function assertProofBindsExpiry(message: PersistedALRecord): void {
    const constraints = message.constraints === undefined
        ? undefined
        : requirePersistedALRecord(message.constraints, 'constraints');
    if (constraints?.expiresAtMs === undefined) {
        throw new TypeError('A publication proof binds its message expiry');
    }
}

function assertId(value: PersistedALValue): void {
    const id = requirePersistedALRecord(value, 'id');
    requirePersistedALFields(id, ['v', 'msgId', 'ts', 'senderId', 'sessionId', 'traceId', 'resendsMsgId'], [
        'v',
        'msgId',
        'ts',
        'senderId',
        'traceId'
    ]);
    if (id.v !== AL_MESSAGE_ENVELOPE_VERSION) {
        throw new TypeError('Persisted AL id version is invalid');
    }
    requirePersistedALNonEmptyString(id.msgId, 'id message id');
    requirePersistedALSafeInteger(id.ts, 0, 'id timestamp');
    requirePersistedALNonEmptyString(id.senderId, 'id sender');
    if (isALMessageIdOfAnotherSender(String(id.msgId), String(id.senderId))) {
        throw new TypeError('Persisted AL id names another sender');
    }
    requireOptionalPersistedALNonEmptyString(id.sessionId, 'id session');
    requireOptionalPersistedALNonEmptyString(id.resendsMsgId, 'id resent message');
    if (id.resendsMsgId !== undefined && !isALMessageIdOfSender(String(id.resendsMsgId), String(id.senderId))) {
        throw new TypeError('Persisted AL id resends a message of another sender');
    }
    const traceIssue = decodeALTraceId(id.traceId).left;
    if (traceIssue !== undefined) {
        throw new TypeError(`Persisted AL id trace is invalid: ${traceIssue.message}`);
    }
}

function assertRoute(value: PersistedALValue): void {
    const route = requirePersistedALRecord(value, 'route');
    requirePersistedALFields(route, ['topicId', 'resourceId', 'contextId'], ['topicId', 'resourceId', 'contextId']);
    requirePersistedALNonEmptyString(route.topicId, 'route topic');
    requirePersistedALNonEmptyString(route.resourceId, 'route resource');
    requirePersistedALNonEmptyString(route.contextId, 'route context');
}

function assertPayload(value: PersistedALValue): void {
    const payload = requirePersistedALRecord(value, 'payload');
    requirePersistedALFields(payload, ['typeId', 'contentType', 'resource'], ['typeId', 'resource']);
    requirePersistedALNonEmptyString(payload.typeId, 'payload type');
    requirePersistedALNonEmptyString(payload.resource, 'payload resource');
    if (payload.contentType !== undefined && payload.contentType !== 'application/json') {
        throw new TypeError('Persisted AL payload content type is invalid');
    }
}

function throwPersistedALMessageCorruption(rejection: ALMessageRejection): never {
    throw new TypeError(rejection.message);
}

/** A decoded value is plain JSON: freezing every object and array in it makes the shared decode read-only. */
function freezeDecodedALValue<T>(value: T): T {
    if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const child of Object.values(value)) {
            freezeDecodedALValue(child);
        }
    }
    return value;
}
