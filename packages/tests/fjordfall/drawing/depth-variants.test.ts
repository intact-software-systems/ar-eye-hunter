import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeToyForms } from '../../../../apps/fjordfall/src/drawing/forms/compute-toy-forms.ts';
import { depthVariants } from '../../../../apps/fjordfall/src/drawing/forms/depth-variants.ts';

function drawing(paint: (x: number, y: number) => number) {
    const grid = createSketch().grid.map((_, i) => paint(i % GRID_SIZE, Math.floor(i / GRID_SIZE)));
    return computeToyForms({ ...createSketch(), grid }, false, true).plush;
}
function layers(model: ReturnType<typeof drawing>, x: number, y: number) {
    const { cells } = computeVolume(model);
    return Array.from({ length: model.depth }, (_, z) => z).filter((z) => cells[x + y * GRID_SIZE + z * AREA]);
}
it('spreads separate tips around the body while preserving gaps, ink and the eye', () => {
    const model = drawing((x, y) => y < 10 || y > 38 || x < 16 || x > 47 ? 0 : y < 22 ? x === 31 && y === 15 ? 3 : 4 : x % 8 < 3 ? 2 : 0);
    const fan = depthVariants(model).fan!;
    const ends = [17, 25, 33, 41].map((x) => layers(fan, x, 38)[0]);
    expect(new Set(ends).size).toBeGreaterThan(2);
    expect(layers(fan, 21, 38)).toEqual([]);
    expect(fan.grid).toEqual(model.grid);
    for (let x of [17, 25, 33, 41]) {
        for (let y = 22; y <= 38; y++) {
            expect(layers(fan, x, y).some((z) => layers(fan, x, y - 1).includes(z))).toBe(true);
        }
    }
});
it('deepens just the seat even when both legs and seat use one ink', () => {
    const model = drawing((x, y) => y >= 8 && y <= 49 && x >= 10 && x < 48 && (x < 16 || y >= 30 && (y <= 34 || x >= 42)) ? 3 : 0);
    const seat = depthVariants(model).band!;
    expect(layers(seat, 30, 32).length).toBeGreaterThan(layers(model, 30, 32).length);
    expect(layers(seat, 13, 45)).toHaveLength(layers(model, 13, 45).length);
    expect(layers(seat, 30, 45)).toEqual([]);
    expect(seat.grid).toEqual(model.grid);
});
it('leaves a single thin line alone', () => {
    expect(depthVariants(drawing((x, y) => x === 2 ? 2 : 0))).toEqual({});
});
it('leaves air between the arm tips even from the side', () => {
    const model = drawing((x, y) => y < 10 || y > 48 || x < 16 || x > 47 ? 0 : y < 25 ? 4 : x % 4 < 3 ? 2 : 0);
    const fan = depthVariants(model).fan!;
    const silhouette = new Set(Array.from({ length: 32 }, (_, x) => layers(fan, x + 16, 48)).flat());
    expect([...silhouette].filter((z) => !silhouette.has(z - 1)).length).toBeGreaterThanOrEqual(3);
});
