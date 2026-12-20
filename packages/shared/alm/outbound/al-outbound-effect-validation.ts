import type { ALMessage } from '../../al-contracts/al-contract.ts';
import {
    decodePersistedALMessageValue
} from '../../al-contracts/al-message-persistence-validation.ts';
import {
    requireOptionalPersistedALNonEmptyString,
    requireOptionalPersistedALSafeInteger,
    requireOptionalPersistedALStringArray,
    requirePersistedALNonEmptyString
} from '../../al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import { resolveALMessageExpireAtMs } from '../../al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionSeqRanges,
    decodeALAdmissionString
} from '../al-admission-value-validation.ts';
import { toALMessageWithoutTransport } from '../delivery/to-al-message-without-transport.ts';
import type {
    ALOutboundDurableEffect,
    ALOutboundPreparedMessageDecoder,
    ALOutboundRepairHint
} from './admission/al-outbound-admission-store.ts';
import { decodeALOutboundCapturedPolicy } from './admission/al-outbound-admission-validation.ts';
import { decodeALOutboundSentPositionRecord } from './admission/decode-al-outbound-track-position-row.ts';
import { decodeALOutboundMessageReference } from './al-outbound-canonical-message.ts';
import {
    toALOutboundPendingAdmissionId,
    toALOutboundPendingControlId,
    type ALOutboundPendingAdmission
} from './al-outbound-pending-admission.ts';
import {
    decodeALOutboundSendAttemptIdentity,
    hasALOutboundAttemptSend,
    toALOutboundEffectId,
    toALOutboundEndMessageEffectId,
    type ALOutboundMessageSendAttempt
} from './to-al-outbound-effect-id.ts';
import { toALOutboundPreparedFingerprint } from './to-al-outbound-prepared-fingerprint.ts';
import { validateALOutboundPlannedServedRecipients } from './validate-al-outbound-dispatch.ts';

export interface ALOutboundPreparedRead<TPrepared> {
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
    readonly message: ALMessage | undefined;
}

/** A persisted send row's identity beside what its payload claims; the row's own index is read from the identity. */
interface RequireALOutboundSendEffectIdentityInput extends ALOutboundMessageSendAttempt {
    readonly effectId: string;
    readonly preparedFingerprint: string;
}

export function decodeALOutboundPreparedMessage(value: unknown, msg: ALMessage): ALMessage {
    const prepared = decodePersistedALMessageValue(value);
    if (!isPreparedTransportCopy(prepared, msg)) {
        throw new TypeError('Persisted AL prepared message does not match its outbound message');
    }
    return prepared;
}

function isPreparedTransportCopy(prepared: ALMessage, source: ALMessage): boolean {
    if (!jsonEquals(toALMessageWithoutTransport(prepared), toALMessageWithoutTransport(source))) {
        return false;
    }
    if (prepared.forwarding?.fanoutLimit !== source.forwarding?.fanoutLimit) {
        return false;
    }
    if (
        source.forwarding?.overlayId !== undefined &&
        prepared.forwarding?.overlayId !== source.forwarding.overlayId
    ) {
        return false;
    }
    if (prepared.constraints?.expiresAtMs !== source.constraints?.expiresAtMs) {
        return false;
    }
    const sourceTtl = source.constraints?.ttlHops;
    const preparedTtl = prepared.constraints?.ttlHops;
    if (preparedTtl !== sourceTtl && (sourceTtl === undefined || preparedTtl !== sourceTtl - 1)) {
        return false;
    }
    const sourceVisited = source.diagnostics?.visitedPeerIds ?? [];
    const preparedVisited = prepared.diagnostics?.visitedPeerIds ?? [];
    return sourceVisited.every((peerId, index) => preparedVisited[index] === peerId);
}

export function decodeALOutboundEffectPayload<TPrepared>(
    value: unknown,
    effectId: string,
    preparedRead: ALOutboundPreparedRead<TPrepared>
): ALOutboundDurableEffect<TPrepared> {
    const payload = decodeALAdmissionRecord(value, ['kind'], [
        'message',
        'prepared',
        'preparedFingerprint',
        'attemptIdentity',
        'phase',
        'sentPositions',
        'servedRecipientPeerIds',
        'receiptless',
        'entry',
        'replaceExisting',
        'msgId',
        'request',
        'reason',
        'policy',
        'preparedMessages',
        'msg',
        'source',
        'expiresAtMs',
        'endedReason',
        'admissionEffectId'
    ]);
    switch (payload.kind) {
        case 'admit-control':
            return decodeALOutboundPendingControl(value, effectId);
        case 'admit-message':
            return decodeALOutboundPendingAdmission(value, effectId, preparedRead);
        case 'send-prepared':
            return decodeALOutboundSendEffect(value, effectId, preparedRead);
        case 'ack-timeout':
            decodeALAdmissionRecord(value, ['kind', 'msgId']);
            requirePersistedALNonEmptyString(payload.msgId, 'acknowledgement timeout message id');
            return value as Extract<ALOutboundDurableEffect<TPrepared>, { kind: 'ack-timeout'; }>;
        case 'first-hop-timeout':
            decodeALAdmissionRecord(value, ['kind', 'msgId']);
            requirePersistedALNonEmptyString(payload.msgId, 'first-hop timeout message id');
            return value as Extract<ALOutboundDurableEffect<TPrepared>, { kind: 'first-hop-timeout'; }>;
        case 'repair-hint':
            decodeALAdmissionRecord(value, ['kind', 'msgId', 'request']);
            requirePersistedALNonEmptyString(payload.msgId, 'repair hint message id');
            return {
                kind: 'repair-hint',
                msgId: payload.msgId as string,
                request: decodeALOutboundRepairHint(payload.request)
            };
        case 'nack-retry':
            decodeALAdmissionRecord(value, ['kind', 'msgId', 'reason']);
            requirePersistedALNonEmptyString(payload.msgId, 'negative acknowledgement retry message id');
            const msgId = payload.msgId as string;
            if (payload.reason !== 'not-yet-in-sync') {
                throw new TypeError('Persisted AL negative acknowledgement retry reason is invalid');
            }
            requireALOutboundNotYetInSyncRetryEffectIdentity(effectId, msgId);
            return value as Extract<ALOutboundDurableEffect<TPrepared>, { kind: 'nack-retry'; }>;
        case 'end-message':
            return decodeALOutboundEndMessage(value, effectId);
        default:
            throw new TypeError('Persisted AL outbound effect kind is invalid');
    }
}

function decodeALOutboundEndMessage(
    value: unknown,
    effectId: string
): Extract<ALOutboundDurableEffect<never>, { kind: 'end-message'; }> {
    const end = decodeALAdmissionRecord(value, ['kind', 'msgId', 'endedReason', 'admissionEffectId']);
    requirePersistedALNonEmptyString(end.msgId, 'message end message id');
    if (end.endedReason !== 'cancelled' && end.endedReason !== 'handed-over') {
        throw new TypeError('Persisted AL message end reason is invalid');
    }
    if (effectId !== toALOutboundEndMessageEffectId(end.msgId as string)) {
        throw new TypeError('Persisted AL message end identity does not match its message');
    }
    if (
        end.admissionEffectId !== null &&
        !(typeof end.admissionEffectId === 'string' &&
            end.admissionEffectId.startsWith(`${toALOutboundEffectId(['admit-message'])}:`))
    ) {
        throw new TypeError('Persisted AL message end admission is invalid');
    }
    return value as Extract<ALOutboundDurableEffect<never>, { kind: 'end-message'; }>;
}

function decodeALOutboundPendingControl(
    value: unknown,
    effectId: string
): Extract<ALOutboundDurableEffect<never>, { kind: 'admit-control'; }> {
    const pending = decodeALAdmissionRecord(value, ['kind', 'msg', 'source', 'expiresAtMs']);
    const msg = decodePersistedALMessageValue(pending.msg);
    const expiresAtMs = decodeALAdmissionNumber(pending.expiresAtMs);
    if (effectId !== toALOutboundPendingControlId(msg)) {
        throw new TypeError('Pending outbound control identity differs from its queue observation');
    }
    if (pending.source !== 'trusted-server' && pending.source !== 'peer') {
        throw new TypeError('Pending outbound control source is invalid');
    }
    return { kind: 'admit-control', msg, source: pending.source, expiresAtMs };
}

function decodeALOutboundPendingAdmission<TPrepared>(
    value: unknown,
    effectId: string,
    read: ALOutboundPreparedRead<TPrepared>
): ALOutboundPendingAdmission<TPrepared> {
    const pending = decodeALAdmissionRecord(value, [
        'kind',
        'message',
        'policy',
        'preparedMessages',
        'servedRecipientPeerIds'
    ]);
    const message = decodeALOutboundMessageReference(pending.message);
    const canonical = read.message;
    if (
        !canonical || canonical.id.msgId !== message.msgId || canonical.id.senderId !== message.senderId ||
        resolveALMessageExpireAtMs(canonical) !== message.expiresAtMs ||
        effectId !== toALOutboundPendingAdmissionId(message)
    ) {
        throw new TypeError('Pending admission requires its exact canonical message');
    }
    const preparedMessages = decodeALAdmissionArray(
        pending.preparedMessages,
        (prepared) => read.decodePrepared(prepared, canonical, message.key)
    );
    return {
        kind: 'admit-message',
        message,
        policy: decodeALOutboundCapturedPolicy(pending.policy),
        preparedMessages,
        servedRecipientPeerIds: decodeALOutboundPendingServedRecipientPeerIds(
            pending.servedRecipientPeerIds,
            preparedMessages
        )
    };
}

/** The recipients each copy of a pending admission serves, as its plan stated them: one set per copy, or none. */
function decodeALOutboundPendingServedRecipientPeerIds<TPrepared>(
    value: unknown,
    preparedMessages: readonly TPrepared[]
): readonly (readonly string[])[] | null {
    const servedRecipientPeerIds = value === null
        ? null
        : decodeALAdmissionArray(value, decodeALOutboundServedRecipientPeerIds);
    const [rejection] = validateALOutboundPlannedServedRecipients({
        preparedMessages,
        servedRecipientPeerIds: servedRecipientPeerIds ?? undefined
    });
    if (rejection) {
        throw new TypeError(rejection.message);
    }
    return servedRecipientPeerIds;
}

function decodeALOutboundSendEffect<TPrepared>(
    value: unknown,
    effectId: string,
    preparedRead: ALOutboundPreparedRead<TPrepared>
): Extract<ALOutboundDurableEffect<TPrepared>, { kind: 'send-prepared'; }> {
    const payload = decodeALAdmissionRecord(value, [
        'kind',
        'message',
        'prepared',
        'preparedFingerprint',
        'attemptIdentity',
        'phase',
        'servedRecipientPeerIds'
    ], ['sentPositions', 'receiptless']);
    if (payload.receiptless !== undefined && payload.receiptless !== true) {
        throw new TypeError('Persisted AL receiptless send marker must be true');
    }
    const message = decodeALOutboundMessageReference(payload.message);
    const sentPositions = decodeALOutboundSentPositionRecord(payload.sentPositions);
    const msg = preparedRead.message;
    if (
        !msg || msg.id.msgId !== message.msgId || msg.id.senderId !== message.senderId ||
        resolveALMessageExpireAtMs(msg) !== message.expiresAtMs
    ) {
        throw new TypeError('Prepared attempt requires its exact canonical message');
    }
    const attempt = decodeALOutboundSendAttemptIdentity(payload, 'outbound send');
    requirePersistedALNonEmptyString(payload.preparedFingerprint, 'prepared message fingerprint');
    if (payload.preparedFingerprint !== toALOutboundPreparedFingerprint(payload.prepared)) {
        throw new TypeError('Persisted AL prepared message fingerprint does not match its payload');
    }
    requireALOutboundSendEffectIdentity({
        effectId,
        msgId: msg.id.msgId,
        ...attempt,
        preparedFingerprint: payload.preparedFingerprint
    });
    return {
        kind: 'send-prepared',
        message,
        prepared: preparedRead.decodePrepared(payload.prepared, msg, message.key),
        preparedFingerprint: payload.preparedFingerprint,
        ...attempt,
        sentPositions,
        servedRecipientPeerIds: payload.servedRecipientPeerIds === null
            ? null
            : decodeALOutboundServedRecipientPeerIds(payload.servedRecipientPeerIds),
        ...(payload.receiptless === true ? { receiptless: true } : {})
    };
}

/** The recipients a send serves: at most the collection bound, each once. */
function decodeALOutboundServedRecipientPeerIds(value: unknown): readonly string[] {
    const peerIds = decodeALAdmissionArray(value, decodeALAdmissionString);
    if (new Set(peerIds).size !== peerIds.length) {
        throw new TypeError('Stored served recipients contain duplicates');
    }
    return peerIds;
}

function requireALOutboundNotYetInSyncRetryEffectIdentity(
    effectId: string,
    msgId: string
): void {
    const prefix = `${toALOutboundEffectId(['nack-retry', msgId, 'not-yet-in-sync'])}:`;
    if (!effectId.startsWith(prefix)) {
        throw new TypeError('Persisted AL negative acknowledgement retry identity is invalid');
    }
    const encodedAttempt = effectId.slice(prefix.length);
    const attempt = Number(encodedAttempt);
    if (
        !Number.isSafeInteger(attempt) ||
        attempt < 1 ||
        String(attempt) !== encodedAttempt ||
        effectId !== toALOutboundEffectId(['nack-retry', msgId, 'not-yet-in-sync', attempt])
    ) {
        throw new TypeError('Persisted AL negative acknowledgement retry identity is invalid');
    }
}

function requireALOutboundSendEffectIdentity(
    input: RequireALOutboundSendEffectIdentityInput
): void {
    const { effectId, preparedFingerprint, ...attempt } = input;
    // Every part of an effect id is encoded, so past the attempt's four parts come the copy's place and fingerprint.
    const [encodedIndex, encodedFingerprint, ...rest] = effectId.split(':').slice(4);
    if (
        !hasALOutboundAttemptSend([effectId], attempt) ||
        encodedFingerprint !== encodeURIComponent(preparedFingerprint) || rest.length > 0
    ) {
        throw new TypeError('Persisted AL prepared message fingerprint does not match its effect identity');
    }
    const index = Number(encodedIndex);
    if (!Number.isSafeInteger(index) || index < 0 || String(index) !== encodedIndex) {
        throw new TypeError('Persisted AL outbound send effect identity is invalid');
    }
}

function decodeALOutboundRepairHint(value: unknown): ALOutboundRepairHint {
    const request = decodeALAdmissionRecord(value, ['trigger', 'failedPeerIds', 'missingRanges'], [
        'requestedByPeerId',
        'logicalRecipientPeerId',
        'orderingTrackKey',
        'gapRequestNumber'
    ]);
    if (request.trigger !== 'ack-timeout' && request.trigger !== 'nack' && request.trigger !== 'repair') {
        throw new TypeError('Persisted AL repair trigger is invalid');
    }
    const missingRanges = decodeALAdmissionSeqRanges(request.missingRanges);
    if ((missingRanges.length > 0) !== (request.gapRequestNumber !== undefined)) {
        throw new TypeError(
            'Persisted AL repair gap request number is required on a hint that names a missing range and refused on any other'
        );
    }
    requireOptionalPersistedALSafeInteger(request.gapRequestNumber, 1, 'repair gap request number');
    requireOptionalPersistedALNonEmptyString(request.requestedByPeerId, 'repair requester');
    requireOptionalPersistedALNonEmptyString(request.logicalRecipientPeerId, 'repair recipient');
    requireOptionalPersistedALNonEmptyString(request.orderingTrackKey, 'repair ordering track');
    if (request.failedPeerIds === undefined) {
        throw new TypeError('Persisted AL repair peer or sequence array is missing');
    }
    requireOptionalPersistedALStringArray(request.failedPeerIds, 'failed repair peers');
    return value as ALOutboundRepairHint;
}
