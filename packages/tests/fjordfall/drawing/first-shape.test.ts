import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE,
    type Sketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { firstShape } from '../../../../apps/fjordfall/src/drawing/forms/first-shape.ts';
import { shapePresets } from '../../../../apps/fjordfall/src/drawing/forms/shape-presets.ts';
import { starterNames, starterVariation } from '../../../../apps/fjordfall/src/layers/editable-starters.ts';

interface ShapedDrawing {
    readonly shape: Sketch;
    layers(x: number, y: number): number[];
}

it('respects authored starter depth until the player redraws it', () => {
    for (const name of starterNames) {
        const starter = structuredClone(starterVariation(name, 0));
        expect(firstShape(starter, starter)).toEqual(starter);
    }
    const trout = starterVariation('Trout', 0);
    const drawn = { ...trout, grid: trout.grid.map((ink, i) => i === 12 ? 3 : ink) };
    expect(firstShape(drawn, drawn).depth).toBeGreaterThan(trout.depth);
});

it.each([2, 46])('keeps a curved body full beside a detached square accent at row %i', (top) => {
    const { layers } = shapedDrawing((x, y) => {
        if (Math.hypot(x - 24, y - 23) < 10) {
            return x < 24 ? 2 : 3;
        }
        return x < 5 && y >= top && y < top + 5 ? 7 : 0;
    });
    expect(layers(24, 23).length).toBeGreaterThan(layers(33, 23).length);
});

function shapedDrawing(paint: (x: number, y: number) => number): ShapedDrawing {
    const paper = createSketch();
    const grid = paper.grid.map((_, pixel) => paint(pixel % GRID_SIZE, Math.floor(pixel / GRID_SIZE)));
    const drawing = { ...paper, grid };
    const shape = firstShape(drawing, drawing);
    const { cells } = computeVolume(shape);
    function layers(x: number, y: number) {
        return Array.from({ length: shape.depth }, (_, z) => z).filter((z) => cells[z * AREA + y * GRID_SIZE + x]);
    }
    expect(grid.map((_, pixel) => {
        const front = layers(pixel % GRID_SIZE, Math.floor(pixel / GRID_SIZE)).at(-1);
        return front === undefined ? 0 : cells[front * AREA + pixel];
    })).toEqual(grid);
    expect(shapePresets(shape).find((choice) => choice.active)?.sketch).toEqual(shape);
    return { shape, layers };
}

it.each([0, 2, 4])('projects the pitched roof on both faces of a filled house with %i pixels of side overhang', (overhang) => {
    const { shape, layers } = shapedDrawing((x, y) => {
        if (y < 25) {
            return Math.abs(x - 30) <= y - 10 ? 3 : 0;
        }
        if (!overhang && y === 47 && Math.abs(x - 30) <= 1) {
            return 4;
        }
        if (Math.abs(x - 30) > 14 - overhang || y > 46) {
            return 0;
        }
        return x >= 28 && x <= 32 && y >= 35 ? 4 : 7;
    });
    const wall = layers(22, 34);
    expect(wall.length).toBeGreaterThan(10);
    expect(layers(30, 44)).toEqual(wall);
    expect(layers(30, 10)[0]).toBeLessThan(wall[0]);
    expect(layers(16, 24).at(-1)).toBeGreaterThan(wall.at(-1)!);
    const active = shapePresets(shape).find((choice) => choice.active)!;
    const resized = shapePresets({ ...shape, depth: 10, overrides: {} }).find((choice) => choice.name === active.name)!;
    const { cells } = computeVolume(resized.sketch);
    expect(cells[24 * GRID_SIZE + 16]).toBe(3);
    expect(cells[34 * GRID_SIZE + 22]).toBe(0);
    expect(shapePresets({ ...shape, overrides: { ...shape.overrides, [AREA * shape.depth]: 1 } })).toEqual([]);
    for (const manual of [{ depth: 4 }, { overrides: { 0: 2 } }, { faceInks: { 0: 2 } }]) {
        const authored = { ...createSketch(), grid: shape.grid, ...manual };
        expect(firstShape(authored, authored)).toEqual(authored);
    }
});

it('projects a freehand roof over wobbly walls and an uneven baseline without losing paint', () => {
    const roofEdges = [1, 2, 3, 4, 5, 7, 9, 10, 12, 13, 14, 15, 15, 15, 15];
    const { shape, layers } = shapedDrawing((x, y) => {
        const distance = Math.abs(x - 31);
        if (y <= 28) {
            return y >= 14 && distance <= roofEdges[y - 14] ? 3 : 0;
        }
        if (y > 45 || (y === 45 && (x < 30 || x > 38))) {
            return 0;
        }
        const left = y >= 42 || y === 34 || y === 35 ? 20 : 19;
        const right = y >= 43 || y === 35 ? 42 : 43;
        if (x < left || x > right) {
            return 0;
        }
        if (y >= 30 && y <= 35 && ((x >= 23 && x <= 27) || (x >= 36 && x <= 40))) {
            return 5;
        }
        return y >= 34 && y <= 43 && x >= 29 && x <= 34 ? 3 : 7;
    });
    const wall = layers(20, 38);
    expect(wall.length).toBeGreaterThan(10);
    expect(layers(31, 38)).toEqual(wall);
    expect(layers(42, 31)).toEqual(wall);
    expect(layers(33, 45)).toEqual(wall);
    expect(layers(16, 28)[0]).toBeLessThan(wall[0]);
    expect(layers(31, 14).at(-1)).toBeGreaterThan(wall.at(-1)!);
    expect(shapePresets(shape).find((choice) => choice.active)?.name).toBe('Drawn');
    const resized = shapePresets({ ...shape, depth: 8, overrides: {} }).find((choice) => choice.name === 'Drawn')!;
    const { cells } = computeVolume(resized.sketch);
    expect(cells[28 * GRID_SIZE + 16]).toBe(3);
    expect(cells[38 * GRID_SIZE + 20]).toBe(0);
    expect(shapePresets(resized.sketch).find((choice) => choice.active)?.name).toBe('Drawn');
});

it('keeps a five-row wall below flush eaves even when a wide door runs two rows past the base', () => {
    const { layers } = shapedDrawing((x, y) => {
        const distance = Math.abs(x - 30);
        if (y < 16) {
            return distance <= y ? 3 : 0;
        }
        if (distance <= 5 && y < 23) {
            return 4;
        }
        return distance <= 15 && y < 21 ? 7 : 0;
    });
    expect(layers(15, 15).length).toBeGreaterThan(layers(15, 16).length);
    expect(layers(15, 16)).toEqual(layers(30, 22));
});

it('keeps a squat dome with a painted face curved over its nearly vertical sides', () => {
    const { layers } = shapedDrawing((x, y) => {
        const distance = Math.abs(x - 30);
        if (y > 33 || y < 12 || (y < 22 && (distance / 15) ** 2 + ((22 - y) / 10) ** 2 > 1)) {
            return 0;
        }
        if (distance > (y > 30 ? 44 - y : 15)) {
            return 0;
        }
        return y === 23 && distance === 5 ? 1 : 4;
    });
    expect(layers(30, 23).length).toBeGreaterThan(layers(44, 23).length);
});

it('rounds a creature with a square crest and fans its thin curling arms without breaking their roots', () => {
    const { layers } = shapedDrawing((x, y) => {
        if (x >= 26 && x <= 35 && y >= 4 && y <= 13) {
            return 3;
        }
        if (Math.hypot(x - 30, y - 22) < 13) {
            return x === 33 && y === 21 ? 1 : 4;
        }
        if (y >= 30 && y <= 50 && [23, 30, 37].includes(x)) {
            return 4;
        }
        return y === 50 && x >= 18 && x < 23 || x === 18 && y >= 46 && y < 50 ? 4 : 0;
    });
    expect(layers(30, 22).length).toBeGreaterThan(10);
    expect(layers(30, 22).length).toBeGreaterThan(layers(19, 22).length);
    expect(layers(18, 46).length).toBeGreaterThanOrEqual(2);
    expect(layers(18, 46).length).toBeLessThanOrEqual(4);
    expect(layers(23, 48).at(-1)).toBeLessThan(layers(37, 48)[0]);
    for (let y = 30; y <= 50; y++) {
        expect(layers(23, y).some((z) => layers(23, y - 1).includes(z))).toBe(true);
    }
});

it.each([false, true])('curves a round body from centre to rim with a square corner present = %s', (corner) => {
    const { shape, layers } = shapedDrawing((x, y) => {
        if (corner && x >= 18 && x <= 32 && y >= 18 && y <= 32) {
            return 6;
        }
        return Math.hypot(x - 32, y - 32) <= 14 ? 3 : 0;
    });
    const centre = layers(32, 32).length;
    expect(layers(39, 32).length).toBeLessThan(centre);
    const shoulder = layers(42, 32).length;
    expect(centre).toBeGreaterThan(12);
    expect(shoulder).toBeLessThan(centre);
    expect(shoulder).toBeGreaterThan(centre * .55);
    expect(layers(45, 32).length).toBeLessThan(shoulder);

    const block = shapePresets(shape).find((choice) => choice.name === 'Block')!.sketch;
    expect(shapePresets(block).find((choice) => choice.name === 'Drawn')?.sketch).toEqual(shape);
    const resized = shapePresets({ ...block, depth: 10 }).find((choice) => choice.name === 'Drawn')!.sketch;
    const { cells } = computeVolume(resized);
    expect(cells[32 * GRID_SIZE + 32]).toBe(corner ? 6 : 3);
    expect(cells[32 * GRID_SIZE + 42]).toBe(0);
    expect(cells[5 * AREA + 32 * GRID_SIZE + 42]).toBe(3);
});

it('keeps a deliberate box square and a single brush line thin', () => {
    const box = shapedDrawing((x, y) => x < 24 && y < 24 ? 3 : 0);
    expect(box.layers(0, 0)).toEqual(box.layers(12, 12));
    expect(box.shape.depth).toBe(createSketch().depth);
    const line = shapedDrawing((x, y) => x === 20 && y < 30 ? 2 : 0);
    expect(line.shape.depth).toBe(1);
});

it('keeps the full straight legs and diagonal of a right triangle equally deep', () => {
    const triangle = shapedDrawing((x, y) => x + y <= 24 ? 4 : 0);
    expect(triangle.shape.depth).toBe(6);
    expect(triangle.layers(12, 12)).toEqual(triangle.layers(0, 0));
});

it.each([18, 20, 21, 44, 45])('keeps the apex of a %i-row stepped triangle thinner than its body', (height) => {
    const triangle = shapedDrawing((x, y) => y < height && Math.abs(x - 30) <= Math.floor(y / 3) ? 4 : 0);
    expect(triangle.layers(30, 0).length).toBeLessThan(triangle.layers(30, height - 5).length);
});

it('keeps a stepped dome rounded above a short straight middle', () => {
    const radii = [0, 4, 6, 7, 7, 8, 8, 8, 8, 8, 8, 8, 8, 7, 6, 5];
    const { layers } = shapedDrawing((x, y) => Math.abs(x - 30) <= radii[y] ? 3 : 0);
    expect(layers(30, 0).length).toBeLessThan(layers(30, 8).length);
});

it('projects the roof on a small house with three distinct steps above the walls', () => {
    const radii = [1, 2, 3, 4, 4, 4, 4, 4, 4, 4];
    const { layers } = shapedDrawing((x, y) => Math.abs(x - 30) <= radii[y] ? 3 : 0);
    expect(layers(30, 3).length).toBeGreaterThan(layers(30, 4).length);
});

it('keeps both eaves of a steep stepped roof above a short straight wall', () => {
    const { layers } = shapedDrawing((x, y) => {
        const radius = y < 26 ? Math.floor(y / 2) : 10;
        return y < 31 && Math.abs(x - 30) <= radius ? 3 : 0;
    });
    expect(layers(18, 25).length).toBeGreaterThan(layers(20, 26).length);
    expect(layers(42, 25)).toEqual(layers(18, 25));
});

it('keeps the roof above a wall that wobbles near the top and finishes straight', () => {
    const { layers } = shapedDrawing((x, y) => {
        if (y <= 12) {
            return Math.abs(x - 30) <= y ? 3 : 0;
        }
        const left = y === 17 ? 22 : 20;
        return y < 29 && x >= left && x <= 40 ? 7 : 0;
    });
    expect(layers(30, 12).length).toBeGreaterThan(layers(30, 13).length);
    expect(layers(30, 13)).toEqual(layers(30, 27));
});

it('offers the Car starter’s Drawn profile without applying it automatically', () => {
    const car = starterVariation('Car', 0);
    const drawn = shapePresets(firstShape(car, car)).find((choice) => choice.name === 'Drawn');
    expect(drawn?.active).toBe(false);
    const choices = shapePresets(drawn!.sketch);
    expect(choices.find((choice) => choice.active)?.name).toBe('Drawn');
    expect(choices.find((choice) => choice.name === 'Block')?.sketch).toEqual(car);
});
