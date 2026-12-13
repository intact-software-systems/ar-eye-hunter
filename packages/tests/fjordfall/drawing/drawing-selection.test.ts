import { expect, it } from 'vitest';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { selectArea, transformSelection } from '../../../../apps/fjordfall/src/layers/drawing-selection.ts';

const grid = createSketch().grid.slice();
grid[0] = 1;
grid[1] = 2;
grid[66] = 3;
grid[4] = 4;
grid[68] = 5;
const source = { ...createSketch(), grid };
const area = selectArea(66, 0);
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
