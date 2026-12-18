import {
    resolveALSessionDeliveryEnd,
    type ALSessionClaimedCopy
} from '@shared/alm/inbound/session-conversation/resolve-al-session-delivery-end.ts';
import { describe, expect, it } from 'vitest';

const LIFETIME_END_MS = 10_000;

function claimedAt(nowMs: number, copy: Partial<ALSessionClaimedCopy> = {}): ALSessionClaimedCopy {
    return {
        nowMs,
        deliverableUntilMs: LIFETIME_END_MS,
        hasLifetime: true,
        recovered: false,
        leaseUntilMs: nowMs + 10_000,
        ...copy
    };
}

describe('a claimed copy not yet handed', () => {
    it('is handed while its lifetime runs', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS - 1), 'claimed')).toBeUndefined();
    });

    it('is told expired once its lifetime ended, or lost where it names none', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS), 'claimed')).toBe('held-message-expired');
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS, { hasLifetime: false }), 'claimed'))
            .toBe('held-message-lost');
    });

    it('is told unfinished once its lifetime ended where an earlier claim held it until that claim timed out', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS, { recovered: true }), 'claimed'))
            .toBe('delivery-unfinished');
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS - 1, { recovered: true }), 'claimed'))
            .toBeUndefined();
    });
});

describe('a handed copy whose handler answered', () => {
    it('completes as delivered when it returned within the claim, even past its lifetime', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS + 5_000), 'returned')).toBeUndefined();
    });

    it('is told unfinished when the claim timed out before the handler returned', () => {
        const copy = claimedAt(LIFETIME_END_MS - 1, { leaseUntilMs: LIFETIME_END_MS - 1 });
        expect(resolveALSessionDeliveryEnd(copy, 'returned')).toBe('delivery-unfinished');
    });

    it('is told unfinished when the handler failed or asked again once its lifetime ended, and retried before', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS), 'failed')).toBe('delivery-unfinished');
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS), 'retry')).toBe('delivery-unfinished');
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS - 1), 'failed')).toBeUndefined();
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS - 1), 'retry')).toBeUndefined();
    });

    it('is never ended by a claim with no lease while it is deliverable', () => {
        const copy = claimedAt(LIFETIME_END_MS - 1, { leaseUntilMs: undefined });
        expect(resolveALSessionDeliveryEnd(copy, 'returned')).toBeUndefined();
    });
});
