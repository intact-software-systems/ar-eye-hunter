import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeOutlineOptions, toOutlineSketch } from '../../../../apps/fjordfall/src/drawing/forms/outline-options.ts';
import { shapePresets } from '../../../../apps/fjordfall/src/drawing/forms/shape-presets.ts';
import { computeOutlineRegions } from '../../../../apps/fjordfall/src/drawing/outline-regions.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { toDrawing } from '../../../../apps/fjordfall/src/materials/face-paint.ts';

it('keeps the Hollow preview cavity when a placed model fills the centre with sculpted blocks', () => {
    const grid = createSketch().grid.slice();
    for (const pixel of [65, 66, 67, 129, 131, 193, 194, 195]) {
        grid[pixel] = 4;
    }
    const centre = Array.from({ length: 6 }, (_, z) => 130 + z * 4096);
    const overrides = Object.fromEntries(centre.map((block) => [block, 4]));
    const drawing = toDrawing({ ...createSketch(), grid, overrides });
    const regions = computeOutlineRegions(drawing);
    const options = computeOutlineOptions(drawing, regions, { profile: 'Hollow', open: [130], ink: 1 });
    const hollow = options.find((option) => option.profile === 'Hollow')!;
    expect(hollow.volume.count).toBe(50);
    const model = computeVolume(toOutlineSketch(hollow));
    expect(centre.map((block) => model.cells[block])).toEqual([4, 0, 0, 0, 0, 4]);
    expect(model.count).toBe(50);
    expect(computeVolume(drawing).count).toBe(54);
});

it('keeps the offset body joined to a front fin and preserves the painted eye in every profile', () => {
    const grid = createSketch().grid.map((_, i) => i % 64 < 16 && i < 16 * 64 ? 4 : 0);
    const fin = createSketch().grid.slice();
    const edge = 8 * 64 + 15;
    const eye = 8 * 64 + 8;
    fin[edge + 1] = 5;
    fin[eye] = 6;
    const drawing = composeDrawing([
        { ...drawingLayer('body', 1), direction: 'Back', grid, depth: 6, offset: 2 },
        { ...drawingLayer('detail', 2), grid: fin, depth: 1 }
    ]);
    const options = computeOutlineOptions(drawing, [], { profile: 'Soft', open: [], ink: 1, depth: 16 });
    expect(options.map(({ profile }) => profile)).toEqual(expect.arrayContaining(['Flat', 'Hollow', 'Tube', 'Puffy']));
    for (const option of options) {
        const shape = toOutlineSketch(option);
        const { cells } = computeVolume(shape);
        expect(shape.depth).toBe(8);
        expect(cells.slice(0, 2 * AREA).some(Boolean)).toBe(false);
        expect(cells[7 * AREA + edge]).toBe(4);
        expect(cells[7 * AREA + edge + 1]).toBe(5);
        expect(cells[6 * AREA + edge + 1]).toBe(0);
        expect(cells[7 * AREA + eye]).toBe(6);
        expect(cells[2 * AREA + eye]).toBe(4);
    }
});

it('offers distinct shape previews on a stroke and never suggests a shell without a cavity', () => {
    const grid = createSketch().grid.slice();
    grid.fill(1, 0, 16);
    const choice = { profile: 'Soft' as const, ink: 2, open: [] };
    const options = computeOutlineOptions({ ...createSketch(), grid }, [], choice);
    const counts = Object.fromEntries(options.map(({ profile, volume }) => [profile, volume.count]));
    expect(counts).toEqual({ Soft: 32, Solid: 96, Blocky: 96, Flat: 16, Tube: 64 });
    const shallow = computeOutlineOptions({ ...createSketch(), grid, depth: 1 }, [], choice);
    expect(shallow.map(({ profile }) => profile).sort()).toEqual(['Blocky', 'Soft', 'Solid']);
});

it('shows the real cutaway of a thick ring without ever sealing its opening', () => {
    const grid = createSketch().grid.map((_, i) => {
        const radius = Math.hypot(i % 64 - 32, Math.floor(i / 64) - 32);
        return radius >= 5 && radius <= 17 ? 4 : 0;
    });
    const source = { ...createSketch(), grid };
    const regions = computeOutlineRegions(source);
    const options = computeOutlineOptions(source, regions, { profile: 'Soft', ink: 1, open: [regions[0].id] });
    expect(options).toHaveLength(7);
    for (const option of options) {
        const accepted = toOutlineSketch(option);
        expect(accepted.grid).toEqual(grid);
        const { cells } = computeVolume(accepted);
        expect(cells.every((ink, i) => ink === option.volume.cells[i])).toBe(true);
        for (const pixel of regions[0].pixels) {
            for (let z = 0; z < accepted.depth; z++) {
                expect(cells[z * AREA + pixel]).toBe(0);
            }
        }
    }
    const hollow = options.find(({ profile }) => profile === 'Hollow')!;
    const row = hollow.cutawayRow!;
    const layer = hollow.volume.cells.slice(AREA + row * 64, AREA + row * 64 + 64);
    expect(layer.some((ink, x) => !ink && !!grid[row * 64 + x])).toBe(true);
});

it('lets a player switch profiles without losing colours, disconnected islands or the original outline', () => {
    const trout = createTrout();
    const grid = [...trout.grid];
    grid[0] = 1;
    grid[AREA - 1] = 12;
    const source = { ...trout, grid };
    const choices = shapePresets(source);
    expect(choices.map((c) => c.name)).toEqual(['Block', 'Bevel', 'Round', 'Puffy', 'Hollow', 'Drawn']);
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

it('separates nested openings from a diagonal enclosure on the border and keeps holes through the full depth', () => {
    const grid = computeStroke(createSketch().grid, { tool: 'Rectangle', ink: 4, points: [0, 520] });
    const nested = computeStroke(grid, { tool: 'Rectangle', ink: 2, points: [195, 325] });
    for (const pixel of [62, 125, 127, 190]) {
        nested[pixel] = 3;
    }
    const source = { ...createSketch(), grid: nested, depth: 16 };
    const regions = computeOutlineRegions(source);
    expect(regions.map((region) => [region.id, region.nested])).toEqual([[65, false], [126, false], [260, true]]);
    const options = computeOutlineOptions(source, regions, { profile: 'Soft', open: [260], ink: 1 });
    for (const option of options.filter(({ profile }) => profile === 'Solid' || profile === 'Soft')) {
        const sketch = toOutlineSketch(option);
        const { cells } = computeVolume(sketch);
        for (let z = 0; z < 16; z++) {
            expect(cells[z * 4096 + 260]).toBe(0);
        }
        expect(cells[7 * 4096 + 65]).toBe(1);
        expect(cells[7 * 4096 + 126]).toBe(1);
        expect(cells[7 * 4096 + 259]).toBe(2);
        expect(cells[7 * 4096 + 128 + 63]).toBe(0);
    }
});
