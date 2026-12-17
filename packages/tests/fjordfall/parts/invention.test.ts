import { expect, it } from 'vitest';

import { computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { reconcileCreation } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-creation.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { assemble } from '../../../../apps/fjordfall/src/parts/assembly/invention.ts';
import { validateParts } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('cove');
function block(id: string, index: number, ink: number): WorldObject {
    const item = createObject(world, id, { x: 0, z: 0 });
    return { ...item, name: id, sketch: { ...item.sketch, depth: 1, grid: Array(4096).fill(0), overrides: { [index]: ink } } };
}
const base = block('boat', 2080, 3);
const sail = block('sail', 0, 5);
const donor = { ...sail, sketch: { ...sail.sketch, faceInks: { 5: 7 } } };
it('mounts painted copies against each side and keeps the base identity', () => {
    for (const [side, target] of [['Top', 2016], ['Bottom', 2144], ['Left', 2079], ['Right', 2081], ['Front', 6176]] as const) {
        const result = assemble({ base, donor, side, divisor: 1, id: 'cloth' });
        if (typeof result === 'string') {
            throw Error(result);
        }
        expect(result.id).toBe('boat');
        expect(result.parts?.[0]).toMatchObject({ id: 'cloth', name: 'sail', blocks: [target], pivot: target });
        expect(result.sketch.faceInks?.[target * 6 + 5]).toBe(7);
        const volume = computeVolume(result.sketch);
        expect(volume.cells[2080]).toBe(3);
        expect(volume.cells[target]).toBe(5);
        expect(volume.count).toBe(2);
        expect(validateParts(result)).toEqual([]);
    }
    expect(base.parts).toBeUndefined();
    expect(donor.sketch.faceInks).toEqual({ 5: 7 });
});
it('adds a third drawing without replacing locked blocks or overwriting their ink', () => {
    const first = assemble({ base, donor, side: 'Top', divisor: 1, id: 'cloth' });
    if (typeof first === 'string') {
        throw Error(first);
    }
    const locked = { ...first, parts: first.parts!.map((part) => ({ ...part, locked: true })) };
    const result = assemble({ base: locked, donor, side: 'Top', divisor: 1, id: 'flag' });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.parts?.[0]).toEqual(locked.parts[0]);
    expect(result.parts?.[1].blocks).toEqual([1952]);
    expect(result.parts?.[1].name).toBe('sail (2)');
    expect(computeVolume(result.sketch).count).toBe(3);
});
it('refuses overflow without wrapping rows or cutting away the source', () => {
    expect(assemble({ base: block('boat', 63, 3), donor, side: 'Right', divisor: 1, id: 'cloth' })).toMatch(/fit/);
});
it('fits only visible donor blocks and never attaches to a hidden support', () => {
    const hidden: WorldObject = {
        ...donor,
        sketch: { ...donor.sketch, overrides: { 0: 5, 2080: 8 } },
        parts: [{ id: 'veil', name: 'Veil', blocks: [0], pivot: 0, hidden: true, locked: false, axis: 'x', travel: 1, light: '#ffffff', ability: 'Manual' }]
    };
    const result = assemble({ base, donor: hidden, side: 'Top', divisor: 1, id: 'cloth' });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.parts?.[0].blocks).toEqual([2016]);
    expect(computeVolume(result.sketch).cells[2016]).toBe(8);
    expect(assemble({ base: hidden, donor, side: 'Top', divisor: 1, id: 'cloth' })).toMatch(/hidden/);
});
it('keeps different finishes on identical pigments when shrinking a copy', () => {
    const painted = { ...base, surfaceEffects: { 3: 'Lava' as const } };
    const wood = { ...base, sketch: { ...base.sketch, overrides: { 0: 3, 1: 3, 64: 3, 65: 3 } } };
    const result = assemble({ base: painted, donor: wood, side: 'Bottom', divisor: 2, id: 'hull' });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.surfaceEffects?.[3]).toBe('Lava');
    expect(result.sketch.faceFinishes?.[2144 * 6 + 5]?.effect).toBe('None');
    expect(computeVolume(result.sketch).count).toBe(2);
});
it('slides a sparse drawing across the base until real blocks touch', () => {
    const sparse = { ...base, sketch: { ...base.sketch, overrides: { 0: 3, 1300: 5 } } };
    const result = assemble({ base, donor: sparse, side: 'Top', divisor: 1, id: 'sparks' });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.parts?.[0].blocks).toContain(2016);
    expect(computeVolume(result.sketch).count).toBe(3);
});
it('keeps the added part when the player edits a different pixel in Draw', () => {
    const grid = Array(4096).fill(0);
    grid[2080] = 1;
    const boat = { ...base, sketch: { ...world.sketch, grid } };
    const joined = assemble({ base: boat, donor: boat, side: 'Top', divisor: 1, id: 'flag' });
    if (typeof joined === 'string') {
        throw Error(joined);
    }
    const changed = grid.slice();
    changed[2081] = 2;
    const revision = reconcileCreation(joined, { ...boat.sketch, grid: changed }, boat.sketch);
    expect(revision.after.parts).toEqual(joined.parts);
    expect(computeVolume(revision.after.sketch).count).toBe(18);
});
it('retains the depth and position of multiple attachments during a layered redraw', () => {
    const grid = Array(4096).fill(0);
    grid[2080] = 1;
    const layer = { ...drawingLayer('deck', 1), grid };
    const source = composeDrawing([layer]);
    const boat = createObject({ ...world, sketch: source }, 'boat', { x: 0, z: 0 });
    const front = assemble({ base: boat, donor: boat, side: 'Front', divisor: 2, id: 'bow' });
    if (typeof front === 'string') {
        throw Error(front);
    }
    const joined = assemble({ base: front, donor: boat, side: 'Top', divisor: 4, id: 'flag' });
    if (typeof joined === 'string') {
        throw Error(joined);
    }
    const changed = grid.slice();
    changed[2081] = 2;
    const next = composeDrawing([{ ...layer, grid: changed }]);
    const revision = reconcileCreation(joined, next, source);
    expect(revision.after.parts).toEqual(joined.parts);
    expect(computeVolume(revision.after.sketch).count).toBe(17);
});
