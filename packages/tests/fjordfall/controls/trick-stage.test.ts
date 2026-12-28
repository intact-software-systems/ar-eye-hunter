import { expect, it } from 'vitest';

import { computeTrickPose } from '../../../../apps/fjordfall/src/controls/tricks/trick-stage.tsx';

it('leaps and lands, turns all the way around and rocks to both sides', () => {
    const rest = computeTrickPose(undefined, 0, false);
    expect(computeTrickPose('Hop', .5, false).lift).toBeGreaterThan(rest.lift);
    expect(computeTrickPose('Spin', .5, false).yaw).toBeCloseTo(Math.PI);
    expect(computeTrickPose('Spin', 1, false).yaw).toBeCloseTo(2 * Math.PI);
    expect(computeTrickPose('Wiggle', .125, false).roll).toBeGreaterThan(0);
    expect(computeTrickPose('Wiggle', .375, false).roll).toBeLessThan(0);
    for (const move of ['Hop', 'Spin', 'Wiggle'] as const) {
        const end = computeTrickPose(move, 1, false);
        expect(end.lift).toBeCloseTo(rest.lift);
        expect(end.roll).toBeCloseTo(rest.roll);
        expect(computeTrickPose(move, .375, true)).toEqual(rest);
    }
});
