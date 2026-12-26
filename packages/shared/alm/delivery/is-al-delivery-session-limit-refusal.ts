import type { ALDeliveryAdmissionVerdict } from './al-delivery-lifecycle.ts';

/**
 * Whether a limit on the whole session refused the message: its carrier's send rate, its carrier's open circuit, or the
 * number of messages the session holds. Any other message would have been refused in its place, so the verdict says
 * nothing about this one. A refusal for the message's own size, lifetime, track, recipient or topic is not such a limit.
 */
export function isALDeliverySessionLimitRefusal(verdict: ALDeliveryAdmissionVerdict): boolean {
    switch (verdict.kind) {
        case 'unroutable':
            return verdict.reason === 'rate-limited' || verdict.reason === 'circuit-open';
        case 'refused':
            return verdict.reason === 'capacity' && (verdict.limit === undefined || verdict.limit === 'admissions');
        default:
            return false;
    }
}
