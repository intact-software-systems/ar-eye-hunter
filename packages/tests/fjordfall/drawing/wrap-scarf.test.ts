import { expect, it } from 'vitest';

import { createSketch, GRID_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { wrapScarf } from '../../../../apps/fjordfall/src/materials/wrap-scarf.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('follows a narrowing neck without crossing to a detached ear or erasing the mouth', () => {
    const sketch = createSketch();
    const grid = [...sketch.grid];
    const chin = GRID_SIZE * 20 + 20;
    const neck = chin + GRID_SIZE + 1;
    const ear = neck + 3;
    for (const block of [chin, chin + 1, neck, ear]) {
        grid[block] = 1;
    }
    const painted = { ...sketch, grid, faceInks: { [chin * 6]: 2 } };
    const item = createObject({ ...createWorld('owl'), sketch: painted }, 'owl', { x: 0, z: 0 });
    const result = wrapScarf(item, undefined, { block: chin, ink: 4, width: 2 });
    if (typeof result === 'string') {
        throw new Error(result);
    }
    const inks = result.sketch.faceInks;
    expect(inks?.[neck * 6]).toBe(4);
    expect(inks?.[chin * 6]).toBe(2);
    expect(inks?.[ear * 6]).toBeUndefined();
    expect(item.sketch.faceInks).toEqual({ [chin * 6]: 2 });
});
