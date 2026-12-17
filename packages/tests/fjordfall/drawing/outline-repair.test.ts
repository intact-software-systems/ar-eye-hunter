import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeOutlineRegions } from '../../../../apps/fjordfall/src/drawing/outline-regions.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { repairOutline } from '../../../../apps/fjordfall/src/layers/repair-outline.ts';

function frame(...holes: number[]) {
    const sketch = createSketch();
    const grid = computeStroke(sketch.grid, { tool: 'Rectangle', points: [0, 520], ink: 13 });
    for (const i of holes) {
        grid[i] = 0;
    }
    return { ...sketch, grid };
}
it('seals both leaks on a frame touching the edge so Fill stays inside', () => {
    const original = frame(4, 264);
    const { drawing, gaps } = repairOutline(original, '');
    expect(gaps).toEqual([4, 264]);
    expect(drawing).toEqual(frame());
    expect(original.grid[4]).toBe(0);
    const painted = computeStroke(drawing.grid, { tool: 'Fill', points: [65], ink: 3 });
    expect(painted.filter((n) => n === 3)).toHaveLength(49);
});
it('leaves open strokes, wide gaps, mismatched colours, and fully enclosed detail alone', () => {
    const wide = frame(3, 4, 264);
    const mismatched = frame(4);
    mismatched.grid[5] = 1;
    const detail = frame();
    for (const i of [258, 259, 261, 262]) {
        detail.grid[i] = 13;
    }
    const strokes = createSketch().grid.slice();
    for (const i of [62, 64, 66, 67, 69, 70]) {
        strokes[i] = 3;
    }
    for (const source of [wide, mismatched, detail, { ...createSketch(), grid: strokes }]) {
        expect(repairOutline(source, '').gaps).toEqual([]);
    }
});
it('previews only the editable layer, even if another layer already covers the gap', () => {
    const base = { ...drawingLayer('body', 1), grid: frame(4).grid };
    const top = { ...drawingLayer('detail', 2), grid: frame().grid, depth: 1 };
    const original = composeDrawing([base, top]);
    const preview = repairOutline(original, 'body');
    expect(preview.gaps).toEqual([4]);
    expect(preview.drawing).toEqual(composeDrawing([{ ...base, grid: frame().grid }, top]));
    for (const protectedLayer of [{ ...base, locked: true }, { ...base, visible: false }, top]) {
        const drawing = composeDrawing([protectedLayer]);
        expect(repairOutline(drawing, 'body').error).toBeTruthy();
        expect(repairOutline(drawing, 'body').drawing).toBe(drawing);
    }
});

it('only offers a body after a proposed join and never bridges a wider leak', () => {
    const source = frame(4);
    expect(computeOutlineRegions(source)).toEqual([]);
    const preview = repairOutline(source, '');
    expect(computeOutlineRegions(preview.drawing)[0].pixels).toHaveLength(49);
    expect(computeOutlineRegions(repairOutline(frame(4, 5), '').drawing)).toEqual([]);
    expect(source.grid[4]).toBe(0);
});
