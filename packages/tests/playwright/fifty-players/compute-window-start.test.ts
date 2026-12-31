import { describe, expect, it } from 'vitest';

import { computeWindowStart } from '../../../../tests/playwright/fifty-players/compute-window-start.ts';

const START = 1_000_000;

describe('computeWindowStart', () => {
    it('gives machines that were ready at different times exactly the same start', () => {
        const starts = [START - 300_000, START - 1, START].map((readyAtEpochMs) => computeWindowStart({ startAtEpochMs: START, readyAtEpochMs }));
        expect(starts).toEqual([START, START, START]);
    });

    it('gives a late machine no start', () => {
        expect(computeWindowStart({ startAtEpochMs: START, readyAtEpochMs: START + 1 })).toBeUndefined();
    });

    it('starts a machine alone as soon as it is ready', () => {
        expect(computeWindowStart({ startAtEpochMs: null, readyAtEpochMs: START })).toBe(START);
    });
});
