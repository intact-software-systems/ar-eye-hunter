import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    computeFamily,
    families,
    suggestFamily
} from '../../../../apps/fjordfall/src/drawing/forms/shape-family.ts';

const sketch = createSketch();
const cup = {
    ...sketch,
    grid: sketch.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        if (y < 10 || y > 40) {
            return 0;
        }
        if (x >= 12 && x <= 36) {
            return y === 10 ? 1 : 3;
        }
        return x > 36 && x <= 44 && y >= 15 && y <= 32 && (x === 44 || y === 15 || y === 32) ? 8 : 0;
    })
};
const rim = 10 * 64 + 24;
it('opens the marked rim with a solid floor and a separate handle opening', () => {
    expect(typeof computeFamily(cup, { family: 'Vessel', point: -1, wall: 1 })).toBe('string');
    const model = computeFamily(cup, { family: 'Vessel', point: rim, wall: 1 });
    if (typeof model === 'string') {
        throw Error(model);
    }
    const { cells } = computeVolume(model);
    expect(cells[rim + 8 * AREA]).toBe(0);
    expect(cells[40 * 64 + 24 + 8 * AREA]).toBe(3);
    expect(cells[20 * 64 + 44 + 8 * AREA]).toBe(8);
    expect(cells[20 * 64 + 40 + 8 * AREA]).toBe(0);
    expect(cells[rim + 15 * AREA]).toBe(1);
});
it('retains every painted column through all families, with no invented movement', () => {
    for (const family of families) {
        const result = computeFamily(cup, { family, point: rim, wall: 1 });
        if (typeof result === 'string') {
            throw Error(result);
        }
        const { cells } = computeVolume(result);
        const front = Array(AREA).fill(0);
        cells.forEach((ink, i) => {
            if (ink) {
                front[i % AREA] = ink;
            }
        });
        expect(front).toEqual(cup.grid);
    }
    expect(suggestFamily(sketch)).toBe('Freeform');
});
it('suggests a vessel with a handle but refuses a cut through the middle of its body', () => {
    expect(suggestFamily(cup)).toBe('Vessel');
    expect(typeof computeFamily(cup, { family: 'Vessel', point: rim + 5 * 64, wall: 1 })).toBe('string');
});
it('only thins the selected connected patch', () => {
    const dot = 20 * 64 + 21;
    const marked = { ...cup, grid: cup.grid.map((ink, i) => i === dot || i === dot + 5 ? 4 : ink) };
    const model = computeFamily(marked, { family: 'Vehicle', point: dot, wall: 1 });
    if (typeof model === 'string') {
        throw Error(model);
    }
    const { cells } = computeVolume(model);
    expect(cells[dot + 3 * AREA]).toBe(0);
    expect(cells[dot + 5 + 3 * AREA]).toBe(4);
});
