import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { shapePresets } from '../../../../apps/fjordfall/src/drawing/shape-presets.ts';

it('lets a player switch profiles without losing colours, disconnected islands or the original outline', () => {
    const trout = createTrout();
    const grid = [...trout.grid];
    grid[0] = 1;
    grid[AREA - 1] = 12;
    const source = { ...trout, grid };
    const choices = shapePresets(source);
    expect(choices.map((c) => c.name)).toEqual(['Block', 'Bevel', 'Round']);
    const volumes = choices.map((c) => computeVolume(c.sketch));
    expect(volumes[0].count).toBeGreaterThan(volumes[1].count);
    expect(volumes[1].count).toBeGreaterThan(volumes[2].count);
    for (const { name, sketch } of choices) {
        expect(shapePresets(sketch).find((c) => c.active)?.name).toBe(name);
        expect(shapePresets(sketch)[0].sketch).toEqual(source);
        const volume = computeVolume(sketch);
        expect([...volume.cells.slice(2 * AREA, 3 * AREA)]).toEqual(grid);
        expect(sketch.palette).toEqual(source.palette);
    }
});
it('protects custom edits, including hidden layers, and omits duplicate shallow profiles', () => {
    const source = createTrout();
    for (const offset of [0, AREA * 9]) {
        expect(shapePresets({ ...source, overrides: { [offset]: 1 } })).toEqual([]);
    }
    expect(shapePresets({ ...source, depth: 2 }).map((c) => c.name)).toEqual(['Block']);
    expect(shapePresets({ ...source, depth: 3 }).map((c) => c.name)).toEqual(['Block', 'Round']);
});
