import { expect, it } from 'vitest';

import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeShapePatch } from '../../../../apps/fjordfall/src/drawing/sculpt/shape-patch.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudio } from '../world/open-studio.ts';

const patch = {
    gesture: 'Inflate',
    amount: 3,
    hit: { block: 1, face: 4, id: 'bell' },
    mirror: false,
    protect: false,
    scarfInk: 4
} as const;

function bell(depth: number) {
    const world = createWorld('music');
    const grid = world.sketch.grid.map((_, i) => i < 3 ? 2 : 0);
    return createObject({ ...world, sketch: { ...world.sketch, grid, depth } }, 'bell', { x: 0, z: 0 });
}

it('inflates the shallow columns beside a full one in a single undoable edit', async () => {
    const studio = await openStudio();
    studio.paint(bell(16).sketch);
    studio.create();
    const before = {
        ...studio.selection!,
        sketch: { ...bell(16).sketch, overrides: { 0: 0, 2: 0, [AREA + 2]: 0 }, faceInks: { 10: 4 } }
    };
    expect(studio.update(before)).toBe(true);
    const next = computeShapePatch(before, undefined, { ...patch, hit: { ...patch.hit, id: before.id } });
    if (typeof next === 'string') {
        throw new Error(next);
    }
    expect(studio.reshape(next)).toBe(true);
    expect(studio.sketch.depth).toBe(16);
    expect(computeVolume(studio.sketch).count).toBe(48);
    expect(studio.sketch.faceInks).toEqual({ 10: 4 });
    studio.history(false);
    expect(studio.selection).toEqual(before);
    await studio.dispose();
});

it('fills the last available layer on a mirrored pull and leaves the middle untouched', () => {
    const before = bell(15);
    const next = computeShapePatch(before, undefined, {
        ...patch,
        hit: { block: 14 * AREA, face: 5, id: before.id },
        gesture: 'Pull / push',
        width: 1,
        mirror: true
    });
    if (typeof next === 'string') {
        throw new Error(next);
    }
    expect(next.sketch.depth).toBe(16);
    expect([...computeVolume(next.sketch).cells.slice(15 * AREA, 15 * AREA + 3)]).toEqual([2, 0, 2]);
});

it('suggests working from an edge when a full face cannot grow', () => {
    const before = bell(16);
    expect(computeShapePatch(before, undefined, patch)).toMatch(/full.*edge/i);
    expect(before.sketch.overrides).toEqual({});
});

it('uses gaps inside the drawing while keeping hidden edits beyond its depth', () => {
    const item = bell(6);
    const sketch = { ...item.sketch, overrides: { 0: 0, [6 * AREA]: 3 } };
    const next = computeShapePatch({ ...item, sketch }, undefined, patch);
    if (typeof next === 'string') {
        throw new Error(next);
    }
    expect(next.sketch.depth).toBe(6);
    expect(next.sketch.overrides[6 * AREA]).toBe(3);
    expect(computeVolume(next.sketch).cells[0]).toBe(2);
    expect(computeShapePatch(next, undefined, patch)).toMatch(/hidden edits/i);
});
