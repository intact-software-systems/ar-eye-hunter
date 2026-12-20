import type { ALNackReason } from '@shared/al-contracts/al-control.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationStageLimit } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALDeliveryFailure, ALDeliveryReceiptRefusal } from '@shared/alm/delivery/al-delivery-failure.ts';
import type {
    ALDeliveryDurabilityDowngrade,
    ALDeliveryRefusalReason,
    ALDeliveryRelayRejection,
    ALDeliverySkippedReason,
    ALDeliveryUnroutableReason
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOrderedTrackRateLimit } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALStorageUnavailableCause } from '@shared/alm/storage/al-storage-unavailable.ts';
import type { ALVolatileSessionLimit } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { RallarBlackBoxTestRecord } from '../rallar-black-box-test-contracts.ts';
import { decodeAlmRuntimeRecord } from './decode-alm-runtime-record.ts';

type AlmFailureDecoder = (failure: RallarBlackBoxTestRecord) => Either<string, ALDeliveryFailure>;

type AlmFailedAttemptOutcome = Extract<ALDeliveryFailure, Readonly<{ kind: 'attempt-failed'; }>>['outcome'];

/** Keyed by every value, so a new reason, outcome or NACK reason fails to compile here instead of decoding as invalid. */
const ALM_REFUSAL_REASONS: Readonly<Record<ALDeliveryRefusalReason, true>> = {
    unauthorized: true,
    malformed: true,
    oversized: true,
    unsupported: true,
    capacity: true,
    'no-leader': true,
    congested: true,
    'no-publish-grant': true
};

export function isAlmRefusalReason(value: string): value is ALDeliveryRefusalReason {
    return Object.hasOwn(ALM_REFUSAL_REASONS, value);
}

const ALM_CAPACITY_LIMIT_NAMES: Readonly<
    Record<ALVolatileSessionLimit | ALPublicationStageLimit | ALOrderedTrackRateLimit, true>
> = {
    admissions: true,
    bytes: true,
    age: true,
    tracks: true,
    streams: true,
    'staged-values': true,
    'staged-bytes': true,
    'ordered-track-rate': true,
    'room-tracks': true
};

const ALM_SKIPPED_REASONS: Readonly<Record<ALDeliverySkippedReason, true>> = {
    disposed: true,
    'repair-exhausted': true,
    'pending-terminated': true,
    'planner-drop': true,
    'message-ended': true
};

const ALM_UNROUTABLE_REASONS: Readonly<Record<ALDeliveryUnroutableReason, true>> = {
    'no-route': true,
    'rate-limited': true,
    'circuit-open': true
};

const ALM_FAILED_ATTEMPT_OUTCOMES: Readonly<Record<AlmFailedAttemptOutcome, true>> = {
    failed: true,
    'no-targets': true
};

const ALM_STORAGE_UNAVAILABLE_CAUSES: Readonly<Record<ALStorageUnavailableCause, true>> = {
    missing: true,
    'open-failed': true,
    quota: true,
    closed: true,
    evicted: true,
    'transaction-failed': true,
    'checkpoint-lag': true,
    superseded: true
};

const ALM_DURABILITY_ALGOS: Readonly<Record<ALDurabilityAlgo, true>> = {
    volatile: true,
    'local-checkpoint': true,
    'local-outbox': true,
    'local-inbox': true
};

const ALM_NACK_REASONS: Readonly<Record<ALNackReason, true>> = {
    duplicate: true,
    gap: true,
    'resync-required': true,
    expired: true,
    unauthorized: true,
    'no-route': true,
    overloaded: true,
    stale: true,
    'not-yet-in-sync': true,
    'membership-fenced': true,
    'no-leader': true,
    'held-by-other': true,
    unsupported: true,
    'no-publish-grant': true,
    'not-subscribed': true,
    'before-entry': true,
    'identity-conflict': true
};

/** Keyed by every failure kind, so a new kind fails to compile here instead of decoding as invalid. */
const ALM_FAILURE_DECODERS: Readonly<Record<ALDeliveryFailure['kind'], AlmFailureDecoder>> = {
    refused: decodeAlmRefusedFailure,
    'relay-rejected': (failure) =>
        decodeAlmRelayRejection(failure.rejection, 'failure.rejection')
            .mapRight((rejection): ALDeliveryFailure => ({ kind: 'relay-rejected', rejection })),
    'admission-failed': () => Either.ofRight<string, ALDeliveryFailure>({ kind: 'admission-failed' }),
    'storage-unavailable': (failure) =>
        decodeAlmFailureKey(ALM_STORAGE_UNAVAILABLE_CAUSES, failure.cause, 'cause')
            .mapRight((cause): ALDeliveryFailure => ({ kind: 'storage-unavailable', cause })),
    skipped: (failure) =>
        decodeAlmFailureKey(ALM_SKIPPED_REASONS, failure.reason, 'reason')
            .mapRight((reason): ALDeliveryFailure => ({ kind: 'skipped', reason })),
    unroutable: (failure) =>
        decodeAlmFailureKey(ALM_UNROUTABLE_REASONS, failure.reason, 'reason')
            .mapRight((reason): ALDeliveryFailure => ({ kind: 'unroutable', reason })),
    'attempt-failed': (failure) =>
        decodeAlmFailureKey(ALM_FAILED_ATTEMPT_OUTCOMES, failure.outcome, 'outcome')
            .mapRight((outcome): ALDeliveryFailure => ({ kind: 'attempt-failed', outcome })),
    'receipt-exhausted': decodeAlmReceiptExhaustedFailure,
    expired: () => Either.ofRight<string, ALDeliveryFailure>({ kind: 'expired' })
};

/** The failure the page stated, or the path of the field under the observation that it could not read. */
export function decodeAlmDeliveryFailure(value: unknown): Either<string, ALDeliveryFailure> {
    const failure = decodeAlmRuntimeRecord(value);
    const kind = failure.kind;
    return typeof kind === 'string' && Object.hasOwn(ALM_FAILURE_DECODERS, kind)
        ? ALM_FAILURE_DECODERS[kind as ALDeliveryFailure['kind']](failure)
        : Either.ofLeft('failure.kind');
}

/**
 * A trusted server relay is never named, so an id on one is refused. A trusted server refuses with `resync-required`
 * after admission, `unauthorized`, `no-leader`, `held-by-other` or `unsupported` before it, `no-publish-grant` at
 * socket admission or `route`, or `membership-fenced`;
 * a peer relay with `resync-required` or `membership-fenced`.
 */
export function decodeAlmRelayRejection(
    value: unknown,
    field: string
): Either<string, ALDeliveryRelayRejection> {
    const rejection = decodeAlmRuntimeRecord(value);
    if (
        (rejection.reason === 'resync-required' || rejection.reason === 'unauthorized' ||
            rejection.reason === 'membership-fenced' || rejection.reason === 'no-leader' ||
            rejection.reason === 'held-by-other' || rejection.reason === 'unsupported' ||
            rejection.reason === 'no-publish-grant') &&
        rejection.relay === 'trusted-server' && rejection.peerId === undefined
    ) {
        return Either.ofRight<string, ALDeliveryRelayRejection>({
            relay: 'trusted-server',
            reason: rejection.reason
        });
    }
    if (
        (rejection.reason === 'resync-required' || rejection.reason === 'membership-fenced') &&
        rejection.relay === 'peer' && typeof rejection.peerId === 'string'
    ) {
        return Either.ofRight<string, ALDeliveryRelayRejection>({
            relay: 'peer',
            peerId: rejection.peerId,
            reason: rejection.reason
        });
    }
    return Either.ofLeft(field);
}

/** Only a `capacity` refusal may name the volatile bound (D179) or the stage limit (D477) it passed. */
function decodeAlmRefusedFailure(failure: RallarBlackBoxTestRecord): Either<string, ALDeliveryFailure> {
    const reason = decodeAlmFailureKey(ALM_REFUSAL_REASONS, failure.reason, 'reason');
    if (reason.left !== undefined || failure.limit === undefined) {
        return reason.mapRight((decoded): ALDeliveryFailure => ({ kind: 'refused', reason: decoded }));
    }
    if (reason.right !== 'capacity') {
        return Either.ofLeft('failure.limit');
    }
    return decodeAlmFailureKey(ALM_CAPACITY_LIMIT_NAMES, failure.limit, 'limit')
        .mapRight((limit): ALDeliveryFailure => ({ kind: 'refused', reason: 'capacity', limit }));
}

function decodeAlmReceiptExhaustedFailure(
    failure: RallarBlackBoxTestRecord
): Either<string, ALDeliveryFailure> {
    if (failure.cause === 'budget') {
        return Either.ofRight<string, ALDeliveryFailure>({
            kind: 'receipt-exhausted',
            cause: 'budget'
        });
    }
    if (failure.cause !== 'hop-refused') {
        return Either.ofLeft('failure.cause');
    }
    const refusals = Array.isArray(failure.refusals) && failure.refusals.length > 0
        ? failure.refusals.map(decodeAlmReceiptRefusal)
        : [Either.ofLeft<string, ALDeliveryReceiptRefusal>('failure.refusals')];
    const invalid = refusals.find((refusal) => refusal.left !== undefined);
    return invalid !== undefined
        ? Either.ofLeft(invalid.left!)
        : Either.ofRight({
            kind: 'receipt-exhausted',
            cause: 'hop-refused',
            refusals: refusals.map((refusal) => refusal.right!)
        });
}

function decodeAlmReceiptRefusal(value: unknown): Either<string, ALDeliveryReceiptRefusal> {
    const refusal = decodeAlmRuntimeRecord(value);
    if (typeof refusal.peerId !== 'string') {
        return Either.ofLeft('failure.refusals.peerId');
    }
    const peerId = refusal.peerId;
    return decodeAlmFailureKey(ALM_NACK_REASONS, refusal.reason, 'refusals.reason')
        .mapRight((reason): ALDeliveryReceiptRefusal => ({ peerId, reason }));
}

export function decodeAlmDurabilityDowngrade(value: unknown): Either<string, ALDeliveryDurabilityDowngrade> {
    const downgrade = decodeAlmRuntimeRecord(value);
    const requested = decodeAlmFailureKey(ALM_DURABILITY_ALGOS, downgrade.requested, 'requested').right;
    const cause = decodeAlmFailureKey(ALM_STORAGE_UNAVAILABLE_CAUSES, downgrade.cause, 'cause').right;
    if (requested === undefined) {
        return Either.ofLeft('durabilityDowngrade.requested');
    }
    if (cause === undefined) {
        return Either.ofLeft('durabilityDowngrade.cause');
    }
    return Either.ofRight({ requested, cause });
}

function decodeAlmFailureKey<TKey extends string>(
    keys: Readonly<Record<TKey, true>>,
    value: unknown,
    field: string
): Either<string, TKey> {
    return typeof value === 'string' && Object.hasOwn(keys, value)
        ? Either.ofRight(value as TKey)
        : Either.ofLeft(`failure.${field}`);
}
