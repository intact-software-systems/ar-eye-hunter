import { expect, it } from 'vitest';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import {
    selectArea,
    selectLasso,
    transformSelection
} from '../../../../apps/fjordfall/src/layers/selection/drawing-selection.ts';

const grid = createSketch().grid.slice();
grid[0] = 1;
grid[1] = 2;
grid[66] = 3;
grid[4] = 4;
grid[68] = 5;
const source = { ...createSketch(), grid };
const area = selectArea(66, 0);

it('keeps the notch of a concave lasso intact when moving and erasing', () => {
    const selection = selectLasso([0, 4, 68, 65, 257, 256]);
    const marks = grid.slice();
    marks[256] = 6;
    marks[260] = 7;
    const drawing = { ...source, grid: marks };
    const moved = transformSelection(drawing, '', { ...selection, x: 8 });
    expect(moved.drawing.grid[260]).toBe(7);
    expect(moved.drawing.grid[268]).toBe(0);
    expect(moved.drawing.grid[264]).toBe(6);
    expect(moved.drawing.grid[256]).toBe(0);
    const erased = transformSelection(drawing, '', { ...selection, mode: 'Erase' });
    expect(erased.drawing.grid.filter(Boolean)).toEqual([7]);
    expect(marks[256]).toBe(6);
});

it('resizes opaque pixels before rotate and flip, reports overwritten paint and protects blank cells', () => {
    const enlarged = { ...area, scaledWidth: 6, scaledHeight: 4, mode: 'Copy' as const, x: 4 };
    const preview = transformSelection(source, '', enlarged);
    expect(preview.drawing.grid.slice(4, 10)).toEqual([1, 1, 2, 2, 0, 0]);
    expect(preview.drawing.grid[3 * 64 + 9]).toBe(3);
    expect(preview.overwrites).toBe(2);
    const rotated = transformSelection(source, '', { ...enlarged, turns: 1, flip: true });
    expect(rotated.drawing.grid[4]).toBe(3);
    expect(rotated.drawing.grid[5 * 64 + 7]).toBe(1);
    expect(rotated.drawing.grid[0]).toBe(1);
    for (const scaledWidth of [0, 1.5, 61, NaN]) {
        expect(transformSelection(source, '', { ...enlarged, scaledWidth }).drawing).toBe(source);
    }
});

it('never clears a sparse selection when shrinking would discard every painted pixel', () => {
    const sparse = selectArea(0, 130);
    const result = transformSelection(source, '', { ...sparse, scaledWidth: 1, scaledHeight: 1 });
    expect(result.error).toBeTruthy();
    expect(result.drawing).toBe(source);
});
it('rotates a reverse selection clockwise and moves it from its top left corner without mutating the source', () => {
    const preview = transformSelection(source, '', { ...area, x: 7, y: 2, turns: 1 });
    expect(preview.drawing.grid[136]).toBe(1);
    expect(preview.drawing.grid[200]).toBe(2);
    expect(preview.drawing.grid[263]).toBe(3);
    expect(preview.drawing.grid[0]).toBe(0);
    expect(grid[0]).toBe(1);
    expect(preview.overwrites).toBe(0);
});
it('copies only opaque ink, reports real conflicts and never clips a selection at the edge', () => {
    const change = { ...area, x: 4, mode: 'Copy' as const };
    const preview = transformSelection(source, '', change);
    expect(preview.drawing.grid.slice(0, 6)).toEqual([1, 2, 0, 0, 1, 2]);
    expect(preview.drawing.grid[68]).toBe(5);
    expect(preview.overwrites).toBe(1);
    expect(transformSelection(source, '', { ...change, x: 62 }).error).toBeTruthy();
    expect(transformSelection(source, '', { ...change, y: -1 }).error).toBeTruthy();
});
it('flips in place without treating the old pixels as conflicts', () => {
    const preview = transformSelection(source, '', { ...area, flip: true });
    expect(preview.drawing.grid.slice(0, 3)).toEqual([0, 2, 1]);
    expect(preview.drawing.grid[64]).toBe(3);
    expect(preview.overwrites).toBe(0);
});
it('erases on the selected layer only, revealing paint underneath', () => {
    const bottom = { ...drawingLayer('base', 1), grid };
    const top = { ...drawingLayer('eye', 2), grid: grid.map((n) => n ? 6 : 0) };
    const drawing = composeDrawing([bottom, top]);
    const result = transformSelection(drawing, 'eye', { ...area, mode: 'Erase' });
    expect(result.drawing.grid[0]).toBe(1);
    expect(result.drawing.grid[4]).toBe(6);
    expect(result.drawing.layers?.[1].grid[0]).toBe(0);
    for (const layer of [{ ...top, visible: false }, { ...top, locked: true }, bottom]) {
        expect(transformSelection(composeDrawing([layer]), 'eye', area).error).toBeTruthy();
    }
});
