import { expect, it } from 'vitest';

import { computeWalkedShare, type WalkLeg } from '../../../../tests/playwright/wire-meter/compute-walked-share.ts';

const WINDOW = { fromMs: 1_000, toMs: 21_000 };

/** One leg every two seconds. An edge of the window halves the first and the last. */
function toLegs(distances: readonly number[]): readonly WalkLeg[] {
    return distances.map((distanceAlongKey, index) => ({
        fromMs: index * 2_000,
        toMs: (index + 1) * 2_000,
        distanceAlongKey
    }));
}

it('counts the time inside the window of the legs that moved the player', () => {
    expect(computeWalkedShare(toLegs([4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4]), WINDOW)).toBe(1);
    expect(computeWalkedShare(toLegs([4, 4, 4, 0.2, 4, 4, 4, 4, 4, 4, 4]), WINDOW)).toBe(0.9);
    expect(computeWalkedShare([], WINDOW)).toBe(0);
});

it('gives at most half for a player whose one key does nothing, as recorded from one', () => {
    const recorded = [4.8, -2.4, 6, -1.3, 6.4, -0.8, 2.3, 0, 0, 0, 0];

    expect(computeWalkedShare(toLegs(recorded), WINDOW)).toBeLessThan(0.5);
    expect(computeWalkedShare(toLegs([9, -1, 9, -1, 9, -1, 9, -1, 9, -1, 9]), WINDOW)).toBe(0.5);
});

it('counts no walking from before or after the window', () => {
    const before = { fromMs: -2_000, toMs: 0, distanceAlongKey: 4 };
    const after = { fromMs: 22_000, toMs: 24_000, distanceAlongKey: 4 };

    expect(computeWalkedShare([before, ...toLegs([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), after], WINDOW)).toBe(0);
});
