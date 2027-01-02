import { expect, it } from 'vitest';

import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createSpaceDrawing } from '../../../../apps/fjordfall/src/drawing/sculpt/space/space-guide.ts';
import { computeSpatialBlocks, drawSpatialStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/space/spatial-stroke.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const centre = 32 * 64 + 32;
const front = centre + 5 * 4096;
const sketch = createSketch();
const item = {
    ...createObject(createWorld('fjord'), 'bird', { x: 0, z: 0 }),
    sketch: { ...sketch, grid: sketch.grid.map((_, i) => i === centre ? 4 : 0) }
};
const { protectedBlock } = createSpaceDrawing(item, undefined);
const pencil = { item, ink: 3, tool: 'Pencil' } as const;
const brush = { item, ink: 3, tool: 'Brush' } as const;
const volume = computeVolume(item.sketch);

it('draws a face-connected diagonal in all three axes without growing the original column', () => {
    const end = front + 4 - 3 * 64 + 2 * 4096;
    const points = [front, end];
    const original = structuredClone(item);
    const result = drawSpatialStroke({ ...pencil, points }, protectedBlock);
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(item).toEqual(original);
    expect(result.sketch.depth).toBe(8);
    const { cells, count } = computeVolume(result.sketch);
    expect(cells[front]).toBe(4);
    expect(cells[end]).toBe(3);
    expect(cells[centre + 7 * 4096]).toBe(0);
    expect(count).toBe(6 + 4 + 3 + 2);

    const reached = new Set([front]);
    for (const block of reached) {
        for (const step of [1, -64, 4096]) {
            if (cells[block + step] === 3) {
                reached.add(block + step);
            }
        }
    }
    expect(reached.size).toBe(10);
    expect(reached).toEqual(computeSpatialBlocks({ ...pencil, points }, volume));
    expect(computeSpatialBlocks({ ...pencil, points: [end, front] }, volume)).toEqual(reached);
});

it('supports a free pencil dot and a round brush with one block of thickness in each direction', () => {
    const dot = front + 10;
    const points = [dot];
    const fine = drawSpatialStroke({ ...pencil, points }, protectedBlock);
    const broad = drawSpatialStroke({ ...brush, points }, protectedBlock);
    if (typeof fine === 'string' || typeof broad === 'string') {
        throw Error('Expected both tools to draw in free space');
    }
    const thin = computeVolume(fine.sketch);
    expect(thin.count).toBe(7);
    expect(thin.cells[dot]).toBe(3);
    const thick = computeVolume(broad.sketch);
    const expected = [dot, dot - 1, dot + 1, dot - 64, dot + 64, dot - 4096, dot + 4096];
    expect(computeSpatialBlocks({ ...brush, points }, volume)).toEqual(new Set(expected));
    expect(expected.map((block) => thick.cells[block])).toEqual([3, 3, 3, 3, 3, 3, 3]);
    expect(thick.count).toBe(13);
    expect(broad.sketch.depth).toBe(7);
});

it('clips the brush at all six walls and never wraps into the next row or plane', () => {
    expect(computeSpatialBlocks({ ...brush, points: [0] }, volume)).toEqual(new Set([0, 1, 64, 4096]));
    expect(computeSpatialBlocks({ ...brush, points: [65535] }, volume)).toEqual(new Set([65535, 65534, 65471, 61439]));
    const points = [0, 4096 * 15];
    const result = drawSpatialStroke({ ...brush, points }, protectedBlock);
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells, count } = computeVolume(result.sketch);
    expect(count).toBe(6 + 3 * 16);
    expect(cells[4095]).toBe(0);
    expect(cells[4032]).toBe(0);
    expect(cells[15 * 4096]).toBe(3);
});

it('retraces a corner-to-corner diagonal through the same faces in both directions', () => {
    const corner = 1 + 64 + 4096;
    const outward = computeSpatialBlocks({ ...pencil, points: [0, corner] }, volume);
    if (typeof outward === 'string') {
        throw Error(outward);
    }
    expect(outward.size).toBe(4);
    expect(computeSpatialBlocks({ ...pencil, points: [corner, 0, corner] }, volume)).toEqual(outward);
});

it('crosses an occupied block without overwriting existing colour', () => {
    const points = [front + 2, front - 1, front + 2];
    const result = drawSpatialStroke({ ...pencil, points }, protectedBlock);
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells, count } = computeVolume(result.sketch);
    expect(count).toBe(9);
    expect([...cells.slice(front - 1, front + 3)]).toEqual([3, 4, 3, 3]);
    expect(drawSpatialStroke({ ...pencil, item: result, points }, protectedBlock)).toMatch(/empty/i);
});

it('rejects the whole stroke if even the brush edge touches a locked layer or hidden part', () => {
    const layer = { ...drawingLayer('bird', 1), locked: true, grid: item.sketch.grid };
    const source = composeDrawing([layer]);
    const points = [front + 5, front + 2];
    const layerGuard = createSpaceDrawing(item, source).protectedBlock;
    expect(drawSpatialStroke({ ...brush, points }, layerGuard)).toMatch(/layer/i);
    const part = createPart({ id: 'pin', blocks: [front], name: 'Pin', light: item.light });
    const hidden = { ...item, parts: [{ ...part, hidden: true }] };
    const hiddenGuard = createSpaceDrawing(hidden, undefined).protectedBlock;
    expect(drawSpatialStroke({ ...pencil, item: hidden, tool: 'Brush', points }, hiddenGuard)).toMatch(/part/i);
    expect(drawSpatialStroke({ ...pencil, item: hidden, points: [front, front + 3] }, hiddenGuard)).toMatch(/part/i);
    expect(item.sketch.overrides).toEqual({});
});

it('keeps editable and locked layers distinct through repeated additions in one session', () => {
    const locked = 2 * 64 + 7;
    const source = composeDrawing([
        { ...drawingLayer('wing', 1), locked: true, grid: sketch.grid.map((_, i) => i === locked ? 6 : 0) },
        { ...drawingLayer('bird', 2), grid: sketch.grid.map((_, i) => i === centre || i === centre - 2 ? 4 : 0) }
    ]);
    const original = { ...item, sketch: source };
    const { protectedBlock } = createSpaceDrawing(original, source);
    const first = drawSpatialStroke({ ...pencil, item: original, points: [front, front + 4096] }, protectedBlock);
    if (typeof first === 'string') {
        throw Error(first);
    }
    const second = drawSpatialStroke({ ...pencil, item: first, points: [front - 2, front - 2 + 4096] }, protectedBlock);
    if (typeof second === 'string') {
        throw Error(second);
    }
    const { cells } = computeVolume(second.sketch);
    expect([cells[front + 4096], cells[front - 2 + 4096], cells[locked]]).toEqual([3, 3, 6]);
    expect(drawSpatialStroke({ ...pencil, item: second, points: [locked, locked + 1] }, protectedBlock)).toMatch(/layer/i);

    const reopened = createSpaceDrawing(second, source);
    expect(drawSpatialStroke({ ...pencil, item: second, points: [front, front + 1] }, reopened.protectedBlock)).toMatch(/layer/i);
});

it('keeps hidden depth edits and exposed face paint intact', () => {
    const hidden = { ...item, sketch: { ...item.sketch, overrides: { [front + 4096]: 5 } } };
    const painted = { ...item, sketch: { ...item.sketch, faceInks: { [front * 6 + 5]: 6 } } };
    const points = [front, front + 4096];
    expect(drawSpatialStroke({ ...pencil, item: hidden, points }, protectedBlock)).toMatch(/hidden/i);
    expect(drawSpatialStroke({ ...pencil, item: painted, points }, protectedBlock)).toMatch(/paint/i);
    expect(drawSpatialStroke({ ...pencil, item: painted, points: [front, front + 1] }, protectedBlock)).toMatchObject({
        sketch: { faceInks: painted.sketch.faceInks }
    });
});

it('rejects empty and invalid samples or colours before interpolating or changing the drawing', () => {
    for (const points of [[], [1, -1], [1, 65536], [1, .5], [Infinity], [1, NaN]]) {
        expect(typeof drawSpatialStroke({ ...pencil, points }, protectedBlock)).toBe('string');
        expect(computeSpatialBlocks({ ...brush, points }, volume)).toMatch(/area/i);
    }
    for (const ink of [0, 1.2, item.sketch.palette.length + 1, NaN]) {
        expect(drawSpatialStroke({ ...pencil, points: [1], ink }, protectedBlock)).toMatch(/colour/i);
    }
    const points = Array<number>(65537).fill(0);
    expect(drawSpatialStroke({ ...pencil, points }, protectedBlock)).toMatch(/shorter/i);
    expect(computeSpatialBlocks({ ...brush, points }, volume)).toMatch(/shorter/i);
});

it('uses only the needed back space and moves the original front paint and pivot with the model', () => {
    const part = createPart({ id: 'pin', blocks: [front], name: 'Pin', light: item.light });
    const painted = {
        ...item,
        parts: [part],
        sketch: { ...item.sketch, faceInks: { [front * 6 + 5]: 6 } }
    };
    const points = [centre + 10 * 4096, centre + 8 * 4096];
    const stroke = { ...pencil, item: painted, backRoom: 10, points };
    const result = drawSpatialStroke(stroke, createSpaceDrawing(painted, undefined).protectedBlock);
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.sketch.depth).toBe(8);
    const moved = front + 2 * 4096;
    expect(result.parts?.[0]).toMatchObject({ blocks: [moved], pivot: moved });
    expect(result.sketch.faceInks).toEqual({ [moved * 6 + 5]: 6 });
    const { cells } = computeVolume(result.sketch);
    expect([cells[centre], cells[centre + 4096], cells[centre + 8192], cells[moved]]).toEqual([3, 3, 4, 4]);
    expect(drawSpatialStroke(stroke, (block) => block === centre ? 'Locked' : '')).toBe('Locked');
    const back = { ...item, sketch: { ...item.sketch, faceInks: { [centre * 6 + 4]: 5 } } };
    expect(drawSpatialStroke({ ...stroke, item: back }, protectedBlock)).toMatch(/paint/i);
});
