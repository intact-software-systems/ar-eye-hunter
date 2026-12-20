import { expect, it } from 'vitest';

import { AREA, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { favouriteInks, materialSample } from '../../../../apps/fjordfall/src/materials/picker/material-sample.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const grid = createSketch().grid.slice();
grid[1] = 19;
grid[2] = 3;
const sketch = { ...createSketch(), grid, overrides: { 1: 35, [AREA * 5 + 1]: 51 } };
const object = createObject({ ...createWorld('lake'), sketch }, 'ice', { x: 0, z: 0 });
it('samples the authored drawing and preserves different surfaces with the same colour', () => {
    const sample = materialSample(sketch, undefined, 'Front');
    expect([sample.width, sample.height]).toEqual([64, 64]);
    expect(sample.inks.slice(0, 3)).toEqual([0, 19, 3]);
    expect(sample.used).toEqual([19, 3]);
});
it('picks the closest visible block including overrides from the chosen direction', () => {
    const front = materialSample(sketch, object, 'Front');
    expect(front.inks).toEqual([3, 35]);
    expect(materialSample(sketch, object, 'Back').inks).toEqual([51, 3]);
    const hidden = {
        id: 'eye',
        name: 'Eye',
        blocks: [1],
        pivot: 1,
        axis: 'x',
        ability: 'Manual',
        travel: 1,
        light: '#ffffff',
        hidden: true,
        locked: false
    } as const;
    expect(materialSample(sketch, { ...object, parts: [hidden] }, 'Front').inks).toEqual([3, 19]);
});
it('only restores active favourites for canonical palette entries', () => {
    expect(favouriteInks([['19', true], ['3', true], ['0', true], ['1', false], ['6.2', true], ['65', true], ['02', true], ['-1', true], ['5', 'yes']]))
        .toEqual([3, 19]);
});
