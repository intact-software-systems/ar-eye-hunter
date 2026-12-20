import { describe, expect, it } from 'vitest';

import { computeALOutboundTrackHoldMs, normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';

describe('the hold of an outbound track', () => {
    it('is an hour at the default retention: the hold of its head rows', () => {
        expect(computeALOutboundTrackHoldMs(normalizeALRuntimeStoreRetention())).toBe(60 * 60_000);
    });

    it('is the longer of the repository and control history holds', () => {
        expect(computeALOutboundTrackHoldMs(normalizeALRuntimeStoreRetention({ repositoryTtlMs: 1_000 }))).toBe(30 * 60_000);
        expect(computeALOutboundTrackHoldMs(normalizeALRuntimeStoreRetention({ controlHistoryTtlMs: 2 * 60 * 60_000 })))
            .toBe(2 * 60 * 60_000);
    });
});
