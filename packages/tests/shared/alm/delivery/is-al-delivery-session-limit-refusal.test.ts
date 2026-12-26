import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { isALDeliverySessionLimitRefusal } from '@shared/alm/delivery/is-al-delivery-session-limit-refusal.ts';
import { describe, expect, it } from 'vitest';

const DETAIL = 'refused';

describe('isALDeliverySessionLimitRefusal', () => {
    it.each<ALDeliveryAdmissionVerdict>([
        { kind: 'unroutable', reason: 'rate-limited', detail: DETAIL },
        { kind: 'unroutable', reason: 'circuit-open', detail: DETAIL },
        { kind: 'refused', reason: 'capacity', detail: DETAIL },
        { kind: 'refused', reason: 'capacity', limit: 'admissions', detail: DETAIL }
    ])('reads $kind $reason $limit as a limit any other message would have met', (verdict) => {
        expect(isALDeliverySessionLimitRefusal(verdict)).toBe(true);
    });

    it.each<ALDeliveryAdmissionVerdict>([
        { kind: 'admitted', durable: false, queuedAttempts: 1 },
        { kind: 'unroutable', reason: 'no-route', detail: DETAIL },
        { kind: 'refused', reason: 'oversized', detail: DETAIL },
        { kind: 'refused', reason: 'congested', detail: DETAIL },
        { kind: 'refused', reason: 'capacity', limit: 'bytes', detail: DETAIL },
        { kind: 'refused', reason: 'capacity', limit: 'age', detail: DETAIL },
        { kind: 'expired', detail: DETAIL },
        { kind: 'failed', detail: DETAIL }
    ])('reads $kind $reason $limit as the message\'s own', (verdict) => {
        expect(isALDeliverySessionLimitRefusal(verdict)).toBe(false);
    });
});
