import { describe, expect, it } from 'vitest';

import type { EdgeTrialArm } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { bundleEdgeTrialPage } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/bundle-edge-trial-page.ts';
import { toFallbackLegWithoutResends } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/server-early-arm-plugin.ts';

describe('the page of the way in which the server takes over early', () => {
    it.each<{ arm: EdgeTrialArm; value: string; }>([
        { arm: 'today-server-early', value: '0' },
        { arm: 'today-fallback', value: 'void 0' }
    ])('sets the resends of the RTC leg to $value for $arm', async ({ arm, value }) => {
        expect(await bundleEdgeTrialPage({ arm, narrowEndsAfterMs: undefined })).toContain(`var FALLBACK_LEG_MAX_RECEIPT_RESENDS = ${value};`);
    }, 60_000);

    it('is not built when the product no longer states the value', () => {
        expect(() => toFallbackLegWithoutResends('export const other = 1;')).toThrow('does not state the resends');
    });
});
