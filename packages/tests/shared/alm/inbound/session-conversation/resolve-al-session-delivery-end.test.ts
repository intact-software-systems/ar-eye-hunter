import {
    isALSessionClaimAfterHanding,
    resolveALSessionDeliveryEnd,
    resolveALSessionUndeliveredReason,
    type ALSessionClaimedCopy
} from '@shared/alm/inbound/session-conversation/resolve-al-session-delivery-end.ts';
import { describe, expect, it } from 'vitest';

const LIFETIME_END_MS = 10_000;

function claimedAt(nowMs: number, copy: Partial<ALSessionClaimedCopy> = {}): ALSessionClaimedCopy {
    return {
        nowMs,
        deliverableUntilMs: LIFETIME_END_MS,
        expiresAtMs: LIFETIME_END_MS,
        handedBefore: false,
        leaseUntilMs: nowMs + 10_000,
        ...copy
    };
}

describe('why a copy the page will not deliver was not delivered', () => {
    const lifetimeEndMs = 10_000;

    it('is unfinished where the app may have been handed it, whatever ended it', () => {
        expect(resolveALSessionUndeliveredReason({ handed: true })).toBe('delivery-unfinished');
    });

    it('is lost where the page could deliver it no longer before its lifetime ended, else expired', () => {
        const undelivered = (deliverableUntilMs: number, expiresAtMs = lifetimeEndMs) =>
            resolveALSessionUndeliveredReason({ handed: false, expiresAtMs, deliverableUntilMs });
        expect(undelivered(lifetimeEndMs - 1)).toBe('held-message-lost');
        expect(undelivered(lifetimeEndMs)).toBe('held-message-expired');
        expect(undelivered(lifetimeEndMs + 10_000)).toBe('held-message-expired');
        expect(undelivered(lifetimeEndMs, Number.MAX_SAFE_INTEGER)).toBe('held-message-lost');
    });
});

describe('whether an earlier claim may have handed a copy, as its claim\'s own entry says', () => {
    it('may have where the claim took over a lapsed one, or the row was reserved before; not on its first reservation', () => {
        expect(isALSessionClaimAfterHanding({ recovered: true, attempts: 1 })).toBe(true);
        expect(isALSessionClaimAfterHanding({ recovered: false, attempts: 2 })).toBe(true);
        expect(isALSessionClaimAfterHanding({ recovered: false, attempts: 1 })).toBe(false);
    });
});

describe('a claimed copy not yet handed', () => {
    it('is handed while its lifetime runs', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS - 1), 'claimed')).toBeUndefined();
    });

    it('is told expired once its lifetime ended, or lost where it names none', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS), 'claimed')).toBe('held-message-expired');
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS, { expiresAtMs: Number.MAX_SAFE_INTEGER }), 'claimed'))
            .toBe('held-message-lost');
    });

    it('is told lost where it names a lifetime that the end of its delivery came before', () => {
        const copy = claimedAt(LIFETIME_END_MS - 1, { deliverableUntilMs: LIFETIME_END_MS - 1 });
        expect(resolveALSessionDeliveryEnd(copy, 'claimed')).toBe('held-message-lost');
    });

    it('is told unfinished once its lifetime ended where an earlier claim may have handed it', () => {
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS, { handedBefore: true }), 'claimed'))
            .toBe('delivery-unfinished');
        expect(resolveALSessionDeliveryEnd(claimedAt(LIFETIME_END_MS - 1, { handedBefore: true }), 'claimed'))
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
