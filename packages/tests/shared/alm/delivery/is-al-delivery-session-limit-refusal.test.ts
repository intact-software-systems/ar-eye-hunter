import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { isALDeliverySessionLimitRefusal } from '@shared/alm/delivery/is-al-delivery-session-limit-refusal.ts';
import { describe, expect, it } from 'vitest';

const DETAIL = 'refused';

describe('isALDeliverySessionLimitRefusal', () => {
    it.each<{ carrier: ALDeliveryCarrier; } & ALDeliveryAdmissionVerdict>([
        { carrier: 'rtc', kind: 'unroutable', reason: 'rate-limited', detail: DETAIL },
        { carrier: 'rtc', kind: 'unroutable', reason: 'circuit-open', detail: DETAIL },
        { carrier: 'rtc', kind: 'refused', reason: 'capacity', detail: DETAIL },
        { carrier: 'rtc', kind: 'refused', reason: 'capacity', limit: 'admissions', detail: DETAIL },
        { carrier: 'ws', kind: 'refused', reason: 'capacity', limit: 'bytes', detail: DETAIL },
        { carrier: 'ws', kind: 'refused', reason: 'congested', detail: DETAIL }
    ])('reads $kind $reason $limit on $carrier as a limit any other message would have met', ({ carrier, ...verdict }) => {
        expect(isALDeliverySessionLimitRefusal(carrier, verdict)).toBe(true);
    });

    it.each<{ carrier: ALDeliveryCarrier; } & ALDeliveryAdmissionVerdict>([
        { carrier: 'rtc', kind: 'admitted', durable: false, queuedAttempts: 1 },
        { carrier: 'rtc', kind: 'unroutable', reason: 'no-route', detail: DETAIL },
        { carrier: 'ws', kind: 'refused', reason: 'oversized', detail: DETAIL },
        { carrier: 'rtc', kind: 'refused', reason: 'congested', detail: DETAIL },
        { carrier: 'ws', kind: 'refused', reason: 'capacity', limit: 'age', detail: DETAIL },
        { carrier: 'ws', kind: 'refused', reason: 'capacity', limit: 'tracks', detail: DETAIL },
        { carrier: 'ws', kind: 'expired', detail: DETAIL },
        { carrier: 'ws', kind: 'failed', detail: DETAIL }
    ])('reads $kind $reason $limit on $carrier as the message\'s own', ({ carrier, ...verdict }) => {
        expect(isALDeliverySessionLimitRefusal(carrier, verdict)).toBe(false);
    });
});
