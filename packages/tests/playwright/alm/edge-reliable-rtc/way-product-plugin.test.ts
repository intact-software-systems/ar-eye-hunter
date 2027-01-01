import { describe, expect, it } from 'vitest';

import { bundleEdgeTrialPage } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/bundle-edge-trial-page.ts';
import { toNarrowlyResendingProduct } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/way-product-plugin.ts';

describe('the page of a way whose product has more', () => {
    it('observes nothing of it in the page of today', async () => {
        const page = await bundleEdgeTrialPage({ arm: 'today', narrowEndsAfterMs: undefined });

        expect(page).toContain('var NARROW_RESENDS = void 0;');
        expect(page).toContain('var EDGE_DELIVERY = void 0;');
    }, 60_000);

    // The branch's own product has neither, so that the page would run today's way under the name of another.
    it.each(
        [
            { product: { arm: 'edge-delivery', narrowEndsAfterMs: undefined }, missing: 'alm/edge-delivery/edge-delivery.ts' },
            { product: { arm: 'today', narrowEndsAfterMs: 16_500 }, missing: 'narrow-resend/rtc-narrow-resends.ts' }
        ] as const
    )('is not built from a product without $missing', async ({ product, missing }) => {
        await expect(bundleEdgeTrialPage(product)).rejects.toThrow(missing);
    }, 60_000);

    it('sets the waits of the narrow resend, and only where the product states them', () => {
        expect(toNarrowlyResendingProduct('export const NARROW_RESEND: NarrowResendSetting | undefined = undefined;', 16_500)).toBe(
            'export const NARROW_RESEND: NarrowResendSetting | undefined = ' +
                '{"wait":{"initialMs":500,"minMs":500,"maxMs":8000,"endsAfterMs":16500}};'
        );
        expect(() => toNarrowlyResendingProduct('export const other = 1;', 16_500)).toThrow('does not state');
    });
});
