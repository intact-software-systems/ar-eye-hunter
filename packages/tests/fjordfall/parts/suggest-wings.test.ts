import { expect, it } from 'vitest';

import { previewTheme } from '../../../../apps/fjordfall/src/drawing/colour-theme.ts';
import { computeDrawingIdeas } from '../../../../apps/fjordfall/src/drawing/compute-drawing-ideas.ts';
import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeOutlineOptions, toOutlineSketch } from '../../../../apps/fjordfall/src/drawing/forms/outline-options.ts';
import {
    bakedSketch,
    composeDrawing,
    drawingLayer
} from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { suggestWings } from '../../../../apps/fjordfall/src/parts/pairs/suggest-wings.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const grid = createSketch().grid.map((_, i) => i % 64 >= 22 && i % 64 < 42 && i >= 22 * 64 && i < 42 * 64 ? 5 : 0);
const body = { ...drawingLayer('body', 1), grid };
const dragon = computeDrawingIdeas(grid).find((idea) => idea.name === 'Dragon')!;
const additions = { ...drawingLayer('art', 2), grid: dragon.grid.map((ink, i) => grid[i] ? 0 : ink) };
const drawing = composeDrawing([body, additions]);
const base = createObject(createWorld('sample'), 'parts', { x: 0, z: 0 });
const item = { ...base, sketch: bakedSketch(drawing) };

it('recognises complete wings with different colours on both the block and rounded drawing', () => {
    const point = additions.grid.findIndex((ink, i) => ink && i % 64 < 22);
    const sunset = previewTheme(drawing, 'Sunset', { layer: 'art', point }).drawing;
    const [soft] = computeOutlineOptions(sunset, [], { profile: 'Soft', ink: 1, open: [], depth: 16 });
    for (const [source, sketch] of [[drawing, bakedSketch(drawing)], [sunset, toOutlineSketch(soft)]] as const) {
        const model = { ...base, sketch };
        const before = structuredClone(model);
        const pair = suggestWings(model, source)!;
        const { cells } = computeVolume(sketch);
        expect(pair.name).toBe('Wings');
        for (const side of ['Left', 'Right'] as const) {
            const { blocks } = side === 'Left' ? pair.left : pair.right;
            const expected: number[] = [];
            cells.forEach((ink, block) => {
                const x = block % 64;
                if (ink && block % AREA < 42 * 64 && (side === 'Left' ? x < 22 : x >= 42)) {
                    expected.push(block);
                }
            });
            expect(blocks).toEqual(expected);
            const root = pair.roots[side === 'Left' ? 0 : 1];
            expect(blocks).toContain(root);
            expect(root % 64).toBe(side === 'Left' ? 21 : 42);
            expect(cells[root + (side === 'Left' ? 1 : -1)]).toBe(5);
        }
        expect(model).toEqual(before);
    }
});

it('leaves unsupported, locked and partly assigned artwork alone', () => {
    const wing = additions.grid.findIndex((ink, i) => ink && i % 64 < 22);
    const part = createPart({ id: 'taken', name: 'Taken', blocks: [wing], light: base.light });
    expect(suggestWings({ ...item, parts: [part] }, drawing)).toBeUndefined();
    const bodyBlocks = Array.from(computeVolume(item.sketch).cells.keys()).filter((block) => grid[block % AREA]);
    const support = createPart({ id: 'body', name: 'Support', blocks: bodyBlocks, light: base.light });
    expect(suggestWings({ ...item, parts: [support] }, drawing)).toBeUndefined();
    expect(suggestWings(item, composeDrawing([body, { ...additions, locked: true }]))).toBeUndefined();
    expect(suggestWings(item, undefined)).toBeUndefined();
    const floating = composeDrawing([additions]);
    expect(suggestWings({ ...base, sketch: bakedSketch(floating) }, floating)).toBeUndefined();
});
