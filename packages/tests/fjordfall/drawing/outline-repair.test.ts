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

it('fills just the tapped pocket, repairing up to two matching pixels and leaving other leaks alone', () => {
    const grid = computeStroke(frame(3, 4).grid, { tool: 'Rectangle', points: [16, 536], ink: 4 });
    grid[19] = 0;
    const stroke = { tool: 'Fill', points: [65], ink: 3 } as const;
    expect(computeStroke(grid, { ...stroke, tolerance: 1 })).toEqual(grid);
    const filled = computeStroke(grid, { ...stroke, tolerance: 2 });
    expect(filled.filter((ink) => ink === 3)).toHaveLength(49);
    expect([filled[3], filled[4], filled[19], filled[81], filled[4095]]).toEqual([13, 13, 0, 0, 0]);
    expect(computeStroke(grid, { ...stroke, tolerance: 2, points: [4095] })).toEqual(grid);
    expect(computeStroke(grid, { ...stroke, tolerance: 0 })[3]).toBe(3);
});

it('contains an interior leak while Exact reaches the whole background', () => {
    const grid = computeStroke(createSketch().grid, { tool: 'Rectangle', ink: 1, points: [650, 1950] });
    grid[660] = 0;
    const stroke = { tool: 'Fill', ink: 2, points: [1300] } as const;
    expect(computeStroke(grid, stroke).filter((ink) => ink === 2)).toHaveLength(4017);
    const guarded = computeStroke(grid, { ...stroke, tolerance: 1 });
    expect(guarded.filter((ink) => ink === 2)).toHaveLength(361);
    expect(guarded[660]).toBe(1);
    expect(guarded[0]).toBe(0);
});

it('handles reflected fills independently and refuses mismatched ink and oversized leaks', () => {
    const grid = computeStroke(frame(4).grid, { tool: 'Rectangle', points: [55, 575], ink: 4 });
    grid[59] = 0;
    const stroke = { tool: 'Fill', points: [65], ink: 3, tolerance: 1, symmetry: 'Left and right' } as const;
    const both = computeStroke(grid, stroke);
    expect(both.filter((ink) => ink === 3)).toHaveLength(98);
    expect([both[4], both[59]]).toEqual([13, 4]);
    grid[60] = 2;
    grid[3] = grid[5] = 0;
    expect(computeStroke(grid, { ...stroke, tolerance: 2 })).toEqual(grid);
});

it.each([1, 2] as const)('closes only the tapped compartment across a %i-pixel divider gap', (tolerance) => {
    const sketch = createSketch();
    const frame = computeStroke(sketch.grid, { tool: 'Rectangle', points: [650, 1950], ink: 4 });
    const grid = computeStroke(frame, { tool: 'Line', points: [660, 1940], ink: 4 });
    grid[1300] = 0;
    if (tolerance === 2) {
        grid[1364] = 0;
    }
    const stroke = { tool: 'Fill', points: [1295], ink: 6 } as const;
    const filled = computeStroke(grid, { ...stroke, tolerance });
    expect(filled.filter((ink) => ink === 6)).toHaveLength(171);
    expect([filled[1300], filled[1364], filled[1305]]).toEqual([4, 4, 0]);
    expect(computeStroke(grid, stroke)[1305]).toBe(6);
    expect(repairOutline({ ...sketch, grid }, '').gaps).toEqual([]);
});

it('leaves gaps between floating details open and unrelated seams untouched', () => {
    const frame = computeStroke(createSketch().grid, { tool: 'Rectangle', points: [650, 1950], ink: 4 });
    const middle = computeStroke(frame, { tool: 'Line', points: [660, 1940], ink: 4 });
    const grid = computeStroke(middle, { tool: 'Line', points: [665, 1945], ink: 4 });
    grid[1300] = grid[1305] = 0;
    grid[1294] = grid[1296] = 4;
    const filled = computeStroke(grid, { tool: 'Fill', points: [1295], ink: 6, tolerance: 2 });
    expect([filled[1294], filled[1295], filled[1296], filled[1300], filled[1305]]).toEqual([4, 6, 4, 4, 0]);
});

it.each([1, 2] as const)('does not add a crossbar across a closed %i-pixel-wide pocket', (tolerance) => {
    const grid = computeStroke(createSketch().grid, { tool: 'Rectangle', points: [650, 907 + tolerance], ink: 4 });
    const stroke = { tool: 'Fill', points: [715], ink: 6 } as const;
    const filled = computeStroke(grid, { ...stroke, tolerance });
    expect(filled.filter((ink) => ink === 6)).toHaveLength(3 * tolerance);
});
