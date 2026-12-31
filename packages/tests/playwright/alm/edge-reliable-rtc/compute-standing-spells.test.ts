import { describe, expect, it } from 'vitest';

import {
    computeLinkTruth,
    computeStandingSpells,
    type UnsentSample
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/standing-link/compute-standing-spells.ts';

const everyHalfSecond = (samples: readonly (readonly [number, number])[]): readonly UnsentSample[] =>
    samples.map(([unsentBytes, leftBytes], index) => ({ atMs: index * 500, unsentBytes, leftBytes }));

describe('the spells in which a page is told that a link stands still', () => {
    it('finds one while bytes wait and none leaves for more than 3 s, whatever is added behind them', () => {
        const waiting = Array.from({ length: 8 }, (_, index) => [1_000 + index, 100] as const);

        expect(computeStandingSpells(everyHalfSecond([[900, 0], ...waiting, [0, 1_100]])))
            .toEqual([{ startMs: 500, endMs: 4_000 }]);
    });

    it('finds none on a full channel that is topped up as fast as it drains', () => {
        const samples = Array.from({ length: 20 }, (_, index) => [65_000, index * 9_000] as const);

        expect(computeStandingSpells(everyHalfSecond(samples))).toEqual([]);
    });

    it('finds none while nothing is unsent', () => {
        expect(computeStandingSpells(everyHalfSecond(Array.from({ length: 20 }, () => [0, 9_000] as const)))).toEqual([]);
    });
});

describe('what the other page saw meanwhile', () => {
    it('tells arrivals that the sending page had not been told of, and the silences', () => {
        const samples = everyHalfSecond(Array.from({ length: 21 }, () => [64_000, 1_400] as const));
        const arrivals = [200, 700, 1_200, 5_200, 9_800].map((atMs) => ({ atMs }));

        expect(computeLinkTruth(samples, arrivals)).toEqual({
            impossibleShare: 19 / 21,
            mostImpossibleBytes: 5_600,
            longestSilenceMs: 4_600,
            silentShare: 0.86
        });
    });
});
