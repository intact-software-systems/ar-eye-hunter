import { expect, it } from 'vitest';

import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { waterCurrent } from '../../../../apps/fjordfall/src/terrain/water-current.ts';

it('keeps visual weather independent of steering and continuous rain faster', () => {
    for (const landscape of ['Archipelago', 'Fjordfall'] as const) {
        const terrain = createTerrain(landscape, 256, 7);
        for (const weather of ['Clear', 'Rain', 'Showers', 'Falling stars'] as const) {
            for (const seconds of [1, 9]) {
                const current = waterCurrent({ ...terrain, weather }, { x: 8, z: 6 }, seconds);
                expect.assert(current);
                expect(Math.hypot(current.x, current.z)).toBeCloseTo(weather === 'Rain' ? .28 : .15);
            }
        }
    }
});
