import { expect, it } from 'vitest';

import { StrokePath } from '../../../../apps/fjordfall/src/drawing/board/stroke-path.ts';
import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';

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

it('interpolates pen pressure over sparse brush samples, including mirrored erasure', () => {
    const points = [8 + 16 * 64, 48 + 16 * 64];
    const stroke = { tool: 'Brush', points, ink: 3, size: 9, pressures: [.02, 1], symmetry: 'Top and bottom' } as const;
    const painted = computeStroke(createSketch().grid, stroke);
    const count = (x: number) => painted.filter((value, index) => index % 64 === x && value).length;
    expect([count(8), count(28), count(48)]).toEqual([2, 10, 18]);
    expect(painted.slice(points[0], points[1] + 1).every(Boolean)).toBe(true);
    expect(computeStroke(painted, { ...stroke, tool: 'Eraser' }).some(Boolean)).toBe(false);
    expect(computeStroke(createSketch().grid, { ...stroke, points: points.slice().reverse(), pressures: [1, .02] })).toEqual(painted);
});

it('uses a nine pixel default maximum for pressure, bounds samples and keeps fixed tools precise', () => {
    const grid = createSketch().grid;
    const dab = { tool: 'Brush', points: [32 * 64 + 32], ink: 4 } as const;
    for (const [pressure, count] of [[0, 1], [.5, 25], [1, 81], [-1, 1], [2, 81]]) {
        expect(computeStroke(grid, { ...dab, pressures: [pressure] }).filter(Boolean)).toHaveLength(count);
    }
    for (const tool of ['Pencil', 'Line', 'Rectangle', 'Ellipse', 'Fill'] as const) {
        const stroke = { ...dab, tool, size: 7 };
        expect(computeStroke(grid, { ...stroke, pressures: [0] })).toEqual(computeStroke(grid, stroke));
    }
    expect(computeStroke(grid, { ...dab, size: 1, pressures: [1] }).filter(Boolean)).toHaveLength(1);
});

it('bounds samples while resting the pen without losing arrival, peak or departure width', () => {
    const path = new StrokePath(1000, .1);
    path.append(1020, .2);
    path.append(1020, 1);
    for (let index = 0; index < 200; index++) {
        path.append(1020, index % 2 ? .3 : .5);
    }
    path.append(1040, .4);
    expect(path.points).toEqual([1000, 1020, 1020, 1020, 1040]);
    expect(path.pressures).toEqual([.1, .2, 1, .3, .4]);
});

it('steadies brush jitter while retaining both endpoints and the exact pencil raster', () => {
    const grid = createSketch().grid;
    const points = Array.from({ length: 33 }, (_, i) => 650 + i + i % 2 * 64);
    const stroke = { points, ink: 3, tool: 'Brush', size: 1 } as const;
    const steady = computeStroke(grid, { ...stroke, steady: true });
    expect(steady[650]).toBe(3);
    expect(steady[682]).toBe(3);
    expect(Math.max(steady.slice(640, 704).filter(Boolean).length, steady.slice(704, 768).filter(Boolean).length)).toBeGreaterThan(30);
    const exact = computeStroke(grid, stroke);
    expect(exact.slice(640, 704).filter(Boolean)).toHaveLength(17);
    expect(computeStroke(grid, { ...stroke, tool: 'Pencil', steady: true, taper: true, curve: true, join: true })).toEqual(exact);
    expect(computeStroke(exact, { ...stroke, tool: 'Eraser', steady: true, taper: true, curve: true, join: true })).toEqual(grid);
});

it('bows a line through the drag excursion, including its mirrored copy', () => {
    const grid = createSketch().grid;
    const stroke = { tool: 'Line', ink: 5, points: [650, 1300, 670] } as const;
    const straight = computeStroke(grid, stroke);
    expect(straight[660]).toBe(5);
    expect(straight[1300]).toBe(0);
    const curved = computeStroke(grid, { ...stroke, curve: true, symmetry: 'Top and bottom' });
    expect([curved[650], curved[1300], curved[670], curved[660], curved[43 * 64 + 20]]).toEqual([5, 5, 5, 0, 5]);
    expect(curved[15 * 64 + 15]).toBe(0);
});

it('tapers sparse finger and pen strokes by distance, keeping pressure at the centre', () => {
    const grid = createSketch().grid;
    const stroke = { tool: 'Brush', ink: 5, size: 9, points: [650, 690], taper: true } as const;
    const finger = computeStroke(grid, stroke);
    const pen = computeStroke(grid, { ...stroke, pressures: [.5, .5] });
    function widths(grid: number[]) {
        return [10, 30, 50].map((x) => grid.filter((ink, i) => ink && i % 64 === x).length);
    }
    expect(widths(finger)).toEqual([1, 9, 1]);
    expect(widths(pen)).toEqual([1, 5, 1]);
    const dab = { ...stroke, points: [650] };
    expect(computeStroke(grid, dab)).toEqual(computeStroke(grid, { ...dab, taper: false }));
});

it.each(['Line', 'Brush'] as const)('joins both %s ends across short matching gaps but never across foreign paint or row edges', (tool) => {
    const grid = createSketch().grid.slice();
    grid[647] = grid[672] = grid[704] = 5;
    const stroke = { tool, ink: 5, size: 1, points: [650, 670], join: true };
    expect(computeStroke(grid, stroke).slice(647, 673).every(Boolean)).toBe(true);
    grid[649] = 2;
    grid[672] = 3;
    const protectedMarks = computeStroke(grid, stroke);
    expect([protectedMarks[648], protectedMarks[649], protectedMarks[671]]).toEqual([0, 2, 0]);
    expect(computeStroke(grid, { ...stroke, points: [690, 701] })[702]).toBe(0);
});

it.each(['Line', 'Brush'] as const)('mirrors diagonal %s joins and tied destinations on both axes', (tool) => {
    const grid = createSketch().grid.slice();
    for (const row of [12, 51]) {
        for (const column of [11, 52, 14, 49, 16, 47]) {
            grid[row * 64 + column] = 4;
        }
    }
    const stroke = { tool, size: 1, points: [650, 655], ink: 4, join: true, symmetry: 'Both' } as const;
    const joined = computeStroke(grid, stroke);
    expect(joined.slice(704, 768).filter(Boolean)).toHaveLength(4);
    expect(joined.every((ink, i) => ink === joined[i ^ 63] && ink === joined[i ^ 4032])).toBe(true);
    grid[12 * 64 + 52] = 0;
    grid[52 * 64 + 11] = 3;
    const protectedMarks = computeStroke(grid, stroke);
    expect(protectedMarks.slice(704 + 52, 704 + 54)).toEqual([0, 0]);
    expect(protectedMarks[52 * 64 + 11]).toBe(3);
});
