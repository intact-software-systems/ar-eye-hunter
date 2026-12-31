import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { firstShape } from '../../../../apps/fjordfall/src/drawing/forms/first-shape.ts';
import { starterNames, starterVariation } from '../../../../apps/fjordfall/src/layers/editable-starters.ts';

it('respects authored starter depth until the player redraws it', () => {
    for (const name of starterNames) {
        const starter = structuredClone(starterVariation(name, 0));
        expect(firstShape(starter, starter)).toEqual(starter);
    }
    const trout = starterVariation('Trout', 0);
    const drawn = { ...trout, grid: trout.grid.map((ink, i) => i === 12 ? 3 : ink) };
    expect(firstShape(drawn, drawn).depth).toBeGreaterThan(trout.depth);
});

it('keeps a curved body full when a detached square accent sits above or below it', () => {
    const paper = createSketch();
    const centre = 23 * GRID_SIZE + 24;
    for (const top of [2, 46]) {
        const grid = paper.grid.map((_, pixel) => {
            const x = pixel % GRID_SIZE;
            const y = Math.floor(pixel / GRID_SIZE);
            if (Math.hypot(x - 24, y - 23) < 10) {
                return x < 24 ? 2 : 3;
            }
            return x < 5 && y >= top && y < top + 5 ? 7 : 0;
        });
        const drawing = { ...paper, grid };
        const shape = firstShape(drawing, drawing);
        const { cells } = computeVolume(shape);
        const column = (pixel: number) => Array.from({ length: shape.depth }, (_, z) => cells[z * AREA + pixel]).filter(Boolean);

        expect(column(centre).length).toBeGreaterThan(column(centre + 9).length);
        expect(column(centre - 9)).toContain(2);
        expect(column(top * GRID_SIZE)).toContain(7);
    }
});
