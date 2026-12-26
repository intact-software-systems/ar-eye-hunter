import { expect, it } from 'vitest';

import { resolveSaveIdentity } from '../../../../apps/fjordfall/src/terrain/save-identity.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const blank = createWorld('cove');
const bird = createObject(blank, 'bird', { x: 1, z: 1 });
const car = createObject(blank, 'car', { x: 3, z: 3 });
const world = { ...blank, objects: [bird, car] };
const bond = { world: 'cove', object: 'bird', travelling: false };

it('recognises a resting friend even with a different active companion and a later vehicle', () => {
    const active = { ...bond, world: 'another', travelling: true };
    expect(resolveSaveIdentity(world, { bond: active, friends: [bond] })).toMatchObject({ item: bird, label: 'Friend’s home' });
    expect(resolveSaveIdentity(world, { bond: active, friends: [] })).toMatchObject({ item: car, label: '2 placed' });
    expect(resolveSaveIdentity({ ...world, objects: [car] }, { bond, friends: [] })).toMatchObject({ item: car, label: 'Placed' });
});

it('distinguishes the remaining drawing on paper from an empty world', () => {
    const roster = { bond: undefined, friends: [] };
    expect(resolveSaveIdentity(blank, roster)).toBeUndefined();
    const paper = { ...blank, sketch: { ...blank.sketch, grid: [2, ...blank.sketch.grid.slice(1)] } };
    expect(resolveSaveIdentity(paper, roster)?.label).toBe('On paper');
});
