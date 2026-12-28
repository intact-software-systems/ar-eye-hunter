import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { surpriseMix } from '../../../../apps/fjordfall/src/drawing/surprise-mix.ts';

function line(lastRow: number) {
    return createSketch().grid.map((_, i) => i % 64 === 4 && i >= 5 * 64 && i < (lastRow + 1) * 64 ? 1 : 0);
}

const key = { top: 'Wind-up key', sides: 'None', feet: 'None' };
const legs = { top: 'None', sides: 'None', feet: 'Space legs' };

it('offers a different nonempty mix when only two decorations fit the narrow margins', () => {
    const grid = line(59);
    const first = surpriseMix(grid);
    expect(first).toEqual({ ...key, feet: legs.feet });
    expect([key, legs]).toContainEqual(surpriseMix(grid, first));
    expect(surpriseMix(grid, key)).toEqual(legs);
    expect(surpriseMix(grid, legs)).toEqual(key);
});

it('stops when the only decoration that fits is already on the drawing', () => {
    const grid = line(60);
    expect(surpriseMix(grid)).toEqual(key);
    expect(surpriseMix(grid, key)).toBeUndefined();
});
