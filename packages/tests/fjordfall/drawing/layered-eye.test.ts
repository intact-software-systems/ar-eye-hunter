import { MeshLambertMaterial } from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeVolume, GRID_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { reconcileCreation } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-creation.ts';
import { sculptStroke, visibleSurface } from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { designSwimmer } from '../../../../apps/fjordfall/src/drawing/swimmer-design.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { validateParts } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const options = { flip: false, rounded: false, tail: true, fin: true, eye: true };
const pupil = 33 * GRID_SIZE + 14;
const column = [2126, 6222, 10318, 14414, 18510, 22606];
const body = { ...drawingLayer('body', 1), grid: createTrout().grid };
const detail = {
    ...drawingLayer('detail', 2),
    depth: 2,
    grid: body.grid.map((ink, i) => i === pupil ? ink : 0)
};
const drawing = composeDrawing([body, detail]);
const source = createObject({ ...createWorld('bay'), sketch: drawing }, 'trout', { x: 0, z: 0 });
const orange = { ...body, grid: body.grid.map((ink, i) => i === pupil ? 3 : ink) };
const redraw = composeDrawing([orange, detail]);
const brush = { shape: 'Brush', strength: 1, size: 1, mirror: 'Off', ink: 4 } as const;

it('hiding a suggested eye reveals the body face behind the pupil', () => {
    const item = reconcileCreation(source, redraw, drawing).after;
    const model = designSwimmer(item, options, redraw);
    const hidden = { ...model, parts: model.parts?.map((part) => part.name === 'Eye' ? { ...part, hidden: true } : part) };
    expect(validateParts(hidden)).toEqual([]);
    const material = new MeshLambertMaterial();
    const mesh = new CreationMesh(hidden, material);
    try {
        mesh.build();
        const faces = mesh.pieces.flatMap(({ surface }) => surface.faces);
        expect(column.filter((i) => faces.includes(i * 6 + 5))).toEqual([14414]);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it('separates equal inks on a rounded, flipped copy without changing the original or manual parts', () => {
    const before = structuredClone(source);
    const model = designSwimmer(source, { ...options, flip: true, rounded: true }, drawing);
    const eye = model.parts?.find((part) => part.name === 'Eye');
    expect(eye?.blocks).toEqual([18545, 22641]);
    expect(eye?.blocks).toContain(eye?.pivot);
    expect(validateParts(model)).toEqual([]);
    expect(model.sketch).not.toHaveProperty('layers');
    expect(designSwimmer(model, options, drawing)).toEqual(model);
    expect(designSwimmer(source, undefined, drawing)).toEqual(before);
    expect(source).toEqual(before);
});

it('uses the offset pupil until a new unowned block fills the gap behind it', () => {
    const back = { ...body, direction: 'Back' as const, depth: 2 };
    const surround = { ...body, id: 'surround', grid: body.grid.map((ink, i) => i === pupil ? 0 : ink) };
    const offset = composeDrawing([back, { ...detail, offset: 1 }, surround]);
    const item = createObject({ ...createWorld('bay'), sketch: offset }, 'offset', { x: 0, z: 0 });
    const model = designSwimmer(item, options, offset);
    expect(model.parts?.find((part) => part.name === 'Eye')?.blocks).toEqual([14414, 18510]);

    const sketch = sculptStroke(item.sketch, { ...brush, tool: 'Add', hits: [{ block: 6222, face: 5 }] });
    if (typeof sketch === 'string') {
        throw new Error(sketch);
    }
    const filled = designSwimmer({ ...item, sketch }, options, offset);
    expect(filled.parts?.find((part) => part.name === 'Eye')?.blocks).toEqual([2126, 6222, 10318, 14414, 18510]);
});

it.each(
    [
        { block: 2126, face: 4, remaining: [18510, 22606] },
        { block: 22606, face: 5, remaining: [18510] }
    ] as const
)('hiding Eye reveals the body after removing block $block from the pupil column', ({ block, face, remaining }) => {
    const item = createObject({ ...createWorld('bay'), sketch: redraw }, 'trout', { x: 0, z: 0 });
    const sketch = sculptStroke(item.sketch, { ...brush, tool: 'Remove', hits: [{ block, face }] });
    if (typeof sketch === 'string') {
        throw new Error(sketch);
    }
    expect(sketch.overrides[block]).toBe(0);

    const model = designSwimmer({ ...item, sketch }, options, redraw);
    const eye = model.parts?.find((part) => part.name === 'Eye');
    expect.soft(eye?.blocks).toEqual(remaining);
    expect.soft(remaining).toContain(eye?.pivot);
    expect(validateParts(model)).toEqual([]);
    const hidden = model.parts?.map((part) => ({ ...part, hidden: part.name === 'Eye' })) ?? [];
    const surface = visibleSurface(computeVolume(model.sketch), hidden);
    expect(column.filter((i) => surface.cells[i]).at(-1)).toBe(14414);
    expect(surface.cells[14414]).toBe(3);
});

it.each(['Remove', 'Paint'] as const)('preserves a layered pupil after using %s on the body', (tool) => {
    const block = 33 * GRID_SIZE + 24;
    const sketch = sculptStroke(source.sketch, { ...brush, tool, hits: [{ block, face: 4 }] });
    if (typeof sketch === 'string') {
        throw new Error(sketch);
    }
    expect(sketch.overrides[block]).toBe(tool === 'Paint' ? 4 : 0);
    const model = designSwimmer({ ...source, sketch }, options, drawing);
    expect(model.parts?.find((part) => part.name === 'Eye')?.blocks).toEqual([18510, 22606]);
    expect(model.sketch).toEqual(sketch);
});

it('keeps whole columns for flat, absent, invalid or stale ownership and omits declined eyes', () => {
    const changed = composeDrawing([{ ...body, grid: body.grid.map((ink, i) => i === 0 ? 1 : ink) }, detail]);
    const duplicate = composeDrawing([body, { ...detail, id: body.id }]);
    for (const original of [undefined, createTrout(), changed, duplicate]) {
        const model = designSwimmer(source, options, original);
        expect(model.parts?.find((part) => part.name === 'Eye')?.blocks).toEqual(column);
    }
    expect(designSwimmer(source, { ...options, eye: false }, drawing).parts?.map((part) => part.name)).toEqual(['Tail', 'Dorsal fin']);
});
