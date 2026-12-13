import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA, computeVolume, GRID_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { shapePresets } from '../../../../apps/fjordfall/src/drawing/shape-presets.ts';

it('lets a player switch profiles without losing colours, disconnected islands or the original outline', () => {
    const trout = createTrout();
    const grid = [...trout.grid];
    grid[0] = 1;
    grid[AREA - 1] = 12;
    const source = { ...trout, grid };
    const choices = shapePresets(source);
    expect(choices.map((c) => c.name)).toEqual(['Block', 'Bevel', 'Round', 'Puffy', 'Hollow']);
    const volumes = choices.map((c) => computeVolume(c.sketch));
    expect(volumes[0].count).toBeGreaterThan(volumes[1].count);
    expect(volumes[1].count).toBeGreaterThan(volumes[2].count);
    for (const { name, sketch } of choices) {
        expect(shapePresets(sketch).find((c) => c.active)?.name).toBe(name);
        expect(shapePresets(sketch)[0].sketch).toEqual(source);
        const volume = computeVolume(sketch);
        const face = name === 'Hollow' ? 0 : 2 * AREA;
        expect([...volume.cells.slice(face, face + AREA)]).toEqual(grid);
        expect(sketch.palette).toEqual(source.palette);
    }
});
it('protects custom edits, including hidden layers, and omits duplicate shallow profiles', () => {
    const source = createTrout();
    for (const offset of [0, AREA * 9]) {
        expect(shapePresets({ ...source, overrides: { [offset]: 1 } })).toEqual([]);
    }
    expect(shapePresets({ ...source, depth: 2 }).map((c) => c.name)).toEqual(['Block']);
    expect(shapePresets({ ...source, depth: 3 }).map((c) => c.name)).toEqual(['Block', 'Round', 'Hollow']);
});

it('puffs out the shoulders and hollows only fully enclosed blocks, even around a hole', () => {
    const grid = Array<number>(AREA).fill(0);
    for (let row = 0; row < 9; row++) {
        grid.fill(2, row * GRID_SIZE, row * GRID_SIZE + 9);
    }
    const centre = 4 * GRID_SIZE + 4;
    grid[centre] = 0;
    const choices = shapePresets({ ...createTrout(), grid });
    function column(name: string, index: number) {
        const model = choices.find((c) => c.name === name)!.sketch;
        const { cells } = computeVolume(model);
        return Array.from({ length: model.depth }, (_, z) => cells[index + z * AREA]);
    }
    expect(column('Puffy', centre + 1)).toEqual([0, 0, 2, 2, 0, 0]);
    expect(column('Puffy', centre + 2)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(column('Hollow', centre)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(column('Hollow', centre + 1)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(column('Hollow', centre + 2)).toEqual([2, 0, 0, 0, 0, 2]);
    expect(column('Hollow', 0)).toEqual([2, 2, 2, 2, 2, 2]);
});
