import { isALControlTypeId } from '../../al-contracts/al-control-type-ids.ts';
import { AL_DELIVERY_CARRIERS, type ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import { isALGapRenewalRequestNumber } from '../../al-contracts/al-message-resource-limits.ts';
import { decodeALInboundMessageReference } from './al-inbound-canonical-message.ts';
import { toALInboundPendingAdmissionId, toALInboundPendingControlId } from './al-inbound-pending-admission.ts';
import { decodeALInboundSource } from './al-inbound-source-validation.ts';

import { decodeALAcks } from '../../al-contracts/ack-bundle/al-ack-bundle.ts';
import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_BUNDLE_TYPE_ID } from '../../al-contracts/al-control-type-ids.ts';
import { decodeALControlMessage, parseALControlMessage } from '../../al-contracts/al-control.ts';
import {
    decodePersistedALMessageValue,
    type ALMessageRejection
} from '../../al-contracts/al-message-persistence-validation.ts';
import {
    decodePersistedALRecord,
    requirePersistedALFields,
    type PersistedALValue
} from '../../al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import { isALOwnWord } from '../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { fnv1a64, toAppQueueKey } from '../../queuebox/AppQueueIdentity.ts';
import {
    EntityStatus,
    isKeysEqual,
    type Key,
    type ResourceEntry
} from '../../queuebox/ResourceEntry.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';
import { toError } from '../../resilience/to-error.ts';
import { ALAdmissionCorruptionError } from '../al-admission-decoder.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionCarrier,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord,
    decodeALAdmissionSeqRanges,
    decodeALAdmissionString
} from '../al-admission-value-validation.ts';
import { computeALWorkEntry } from '../work/compute-al-work-entry.ts';
import { resolveALWorkEntryDueAtMs, resolveALWorkEntryReadyAt } from '../work/read-al-work-ready-at.ts';
import type { ALInboundDurableEffect, ALInboundGapRenewalEffect } from './al-inbound-admission-store.ts';
import { decodeALDeadlinedMessage } from './al-inbound-message-deadline.ts';

export const AL_INBOUND_WORK_LEASE_MS = 10_000;
/** At most this long an ACK waits at each relay on its way. */
const AL_INBOUND_RTC_ACK_MARK_MS = 25;

/**
 * The batch age at which an inbound batch stops handing a completed delivery's place on: half its lease, so that the
 * claims a batch already holds when it stops have the other half to run in, since a row the batch completed early stays
 * reserved until the batch ends. It bounds when hand-ons stop, not when the batch ends: the claims already held still
 * run, and a batch of its own full page can still outlast the lease.
 */
export const AL_INBOUND_HAND_ON_BATCH_AGE_MS = AL_INBOUND_WORK_LEASE_MS / 2;

/** The work identity of an inbound effect: its parts, each URI-encoded, joined by `:`. */
export function toALInboundEffectId(parts: readonly (number | string)[]): string {
    return parts.map((part) => encodeURIComponent(String(part))).join(':');
}

export interface ALInboundDurableEffectWrite {
    readonly entry: ResourceEntry;
    readonly effectId: string;
    readonly payload: ALInboundDurableEffect;
    /** When the row ends. */
    readonly expireAtTimestamp: number;
    /**
     * Until when the row may hand its copy on: when it ends, but for a session's ordered delivery
     * (`toALSessionDeliveryWork`).
     */
    readonly deliverableUntilMs: number;
    /** Whose runtime claims the row: the carrier the message the effect acts on arrived on. */
    readonly carrier: ALDeliveryCarrier;
    /**
     * Never persisted. True on a `send-control` effect whose ACK or NACK a counted recipient authors about itself: its
     * committer signs it first.
     */
    readonly signsForRecipient: boolean;
}

export interface ALPersistedInboundEffect {
    readonly effectId: string;
    readonly payload: ALInboundDurableEffect;
    readonly entry: ResourceEntry;
    readonly attempts: number;
    readonly retryAtMs: number;
    readonly leaseUntilMs: number | undefined;
    readonly expireAtTimestamp: number;
    readonly deliverableUntilMs: number;
    readonly carrier: ALDeliveryCarrier;
}

export interface ALInboundWorkEntryInput {
    readonly namespace: string;
    readonly effectId: string;
    readonly payload: ALInboundDurableEffect;
    readonly observedAtMs: number;
    readonly expireAtTimestamp: number;
    /**
     * Absent: the row hands its copy on until it ends. A session's ordered delivery row outlives it
     * (`toALSessionDeliveryWork`).
     */
    readonly deliverableUntilMs?: number;
    readonly carrier: ALDeliveryCarrier;
    /** True for a counted recipient's own ACK or NACK, which its committer signs first. */
    readonly signsForRecipient: boolean;
}

/** The QueueBox type is the claim partition: each carrier's runtime reserves only its own type. */
export function toALInboundWorkType(namespace: string, carrier: ALDeliveryCarrier): string {
    return `AL_INBOUND:${carrier}:${fnv1a64(namespace)}`;
}

export function toALInboundWorkKey(namespace: string, effectId: string): Key {
    return toAppQueueKey({
        topicId: 'AL_INBOUND',
        resourceId: encodeURIComponent(namespace),
        contextId: encodeURIComponent(effectId)
    });
}

/**
 * An RTC ACK other than a leaf's own `delivered` waits for the next mark of the clock, so all that one stretch made leave in one round,
 * and those of one message to one neighbour in one frame (`al-ack-bundle.ts`). Every other work is ready at once.
 */
function computeALInboundReadyAtMs({ payload, carrier, observedAtMs }: ALInboundWorkEntryInput): number {
    return carrier === 'rtc' && payload.kind === 'send-control' && isALRelayAck(payload.msg)
        ? Math.ceil(observedAtMs / AL_INBOUND_RTC_ACK_MARK_MS) * AL_INBOUND_RTC_ACK_MARK_MS
        : observedAtMs;
}

/** Any ACK but a leaf's own `delivered`, which has nobody below it whose ACK could come along. */
function isALRelayAck(msg: ALMessage): boolean {
    if (msg.payload.typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID) {
        return true;
    }
    const control = parseALControlMessage(msg);
    return control?.type === 'ack' && !(control.payload.status === 'delivered' && isALOwnWord(control.payload));
}

/** Completes the encoded QueueBox value before admission enters its conditional write. */
export function computeALInboundWorkEntry(input: ALInboundWorkEntryInput): ALInboundDurableEffectWrite {
    return {
        effectId: input.effectId,
        payload: input.payload,
        expireAtTimestamp: input.expireAtTimestamp,
        deliverableUntilMs: input.deliverableUntilMs ?? input.expireAtTimestamp,
        carrier: input.carrier,
        signsForRecipient: input.signsForRecipient,
        entry: computeALWorkEntry({
            key: toALInboundWorkKey(input.namespace, input.effectId),
            typeId: toALInboundWorkType(input.namespace, input.carrier),
            resource: JSON.stringify({
                namespace: input.namespace,
                effectId: input.effectId,
                payload: input.payload,
                ...(input.deliverableUntilMs === undefined ? {} : { deliverableUntilMs: input.deliverableUntilMs })
            }),
            observedAtMs: input.observedAtMs,
            readyAtMs: computeALInboundReadyAtMs(input),
            expireAtTimestamp: input.expireAtTimestamp
        })
    };
}

/** The same work with `payload` in its place, its entry recomputed as first observed: when it was first due. */
export function toALInboundWorkEntryWithPayload(
    write: ALInboundDurableEffectWrite,
    namespace: string,
    payload: ALInboundDurableEffect
): ALInboundDurableEffectWrite {
    return computeALInboundWorkEntry({
        namespace,
        effectId: write.effectId,
        payload,
        observedAtMs: resolveALWorkEntryDueAtMs(write.entry),
        expireAtTimestamp: write.expireAtTimestamp,
        ...(write.deliverableUntilMs === write.expireAtTimestamp
            ? {}
            : { deliverableUntilMs: write.deliverableUntilMs }),
        carrier: write.carrier,
        signsForRecipient: false
    });
}

/**
 * A session's ordered delivery row, kept one claim (`AL_INBOUND_WORK_LEASE_MS`) past the end it was computed with,
 * which stays its deliverable end: a claim made before that end keeps the row as long as the claim lasts, as AppInbox
 * rows outlive their reservation (ruled 2026-12-18: "exactly like in Appinbox", "Let's do keep rows 10 seconds
 * longer").
 */
export function toALSessionDeliveryWork(
    write: ALInboundDurableEffectWrite,
    namespace: string
): ALInboundDurableEffectWrite {
    return computeALInboundWorkEntry({
        namespace,
        effectId: write.effectId,
        payload: write.payload,
        observedAtMs: resolveALWorkEntryDueAtMs(write.entry),
        expireAtTimestamp: write.deliverableUntilMs + AL_INBOUND_WORK_LEASE_MS,
        deliverableUntilMs: write.deliverableUntilMs,
        carrier: write.carrier,
        signsForRecipient: write.signsForRecipient
    });
}

export function decodeALInboundWorkEntry(entry: ResourceEntry, namespace: string): ALPersistedInboundEffect {
    try {
        const stored = decodePersistedALRecord(entry.resource, 'inbound work');
        const required = ['namespace', 'effectId', 'payload'];
        requirePersistedALFields(stored, [...required, 'deliverableUntilMs'], required);
        const effectId = decodeALAdmissionString(stored.effectId);
        if (stored.namespace !== namespace || effectId.length === 0) {
            throw new TypeError('Inbound work identity differs from its admission scope');
        }
        const carrier = decodeALInboundWorkCarrier(entry, namespace);
        if (!isKeysEqual(entry.key, toALInboundWorkKey(namespace, effectId))) {
            throw new TypeError('Inbound work identity differs from its queue slot');
        }
        const payload = decodeInboundDurableEffect(stored.payload);
        if (
            payload.kind === 'admit-message' && (
                effectId !== toALInboundPendingAdmissionId(payload.msg) ||
                payload.msg.constraints?.expiresAtMs !== entry.audit.expiryTs.epochMilliseconds
            )
        ) {
            throw new TypeError('Pending inbound admission identity or deadline differs from its queue observation');
        }
        if (
            payload.kind === 'admit-control' &&
            (effectId !== toALInboundPendingControlId(payload.msg) || payload.carrier !== carrier)
        ) {
            throw new TypeError('Pending inbound control identity or carrier differs from its queue observation');
        }
        return {
            effectId,
            payload,
            entry,
            attempts: entry.dequeueAudit.attempts,
            retryAtMs: resolveALWorkEntryDueAtMs(entry),
            expireAtTimestamp: Number(entry.audit.expiryTs.epochMilliseconds),
            deliverableUntilMs: stored.deliverableUntilMs === undefined
                ? Number(entry.audit.expiryTs.epochMilliseconds)
                : decodeALAdmissionNumber(stored.deliverableUntilMs),
            leaseUntilMs: entry.status === EntityStatus.RESERVED
                ? resolveALWorkEntryReadyAt(entry, AL_INBOUND_WORK_LEASE_MS)
                : undefined,
            carrier
        };
    }
    catch (error) {
        throw new ALAdmissionCorruptionError(JSON.stringify(entry.key), toError(error));
    }
}

/** The port reserves its own carrier's type alone, so a claim of the other carrier means that contract broke. */
export function assertALInboundWorkCarrier(effect: ALPersistedInboundEffect, carrier: ALDeliveryCarrier): void {
    if (effect.carrier !== carrier) {
        throw new TypeError(`Inbound ${effect.carrier} work reached the ${carrier} runtime's claim`);
    }
}

/** Both carriers' rows share one store and one key space; only the type says whose runtime claims one. */
function decodeALInboundWorkCarrier(entry: ResourceEntry, namespace: string): ALDeliveryCarrier {
    const carrier = AL_DELIVERY_CARRIERS.find((candidate) =>
        entry.typeId === toALInboundWorkType(namespace, candidate)
    );
    if (carrier === undefined) {
        throw new TypeError('Inbound work type names no carrier of its admission scope');
    }
    return carrier;
}

/** A control a row holds: one message, or a bundle of ACKs. */
function decodeALStoredControl(value: PersistedALValue): ALMessage {
    const msg = decodePersistedALMessageValue(value);
    const rejection = msg.payload.typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID
        ? decodeALAcks(msg).left
        : decodeALControlMessage(msg).left;
    if (rejection) {
        throw new TypeError(rejection.message);
    }
    return msg;
}

function decodeInboundDurableEffect(value: PersistedALValue): ALInboundDurableEffect {
    const effect = decodeALAdmissionRecord(value, ['kind'], [
        'msg',
        'message',
        'retryPeerIds',
        'fromPeerId',
        'trackKey',
        'seq',
        'source',
        'carrier',
        'expiresAtMs',
        'range',
        'requestNumber',
        'toPeerId',
        'traceId',
        'signsForRecipient',
        'heldStart'
    ]);
    switch (effect.kind) {
        case 'admit-message': {
            decodeALAdmissionRecord(effect, ['kind', 'msg', 'source']);
            const msg = decodePersistedALMessageValue(effect.msg);
            if (msg.payload.typeId.startsWith('al.control.') || isALControlTypeId(msg.payload.typeId)) {
                throw new TypeError('Pending inbound admission cannot own a control message');
            }
            return {
                kind: effect.kind,
                msg: decodeALDeadlinedMessage(msg),
                source: decodeALInboundSource(effect.source)
            };
        }
        case 'dispatch-local': {
            decodeALAdmissionRecord(effect, ['kind', 'message']);
            return { kind: effect.kind, message: decodeALInboundMessageReference(effect.message) };
        }
        case 'admit-control': {
            decodeALAdmissionRecord(effect, ['kind', 'msg', 'carrier', 'expiresAtMs']);
            const msg = decodeALStoredControl(effect.msg);
            return {
                kind: effect.kind,
                msg,
                carrier: decodeALAdmissionCarrier(effect.carrier),
                expiresAtMs: decodeALAdmissionNumber(effect.expiresAtMs)
            };
        }
        case 'send-control': {
            decodeALAdmissionRecord(effect, ['kind', 'msg']);
            const msg = decodeALStoredControl(effect.msg);
            return { kind: effect.kind, msg };
        }
        case 'forward-message': {
            decodeALAdmissionRecord(effect, ['kind', 'message', 'fromPeerId'], ['retryPeerIds']);
            return {
                kind: effect.kind,
                message: decodeALInboundMessageReference(effect.message),
                fromPeerId: decodeALAdmissionString(effect.fromPeerId),
                ...(effect.retryPeerIds === undefined
                    ? {}
                    : { retryPeerIds: decodeALAdmissionArray(effect.retryPeerIds, decodeALAdmissionString) })
            };
        }
        case 'release-buffered':
            decodeALAdmissionRecord(effect, ['kind', 'trackKey', 'seq']);
            return {
                kind: effect.kind,
                trackKey: decodeALAdmissionString(effect.trackKey),
                seq: decodeALAdmissionNumber(effect.seq)
            };
        case 'renew-gap':
            return decodeALInboundGapRenewalEffect(effect);
        default:
            throw new TypeError('Persisted inbound effect payload kind is invalid');
    }
}

function decodeALInboundGapRenewalEffect(
    value: PersistedALValue
): ALInboundGapRenewalEffect {
    const effect = decodeALAdmissionRecord(value, [
        'kind',
        'trackKey',
        'range',
        'requestNumber',
        'toPeerId',
        'message',
        'traceId',
        'signsForRecipient',
        'heldStart'
    ]);
    const [range] = decodeALAdmissionSeqRanges([effect.range]);
    if (
        range === undefined || typeof effect.signsForRecipient !== 'boolean' || typeof effect.heldStart !== 'boolean' ||
        !isALGapRenewalRequestNumber(effect.requestNumber)
    ) {
        throw new TypeError(
            'Persisted gap renewal names no range, no signing rule, no held start or no renewal number'
        );
    }
    return {
        kind: 'renew-gap',
        trackKey: decodeALAdmissionString(effect.trackKey),
        range,
        requestNumber: effect.requestNumber,
        toPeerId: decodeALAdmissionString(effect.toPeerId),
        message: decodeALInboundMessageReference(effect.message),
        traceId: decodeALAdmissionString(effect.traceId),
        signsForRecipient: effect.signsForRecipient,
        heldStart: effect.heldStart
    };
}

export function validateALInboundWorkWrites(
    effects: readonly ALInboundDurableEffectWrite[],
    namespace: string
): Either<ALMessageRejection, readonly ALInboundDurableEffectWrite[]> {
    const effectIds = new Set<string>();
    for (const effect of effects) {
        if (effectIds.has(effect.effectId) || !Number.isSafeInteger(effect.expireAtTimestamp)) {
            return Either.ofLeft({
                code: 'malformed',
                message: 'Inbound admission candidate has invalid durable effect ownership'
            });
        }
        try {
            const stored = decodeALInboundWorkEntry(effect.entry, namespace);
            if (
                stored.effectId !== effect.effectId || stored.carrier !== effect.carrier ||
                !jsonEquals(stored.payload, effect.payload) ||
                stored.expireAtTimestamp !== effect.expireAtTimestamp || effect.entry.status !== EntityStatus.NEW ||
                effect.entry.dequeueAudit.attempts !== 0 || effect.entry.dequeueAudit.startTs !== undefined ||
                effect.entry.dequeueAudit.endTs !== undefined
            ) {
                return Either.ofLeft({
                    code: 'malformed',
                    message: 'Inbound admission work differs from its computed value'
                });
            }
        }
        catch {
            return Either.ofLeft({
                code: 'malformed',
                message: 'Inbound admission work is malformed or outside its namespace'
            });
        }
        effectIds.add(effect.effectId);
    }
    return Either.ofRight(effects);
}
