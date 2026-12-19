import { expect, it } from 'vitest';

import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeShapePatch } from '../../../../apps/fjordfall/src/drawing/sculpt/shape-patch.ts';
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
