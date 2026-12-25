import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

import { toPlannerWithResends } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/fallback-leg-resends-plugin.ts';

const PLANNER = new URL(
    '../../../../shared/alm/outbound/fallback-carrier/to-al-outbound-fallback-carrier-planner.ts',
    import.meta.url
);

describe('the resends the trial gives an arm\'s RTC leg', () => {
    it('leave the planner as it ships when the arm asks for one', async () => {
        const source = await readFile(PLANNER, 'utf8');

        expect(toPlannerWithResends(source, 1)).toBe(source);
        expect(toPlannerWithResends(source, 3)).toContain('const FALLBACK_LEG_MAX_RECEIPT_RESENDS = 3;');
    });

    it('are refused when the planner no longer states them', () => {
        expect(() => toPlannerWithResends('export const other = 1;', 3)).toThrow('does not state its resends');
    });
});
