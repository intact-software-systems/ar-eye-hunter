import { describe, expect, it } from 'vitest';

import type { EdgeTrialArm } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { bundleEdgeTrialPage } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/bundle-edge-trial-page.ts';
import { toNarrowlyResendingProduct } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/narrow-resend-arm-plugin.ts';

describe('the page of the ways that resend to the missing alone', () => {
    it.each<{ arm: EdgeTrialArm; value: RegExp; }>([
        { arm: 'today-fallback', value: /var NARROW_RESEND = void 0;/ },
        { arm: 'today-narrow-resend', value: /var NARROW_RESEND = \{\s*\};/ },
        {
            arm: 'today-narrow-resend-early',
            value: /var NARROW_RESEND = \{\s*"wait": \{\s*"initialMs": 500,\s*"minMs": 500,\s*"maxMs": 8e3,\s*"endsAfterMs": 18e3\s*\}\s*\};/
        }
    ])('is built with the setting of $arm', async ({ arm, value }) => {
        expect(await bundleEdgeTrialPage(arm, 18_000)).toMatch(value);
    }, 60_000);

    it('is not built when the product no longer states the setting', () => {
        expect(() => toNarrowlyResendingProduct('export const other = 1;', { wait: undefined })).toThrow('does not state');
    });
});
