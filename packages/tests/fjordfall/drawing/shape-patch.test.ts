import { expect, it } from 'vitest';

import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeShapePatch, playingShapeIssue } from '../../../../apps/fjordfall/src/drawing/sculpt/shape-patch.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

function bell(width: number) {
    const world = createWorld('music');
    const grid = Array.from({ length: AREA }, (_, i) => i % 64 <= 58 && i % 64 > 58 - width && i >= 20 * 64 && i < 33 * 64 ? 2 : 0);
    return createObject({ ...world, sketch: { ...world.sketch, grid } }, 'bell', { x: 0, z: 0 });
}
const centre = 26 * 64 + 58;
const edit = {
    gesture: 'Recess',
    amount: 4,
    hit: { block: centre + 2 * AREA, face: 1, id: 'bell' },
    mirror: false,
    protect: false,
    scarfInk: 4
} as const;

it('explains why a thin wall cannot be recessed without sending the player to a missing tool', () => {
    const next = computeShapePatch(bell(1), undefined, edit);
    expect(next).toBe('Pick a thicker spot so the recess leaves a back wall.');
});

it('scoops a tapered recess into the right face with a rim on both sides', () => {
    const original = bell(12);
    const next = computeShapePatch(original, undefined, edit);
    if (typeof next === 'string') {
        throw new Error(next);
    }
    const { cells } = computeVolume(next.sketch);
    expect(cells[centre + 2 * AREA - 3]).toBe(0);
    expect(cells[centre + 2 * AREA - 4]).toBe(2);
    expect(cells[centre + 2 * AREA - 3 + 64]).toBe(2);
    expect(cells[centre]).toBe(2);
    expect(cells[centre + 5 * AREA]).toBe(2);
    expect(computeVolume(original.sketch).cells[centre + 2 * AREA]).toBe(2);
});

it('retains a back wall even when both ends are mirrored', () => {
    const next = computeShapePatch(bell(5), undefined, { ...edit, mirror: true });
    if (typeof next === 'string') {
        throw new Error(next);
    }
    const { cells } = computeVolume(next.sketch);
    expect([...cells.slice(centre + 2 * AREA - 4, centre + 2 * AREA + 1)]).toEqual([0, 0, 2, 0, 0]);
});

it('bends a tip diagonally and leaves its opposite edge fixed', () => {
    const original = bell(12);
    const result = computeShapePatch(original, undefined, { ...edit, gesture: 'Bend', amount: 2, sideways: 4 });
    if (typeof result === 'string') {
        throw new Error(result);
    }
    const { cells } = computeVolume(result.sketch);
    expect(cells[centre + 4 - 2 * 64]).toBe(2);
    expect(cells[centre - 11]).toBe(2);
    expect(cells[centre - 12]).toBe(0);
    expect(computeVolume(original.sketch).maxX).toBe(58);
});

it('refuses to bend across a row boundary', () => {
    const next = computeShapePatch(bell(12), undefined, { ...edit, gesture: 'Bend', amount: 0, sideways: 6 });
    expect(next).toMatch(/grid/);
});

it('mirrors sideways bends around the occupied width and lets a single ear differ', () => {
    const original = bell(12);
    for (const mirror of [true, false]) {
        const result = computeShapePatch(original, undefined, { ...edit, gesture: 'Bend', amount: 0, sideways: 3, mirror });
        if (typeof result === 'string') {
            throw new Error(result);
        }
        const v = computeVolume(result.sketch);
        expect(v.maxX).toBe(61);
        expect(v.minX).toBe(mirror ? 44 : 47);
    }
});

it('moves both wheels with the empty pivots, without rewriting the Spin track', () => {
    const object = bell(12);
    const grid = Array.from({ length: AREA }, () => 0);
    const parts = [20, 40].map((x) => {
        const pivot = 26 * 64 + x;
        const blocks = [pivot - 1, pivot + 1, pivot - 64, pivot + 64];
        for (const block of blocks) {
            grid[block] = 2;
        }
        return { ...createPart({ id: 'wheel' + x, name: 'wheel', light: object.light, blocks }), pivot, clip: createClip('Spin', 'z', 1) };
    });
    const item = { ...object, parts, sketch: { ...object.sketch, depth: 1, grid } };
    const move = { ...edit, gesture: 'Move', amount: 0, sideways: -3, mirror: true, hit: { ...edit.hit, block: parts[0].blocks[0] } } as const;
    const shifted = computeShapePatch(item, undefined, move);
    if (typeof shifted === 'string') {
        throw new Error(shifted);
    }
    expect(shifted.parts?.map((p) => p.pivot)).toEqual([parts[0].pivot - 3, parts[1].pivot + 3]);
    expect(shifted.parts?.[0].clip).toEqual(parts[0].clip);
    expect(shifted.parts?.[1].blocks).toEqual(parts[1].blocks.map((b) => b + 3));
    expect(computeShapePatch({ ...item, parts: [parts[0], { ...parts[1], locked: true }] }, undefined, move)).toMatch(/Unlock/);
});

it('keeps a Follow turns wing on its pivot support while moving', () => {
    const base = bell(12);
    const wing = { ...createPart({ id: 'wing', name: 'wing', blocks: [centre], light: base.light }), ability: 'Follow turns' as const };
    const item = { ...base, parts: [wing] };
    const moved = computeShapePatch(item, undefined, { ...edit, gesture: 'Move', amount: 0, sideways: 2, hit: { ...edit.hit, block: centre } });
    expect(moved).toMatch(/pivot/);
});

it('keeps a spinning pivot attached when trying a quick shape in play', () => {
    const before = bell(12);
    const wing = { ...createPart({ id: 'wing', name: 'wing', blocks: [centre], light: before.light }), clip: createClip('Spin', 'z', 1) };
    const original = { ...before, parts: [wing] };
    const detached = { ...original, parts: [{ ...wing, pivot: centre - 1 }] };
    expect(playingShapeIssue(original, detached)).toMatch(/wing/);
    expect(playingShapeIssue(original, { ...original, parts: [{ ...wing, clip: undefined }] })).toMatch(/wing/);
    expect(playingShapeIssue(original, original)).toBe('');
});

it('squashes from the right while keeping the far edge and a detached dot still', () => {
    const base = bell(12);
    const grid = [...base.sketch.grid];
    grid[centre - 4] = 0;
    grid[centre + 3] = 4;
    const original = { ...base, sketch: { ...base.sketch, grid } };
    const result = computeShapePatch(original, undefined, { ...edit, gesture: 'Squash', amount: 0, sideways: -2 });
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells } = computeVolume(result.sketch);
    expect(cells[centre]).toBe(0);
    expect(cells[centre - 2]).toBe(2);
    expect(cells[centre - 4]).toBe(0);
    expect(cells[centre - 11]).toBe(2);
    expect(cells[centre + 3]).toBe(4);
});

it('curls a tail around a bend without moving its base', () => {
    const base = bell(12);
    const grid = base.sketch.grid.map((_, i) => i >= centre - 11 && i <= centre ? 4 : 0);
    const result = computeShapePatch({ ...base, sketch: { ...base.sketch, grid } }, undefined, { ...edit, gesture: 'Curl', amount: 4 });
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells } = computeVolume(result.sketch);
    expect(cells[centre - 11]).toBe(4);
    expect(cells[centre]).toBe(0);
    expect(cells[centre - 4 * 64]).toBe(4);
});

it('skips detached rows beside a squashed edge', () => {
    const base = bell(12);
    const grid = base.sketch.grid.map((ink, i) => Math.floor(i / 64) === 25 ? 0 : ink);
    const result = computeShapePatch({ ...base, sketch: { ...base.sketch, grid } }, undefined, { ...edit, gesture: 'Squash', amount: 0, sideways: -3 });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(computeVolume(result.sketch).cells[centre - 128]).toBe(2);
});

it('joins a loose limb across a gap and widens only the ends of a soft join', () => {
    const world = createWorld('tentacle');
    const left = 24 * 64 + 24;
    const right = left + 6;
    const grid = world.sketch.grid.map((_, i) => i === left ? 2 : i === right ? 5 : 0);
    const item = createObject({ ...world, sketch: { ...world.sketch, grid } }, 'gripper', { x: 0, z: 0 });
    for (const gesture of ['Join', 'Soft join'] as const) {
        const result = computeShapePatch(item, undefined, { ...edit, gesture, amount: 0, sideways: 6, hit: { block: left, face: 4, id: item.id } });
        if (typeof result === 'string') {
            throw new Error(result);
        }
        const { cells } = computeVolume(result.sketch);
        expect(cells[left + 3]).toBe(2);
        expect(cells[right - 1]).toBe(5);
        expect(cells[left + 3 + 2 * 64]).toBe(0);
        expect(cells[left + 2 * 64]).toBe(gesture === 'Join' ? 0 : 2);
        expect(cells[right + 2 * 64]).toBe(gesture === 'Join' ? 0 : 5);
    }
});

it('squares an uneven face to the touched level including corners, leaving the outside alone', () => {
    const base = bell(12);
    const { block } = edit.hit;
    const corner = block - 2 * 64 - 2 * AREA;
    const outside = block + 3 * 64;
    const overrides = { [corner]: 0, [block + 64 + 1]: 2, [outside]: 0 };
    const item = { ...base, sketch: { ...base.sketch, overrides } };
    const square = { ...edit, gesture: 'Square off', width: 5 } as const;
    expect(computeShapePatch(base, undefined, square)).toMatch(/level/);
    expect(computeShapePatch(item, undefined, { ...square, amount: 0 })).toEqual(item);
    const result = computeShapePatch(item, undefined, square);
    if (typeof result === 'string') {
        throw new Error(result);
    }
    const { cells } = computeVolume(result.sketch);
    expect(cells[corner]).toBe(2);
    expect(cells[block + 64 + 1]).toBe(0);
    expect(cells[block + 64]).toBe(2);
    expect(cells[block + 1]).toBe(0);
    expect(cells[outside]).toBe(0);
    expect(computeVolume(item.sketch).cells[corner]).toBe(0);

    const part = createPart({ id: 'rim', name: 'rim', blocks: [block + 64 + 1], light: item.light });
    const locked = { ...item, parts: [{ ...part, locked: true }] };
    expect(computeShapePatch(locked, undefined, square)).toMatch(/Unlock/);
});

it('refuses to start a touch edit on a locked part even when the gesture would only add blocks', () => {
    const base = bell(12);
    const part = createPart({ id: 'rim', name: 'rim', blocks: [edit.hit.block], light: base.light });
    const item = { ...base, parts: [{ ...part, locked: true }] };
    expect(computeShapePatch(item, undefined, { ...edit, gesture: 'Inflate' })).toMatch(/Unlock/);
});
