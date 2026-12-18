import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    composeDrawing,
    drawingLayer,
    validDrawing
} from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import {
    addStarter,
    starterNames,
    starterVariation
} from '../../../../apps/fjordfall/src/layers/editable-starters.ts';

it('offers a repeatable set of editable silhouettes with varied outlines and colours', () => {
    expect(starterNames).toEqual(['Trout', 'Boat', 'Plane', 'Door', 'Car', 'House', 'Tree']);
    expect(starterVariation('Trout', 0)).toEqual(createTrout());
    for (const name of starterNames) {
        const original = starterVariation(name, 0);
        const next = starterVariation(name, 1);
        expect(next).toEqual(starterVariation(name, 1));
        expect(next.grid).toHaveLength(AREA);
        expect(next.grid.map(Boolean)).not.toEqual(original.grid.map(Boolean));
        expect(new Set(next.grid)).not.toEqual(new Set(original.grid));
        expect(next.grid.filter(Boolean).length).toBeGreaterThan(60);
        expect(next.grid.every((n) => Number.isInteger(n) && n >= 0 && n <= next.palette.length)).toBe(true);
    }
});
it('keeps a blank drawing simple, and adds to existing ink on a new sheet without replacing the original', () => {
    const car = starterVariation('Car', 2);
    const named = { ...car, layerName: 'Rally car' };
    expect(addStarter(createSketch(), named, 'id')).toStrictEqual(car);
    const original = { ...createTrout(), depth: 4 };
    const drawing = addStarter(original, named, 'id');
    if (typeof drawing === 'string') {
        throw new Error(drawing);
    }
    expect(drawing.layers?.[0].grid).toEqual(original.grid);
    expect(drawing.layers?.[0].depth).toBe(4);
    expect(drawing.layers?.[1].grid).toEqual(car.grid);
    expect(drawing.layers?.[1].name).toBe('Rally car');
    expect(validDrawing(drawing)).toBe(true);
});
it('retains hidden layers and refuses to flatten block edits or exceed the layer limit', () => {
    const hidden = { ...drawingLayer('a', 1), visible: false, locked: true, grid: createTrout().grid };
    const drawing = addStarter(composeDrawing([hidden]), createTrout(), 'id');
    if (typeof drawing === 'string') {
        throw new Error(drawing);
    }
    expect(drawing.layers?.[0]).toEqual(hidden);
    const full = composeDrawing(Array.from({ length: 8 }, (_, i) => drawingLayer('id' + i, i + 1)));
    expect(typeof addStarter(full, createTrout(), 'id')).toBe('string');
    expect(typeof addStarter({ ...createSketch(), overrides: { 1: 4 } }, createTrout(), 'id')).toBe('string');
});

it('keeps Shuffle from landing on a duplicate or clipping the edges of a starter', () => {
    for (const name of starterNames) {
        const previews = new Set<string>();
        for (let i = 0; i < 60; i++) {
            const { grid } = starterVariation(name, i);
            previews.add(grid.join(','));
            expect(grid.some((n, p) => n && (p % 64 === 0 || p % 64 === 63 || p < 64 || p >= 4032)), name).toBe(false);
        }
        expect(previews.size, name).toBe(60);
    }
});
