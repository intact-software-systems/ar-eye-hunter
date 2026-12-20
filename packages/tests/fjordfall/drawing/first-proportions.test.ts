import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { firstShape } from '../../../../apps/fjordfall/src/drawing/forms/first-shape.ts';

function firstColumns(paint: (x: number, y: number) => number) {
    const paper = createSketch();
    const grid = paper.grid.map((_, pixel) => paint(pixel % GRID_SIZE, Math.floor(pixel / GRID_SIZE)));
    const drawing = { ...paper, grid };
    const model = firstShape(drawing, drawing);
    const { cells } = computeVolume(model);
    const column = (pixel: number) => Array.from({ length: model.depth }, (_, z) => cells[pixel + z * AREA]).filter(Boolean);
    expect(grid.map((_, pixel) => column(pixel).at(-1) ?? 0)).toEqual(grid);
    return (x: number, y: number) => column(y * GRID_SIZE + x).length;
}

it('keeps a broad painted fin thin above a deep belly without closing holes or losing a loose dot', () => {
    const depth = firstColumns((x, y) => {
        if (x === 8 && y === 12) {
            return 6;
        }
        if (y <= 24 && Math.hypot(x - 30, y - 17) < 11) {
            return 2;
        }
        const shell = Math.hypot((x - 30) * .6, y - 35);
        return shell < 14 && Math.hypot(x - 16, y - 35) > 2 ? 7 : 0;
    });
    expect(depth(30, 35)).toBeGreaterThan(10);
    expect(depth(30, 17)).toBeLessThanOrEqual(4);
    expect(depth(30, 24)).toBeGreaterThan(depth(30, 17));
});

it('tapers both marked wings and leaves the central spine thicker', () => {
    const depth = firstColumns((x, y) => {
        if (x === 62 && y === 3) {
            return 9;
        }
        if (Math.abs(x - 30) < 2 && y > 10 && y < 50) {
            return 12;
        }
        if (x === 43 && y === 32) {
            return 3;
        }
        return Math.hypot(Math.abs(x - 30) - 13, y - 30) < 13 ? 5 : 0;
    });
    expect(depth(43, 32)).toBeLessThanOrEqual(4);
    expect(depth(17, 32)).toEqual(depth(43, 32));
    expect(depth(30, 30)).toBeGreaterThan(depth(43, 32));
});
