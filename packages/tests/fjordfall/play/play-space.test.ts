import { expect, it } from 'vitest';

import { sweep, walkingFootprint } from '../../../../apps/fjordfall/src/play/play-space.ts';

it('lets the walker cross both bridge seams while blocking a parallel path over water', () => {
    function cross(x: number) {
        return sweep({
            from: walkingFootprint({ x, z: 0 }),
            to: walkingFootprint({ x, z: -25 }),
            space: { objects: [], walkers: [], occupied: new Set() },
            driver: undefined
        });
    }
    expect(cross(2.6).box.z).toBe(-25);
    const shore = cross(2.8);
    expect(shore.stopped).toBe(true);
    expect(shore.box.z).toBeGreaterThan(-6);
});
