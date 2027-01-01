import { describe, expect, it } from 'vitest';

import { bundleEdgeTrialPage } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/bundle-edge-trial-page.ts';
import {
    toNarrowlyResendingProduct,
    toNarrowResendSetting
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/narrow-resend-plugin.ts';

describe('the page of the ways that resend to the missing alone', () => {
    it.each([
        { way: 'off', value: /var NARROW_RESEND = void 0;/ },
        { way: 'today-times', value: /var NARROW_RESEND = \{\s*\};/ },
        {
            way: 'early',
            value: /var NARROW_RESEND = \{\s*"wait": \{\s*"initialMs": 500,\s*"minMs": 500,\s*"maxMs": 8e3,\s*"endsAfterMs": 18e3\s*\}\s*\};/
        }
    ])('is built with the setting of $way', async ({ way, value }) => {
        const setting = toNarrowResendSetting({ 'narrow-resend': way, 'narrow-ends-after': '18000' });
        expect(await bundleEdgeTrialPage('today-fallback', setting)).toMatch(value);
    }, 60_000);

    // The checkouts of the ways T and O have the same harness and a product without the resend.
    it('reads nothing of the resend in a page that does not resend narrowly', async () => {
        const observed = 'RtcNarrowResends.prototype.toResend = ';

        expect(await bundleEdgeTrialPage('today-fallback', undefined)).not.toContain(observed);
        expect(await bundleEdgeTrialPage('today-fallback', { wait: undefined })).toContain(observed);
    }, 60_000);

    it('refuses a setting it does not know, and a product that no longer states it', () => {
        expect(() => toNarrowResendSetting({ 'narrow-resend': 'on', 'narrow-ends-after': '8000' })).toThrow('not on');
        expect(() => toNarrowlyResendingProduct('export const other = 1;', { wait: undefined })).toThrow('does not state');
    });
});
