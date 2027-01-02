import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliveryAttempt,
    ALDeliveryAttemptOutcome,
    ALDeliveryFallbackReason,
    ALDeliveryRefusalReason,
    ALDeliverySettlement,
    ALDeliveryUnroutableReason
} from './al-delivery-lifecycle.ts';

/** Consecutive `not-ready` settlements of one message's RTC attempts, across its send-prepared rows, that hand it to WS (D56). */
export const AL_FALLBACK_NOT_READY_ATTEMPTS = 3;

/** The unroutable admission verdicts a fallback strategy hands to its other carrier at once: every one (D56 adds `rate-limited`). */
const AL_DELIVERY_FALLBACK_UNROUTABLE_REASONS: readonly ALDeliveryUnroutableReason[] = [
    'no-route',
    'circuit-open',
    'rate-limited'
];

/**
 * The refusals that do the same: a carrier that cannot honour the ack algorithm keeps the algorithm, not the carrier
 * (D42); a carrier whose channel is congested hands the send to the other one (D185).
 */
export const AL_DELIVERY_FALLBACK_REFUSAL_REASONS: readonly ALDeliveryRefusalReason[] = [
    'unsupported',
    'congested'
];

export interface ResolveALDeliveryFallbackTriggerInput {
    readonly settlement: ALDeliverySettlement;
    /** The carrier of the watched leg: a settlement of any other carrier moves nothing. */
    readonly leg: ALDeliveryCarrier;
    /** Consecutive `not-ready` attempts counted before this settlement. */
    readonly notReadyRun: number;
}

export type ALDeliveryFallbackTrigger =
    | Readonly<{ kind: 'continue'; notReadyRun: number; }>
    | Readonly<{ kind: 'fall-back'; reason: ALDeliveryFallbackReason; detail: string; }>;

export function isALDeliveryAdmissionFallbackVerdict(verdict: ALDeliveryAdmissionVerdict): boolean {
    switch (verdict.kind) {
        case 'unroutable':
            return AL_DELIVERY_FALLBACK_UNROUTABLE_REASONS.includes(verdict.reason);
        case 'refused':
            return AL_DELIVERY_FALLBACK_REFUSAL_REASONS.includes(verdict.reason);
        default:
            return false;
    }
}

export function isALDeliveryFallbackPastDeadline(expiresAtMs: number | undefined, nowMs: number): boolean {
    return expiresAtMs !== undefined && expiresAtMs <= nowMs;
}

/**
 * A `sent` attempt or an acknowledgement proves the leg carries, so it restarts the `not-ready` count.
 * Stateless per settlement: the caller hands over once per msgId and only inside the deadline.
 */
export function resolveALDeliveryFallbackTrigger(
    input: ResolveALDeliveryFallbackTriggerInput
): ALDeliveryFallbackTrigger {
    const { settlement, notReadyRun } = input;
    if (settlement.carrier !== input.leg) {
        return { kind: 'continue', notReadyRun };
    }
    switch (settlement.kind) {
        case 'attempt-settled':
            return toAttemptTrigger(settlement.outcome, notReadyRun);
        case 'acknowledgement':
            return { kind: 'continue', notReadyRun: 0 };
        case 'not-yet-in-sync-exhausted':
        case 'receipt-exhausted':
            return { kind: 'fall-back', reason: settlement.kind, detail: settlement.detail };
        default:
            return { kind: 'continue', notReadyRun };
    }
}

/** What the attempts a leg settled before it was watched come to, as if each had been counted when it settled. */
export function resolveALDeliveryAttemptsFallbackTrigger(
    attempts: readonly ALDeliveryAttempt[],
    leg: ALDeliveryCarrier
): ALDeliveryFallbackTrigger {
    return attempts.reduce<ALDeliveryFallbackTrigger>(
        (trigger, { carrier, outcome }) =>
            trigger.kind === 'fall-back' || carrier !== leg || outcome === undefined
                ? trigger
                : toAttemptTrigger(outcome, trigger.notReadyRun),
        { kind: 'continue', notReadyRun: 0 }
    );
}

function toAttemptTrigger(
    outcome: ALDeliveryAttemptOutcome,
    notReadyRun: number
): ALDeliveryFallbackTrigger {
    if (outcome === 'sent') {
        return { kind: 'continue', notReadyRun: 0 };
    }
    if (outcome !== 'not-ready') {
        return { kind: 'continue', notReadyRun };
    }
    const run = notReadyRun + 1;
    return run >= AL_FALLBACK_NOT_READY_ATTEMPTS
        ? {
            kind: 'fall-back',
            reason: 'not-ready',
            detail: `${run} consecutive RTC attempts settled not-ready.`
        }
        : { kind: 'continue', notReadyRun: run };
}
