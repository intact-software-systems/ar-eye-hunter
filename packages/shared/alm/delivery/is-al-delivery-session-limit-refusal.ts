import type { ALDeliveryCarrier } from '../../al-contracts/al-control-value-codec.ts';
import type { ALDeliveryAdmissionVerdict } from './al-delivery-lifecycle.ts';

/**
 * Whether a limit on the whole session refused the message on the carrier: the carrier's send rate, its open circuit, a
 * full WS socket, or the number or bytes of the messages the session holds. Any other message would have been refused
 * in its place, so the verdict says nothing about this one. A refusal for the message's own size, lifetime, track,
 * recipient or topic is not such a limit, nor is congestion on RTC, which is that of the next hops of its room. The RTC
 * planner states a session at its count or byte limit without naming which.
 */
export function isALDeliverySessionLimitRefusal(
    carrier: ALDeliveryCarrier,
    verdict: ALDeliveryAdmissionVerdict
): boolean {
    switch (verdict.kind) {
        case 'unroutable':
            return verdict.reason === 'rate-limited' || verdict.reason === 'circuit-open';
        case 'refused':
            return (verdict.reason === 'congested' && carrier === 'ws') ||
                (verdict.reason === 'capacity' &&
                    (verdict.limit === undefined || verdict.limit === 'admissions' || verdict.limit === 'bytes'));
        default:
            return false;
    }
}
