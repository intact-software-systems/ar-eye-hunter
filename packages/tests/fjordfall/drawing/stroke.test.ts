import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeStroke } from '../../../../apps/fjordfall/src/drawing/stroke.ts';

it('joins fast strokes and flood fills without crossing an edge', () => {
    const grid = computeStroke(createSketch().grid, { tool: 'Pencil', ink: 1, points: [64, 127] });
    const filled = computeStroke(grid, { tool: 'Fill', ink: 2, points: [0] });
    expect(filled.slice(0, 128)).toEqual([...Array(64).fill(2), ...Array(64).fill(1)]);
    expect(filled[128]).toBe(0);
});

it('clips the brush at corners and erases only the selected line', () => {
    const grid = computeStroke(createSketch().grid, { tool: 'Brush', ink: 4, points: [0] });
    expect(grid.filter(Boolean)).toHaveLength(4);
    const erased = computeStroke(grid, { tool: 'Eraser', ink: 2, points: [0, 64] });
    expect(erased.filter(Boolean)).toEqual([4, 4]);
});
it('keeps the centre of a reverse-dragged ellipse empty', () => {
    const grid = computeStroke(createSketch().grid, { tool: 'Ellipse', ink: 2, points: [260, 0] });
    expect([grid[2], grid[128], grid[130], grid[132], grid[258]]).toEqual([2, 2, 0, 2, 2]);
});
