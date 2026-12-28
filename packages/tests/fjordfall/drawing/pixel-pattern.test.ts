import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    composeDrawing,
    drawingLayer,
    validDrawing
} from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { drawingTarget, modelTarget } from '../../../../apps/fjordfall/src/materials/patterns/pattern-target.ts';
import { previewPattern } from '../../../../apps/fjordfall/src/materials/patterns/pixel-pattern.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const grid = createSketch().grid.slice();
for (const i of [0, 1, 2, 3, 4, 64, 65, 67, 128, 129, 300]) {
    grid[i] = 19;
}
grid[63] = 19;
grid[66] = 4;
const drawing = { ...createSketch(), grid };
const stripe = { tile: [51, 0, 51, 0, 51, 0, 51, 0, 51, 0, 51, 0, 51, 0, 51, 0], turns: 0, scale: 1, channel: 'Both' } as const;
const target = drawingTarget(drawing, '');

it('paints only connected matching pixels without wrapping rows or filling holes', () => {
    const { result, changed } = previewPattern(target, stripe, { scope: 'Region', point: 0 });
    expect(result.grid.slice(0, 6)).toEqual([51, 19, 51, 19, 51, 0]);
    expect(result.grid.slice(63, 69)).toEqual([19, 51, 19, 4, 19, 0]);
    expect(result.grid[300]).toBe(19);
    expect(changed).toBe(5);
    expect(drawing.grid[0]).toBe(19);
});
it('rotates a tile clockwise and scales each mark before repeating it on a layer', () => {
    const { result } = previewPattern(target, { ...stripe, turns: 1, scale: 2 }, { scope: 'All', point: 0 });
    expect([result.grid[0], result.grid[1], result.grid[64], result.grid[66], result.grid[128]]).toEqual([51, 51, 51, 51, 19]);
});
it('changes just the surface or just the colour on a single chosen pixel', () => {
    const selection = { scope: 'One', point: 66 } as const;
    const surface = previewPattern(target, { ...stripe, channel: 'Surface' }, selection);
    expect(surface.result.grid[66]).toBe(52);
    expect(surface.changed).toBe(1);
    expect(previewPattern(target, { ...stripe, channel: 'Colour' }, selection).result.grid[66]).toBe(3);
    expect(previewPattern(target, stripe, { ...selection, point: 33 }).error).toBeTruthy();
});
it('recomposes the selected layer without painting over a higher layer or modifying a protected layer', () => {
    const lower = { ...drawingLayer('lower', 1), grid };
    const upper = { ...drawingLayer('upper', 2), grid: grid.map((n) => n ? 8 : 0), depth: 1 };
    const scope = { scope: 'All', point: 0 } as const;
    const preview = previewPattern(drawingTarget(composeDrawing([lower, upper]), 'lower'), stripe, scope);
    expect(preview.result.grid[0]).toBe(8);
    expect(preview.result.layers?.[0].grid[0]).toBe(51);
    expect(validDrawing(preview.result)).toBe(true);
    for (const layer of [{ ...lower, visible: false }, { ...lower, locked: true }, upper]) {
        expect(previewPattern(drawingTarget(composeDrawing([layer]), 'lower'), stripe, scope).error).toBeTruthy();
    }
});
it('paints only the nearest visible blocks and preserves the rest of the volume and the drawing', () => {
    const model = { ...createObject({ ...createWorld('lake'), sketch: drawing }, 'piece', { x: 0, z: 0 }), forward: 2 };
    const view = modelTarget(model, 'Front');
    const result = previewPattern(view, stripe, { scope: 'One', point: 0 });
    const volume = computeVolume(result.result);
    expect(volume.cells[5 * AREA]).toBe(51);
    expect(volume.cells[4 * AREA]).toBe(19);
    expect(result.result.grid).toEqual(grid);
    expect(result.changed).toBe(1);
});

it('anchors a selected pattern at the tapped pixel even on an odd column', () => {
    const preview = previewPattern(target, stripe, { scope: 'Region', point: 1 });
    expect(preview.result.grid.slice(0, 5)).toEqual([19, 51, 19, 51, 19]);
    expect(previewPattern(target, stripe, { scope: 'One', point: 1 }).changed).toBe(1);
});
