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

it('stamps a five pixel brush symmetrically and erases only the matching corners', () => {
    const stroke = { tool: 'Brush', points: [0], ink: 4, size: 5, symmetry: 'Both' } as const;
    const grid = computeStroke(createSketch().grid, stroke);
    expect(grid.filter(Boolean)).toHaveLength(36);
    expect([grid[0], grid[63], grid[4032], grid[4095]]).toEqual([4, 4, 4, 4]);
    const erased = computeStroke(grid, { ...stroke, tool: 'Eraser', size: 3, symmetry: 'Left and right' });
    expect(erased.filter(Boolean)).toHaveLength(28);
    expect([erased[0], erased[63], erased[4032], erased[4095]]).toEqual([0, 0, 4, 4]);
});
it.each(['Pencil', 'Line', 'Rectangle', 'Ellipse'] as const)('reflects the exact raster for %s across the horizontal centre', (tool) => {
    const original = createSketch().grid;
    const points = [130, 455];
    const single = computeStroke(original, { tool, points, ink: 2, size: 3 });
    const both = computeStroke(original, { tool, points, ink: 2, size: 3, symmetry: 'Top and bottom' });
    expect(both.filter(Boolean).length).toBe(single.filter(Boolean).length * 2);
    expect(both.every((ink, i) => ink === both[(63 - Math.floor(i / 64)) * 64 + i % 64])).toBe(true);
    expect(original.some(Boolean)).toBe(false);
});
it('floods from reflected seeds without crossing differently shaped boundaries', () => {
    const original = Array(4096).fill(4);
    original[0] = original[1] = original[63] = 0;
    const result = computeStroke(original, { tool: 'Fill', ink: 3, points: [0], symmetry: 'Left and right' });
    expect([result[0], result[1], result[62], result[63]]).toEqual([3, 3, 4, 3]);
});
it('widens lines and outlines but keeps the pencil precise', () => {
    const counts = ['Pencil', 'Line', 'Ellipse', 'Rectangle'] as const;
    for (const tool of counts) {
        const grid = computeStroke(createSketch().grid, { tool, points: [650], size: 5, ink: 4 });
        expect(grid.filter(Boolean)).toHaveLength(tool === 'Pencil' ? 1 : 25);
    }
});
