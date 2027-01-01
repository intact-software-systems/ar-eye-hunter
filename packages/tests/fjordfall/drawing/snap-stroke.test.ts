import { expect, it } from 'vitest';

import { computeStroke, type Stroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';

const blank = Array<number>(4096).fill(0);
function cells(...points: [number, number][]) {
    return points.map(([x, y]) => 64 * y + x);
}

it.each(
    [
        { tool: 'Pencil', points: cells([6, 9], [18, 8], [36, 10]), step: 1 },
        { tool: 'Brush', points: cells([6, 9], [5, 19], [7, 39]), step: 64 },
        { tool: 'Line', points: cells([6, 9], [8, 19], [36, 40]), step: 65 }
    ] as const
)('aligns a near-axis or diagonal $tool stroke', ({ tool, points, step }) => {
    const grid = computeStroke(blank, { tool, points, ink: 4, size: 1, snap: true });
    expect(grid.filter(Boolean)).toHaveLength(31);
    for (let i = 0; i <= 30; i++) {
        expect(grid[582 + i * step]).toBe(4);
    }
});

it.each(['Rectangle', 'Ellipse'] as const)('fits a reversed near-square %s inside the paper', (tool) => {
    const grid = computeStroke(blank, { tool, points: cells([20, 21], [0, 0]), ink: 2, snap: true });
    expect(grid.filter(Boolean)).not.toHaveLength(0);
    expect(grid.some((ink, i) => ink && (i % 64 > 20 || i < 64))).toBe(false);
    expect(grid.slice(64, 128)).toContain(2);
    expect(grid[10 * 64 + 10]).toBe(0);
});

it('closes rough square edges without losing brush width or symmetry', () => {
    const points = cells([5, 5], [14, 6], [25, 5], [24, 15], [25, 25], [16, 24], [5, 25], [6, 13], [5, 6]);
    const grid = computeStroke(blank, { tool: 'Brush', points, ink: 3, symmetry: 'Left and right', snap: true });
    expect(grid.filter(Boolean)).toHaveLength(2 * (23 * 23 - 17 * 17));
    for (const y of [4, 5, 6, 24, 25, 26]) {
        expect(grid.slice(y * 64 + 4, y * 64 + 27)).toEqual(Array(23).fill(3));
    }
});

it('rounds a rough circle without filling its centre', () => {
    const points = cells([20, 10], [27, 12], [30, 20], [28, 27], [20, 30], [13, 27], [10, 20], [13, 13], [19, 10]);
    const grid = computeStroke(blank, { tool: 'Pencil', points, ink: 3, size: 9, snap: true });
    expect(grid[20 * 64 + 20]).toBe(0);
    expect(grid[12 * 64 + 27]).toBe(0);
    expect(grid[13 * 64 + 27]).toBe(3);
    expect(grid.filter(Boolean).length).toBeLessThan(90);
});

it.each([
    { shape: 'diagonal hook', points: cells([1, 1], [56, 56], [59, 53], [58, 52]) },
    { shape: 'horizontal hook', points: cells([1, 10], [61, 10], [61, 13], [60, 13]) },
    { shape: 'closely sampled hook', points: cells([1, 10], [61, 10], [61, 11], [61, 12], [61, 13], [60, 13]) },
    { shape: 'small diamond', points: cells([32, 28], [36, 32], [32, 36], [28, 32], [32, 28]) }
])('keeps every cell of a $shape with Snap on', ({ points }) => {
    const stroke: Stroke = { tool: 'Pencil', points, ink: 3 };
    expect(computeStroke(blank, { ...stroke, snap: true })).toEqual(computeStroke(blank, stroke));
});

it.each<Stroke>([
    { tool: 'Pencil', ink: 3, points: cells([2, 5], [30, 5], [38, 8], [39, 18], [31, 22], [27, 16]) },
    { tool: 'Pencil', ink: 3, points: cells([5, 5], [25, 5], [25, 25], [14, 15], [5, 25], [5, 5]) },
    { tool: 'Line', ink: 3, curve: true, points: cells([6, 9], [18, 8], [36, 10]) },
    { tool: 'Brush', ink: 3, pressures: [0, 1, 0], points: cells([6, 9], [18, 8], [36, 10]) },
    { tool: 'Brush', ink: 3, taper: true, points: cells([6, 9], [18, 8], [36, 10]) },
    { tool: 'Eraser', ink: 3, points: cells([6, 9], [18, 8], [36, 10]) },
    { tool: 'Pencil', ink: 3, points: [65] }
])('preserves deliberate $tool marks and width variation with Snap on', (stroke) => {
    const original = Array<number>(4096).fill(1);
    expect(computeStroke(original, { ...stroke, snap: true })).toEqual(computeStroke(original, stroke));
});
