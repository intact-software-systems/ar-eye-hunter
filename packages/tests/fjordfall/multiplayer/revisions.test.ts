import { expect, it } from 'vitest';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';

import { mergeWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/merge-world.ts';
import { packWorld, unpackWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('local');
function painted(i: number, ink: number) {
    const grid = world.sketch.grid.slice();
    grid[i] = ink;
    return { ...world, sketch: { ...world.sketch, grid } };
}
it('rebases independent cells, refuses two colours on one cell', () => {
    const a = painted(0, 3), b = painted(1, 2);
    expect(mergeWorld(world, a, b).right?.sketch.grid.slice(0, 2)).toEqual([3, 2]);
    expect(mergeWorld(world, a, painted(0, 4)).left).toBeTruthy();
});
it('keeps concurrent objects and rejects colliding combinations', () => {
    const obj = (id: string, x: number) => ({ ...world, objects: [createObject(painted(0, 1), id, { x, z: 3 })] });
    expect(mergeWorld(world, obj('a', 0), obj('b', 3)).right?.objects).toHaveLength(2);
    expect(mergeWorld(world, obj('a', 0), obj('b', 0)).left).toBeTruthy();
});
it('bounds compressed edits and checks the decoded document', async () => {
    const data = await packWorld(painted(2, 5));
    expect((await unpackWorld(data)).right).toEqual(painted(2, 5));
    expect((await unpackWorld('!')).left).toBeTruthy();
    expect((await unpackWorld('a'.repeat(50000))).left).toBeTruthy();
    expect((await unpackWorld(await packWorld(painted(0, 999)))).left).toBeTruthy();
});

it('combines separate block edits and removals, preserving explicit empty blocks', () => {
    const sculpt = (overrides: Record<number, number>) => ({ ...world, sketch: { ...world.sketch, overrides } });
    const result = mergeWorld(sculpt({ 2: 3 }), sculpt({ 0: 0 }), sculpt({ 2: 3, 1: 4 }));
    expect(result.right?.sketch.overrides).toEqual({ 0: 0, 1: 4 });
    expect(mergeWorld(world, sculpt({ 2: 3 }), sculpt({ 2: 1 })).left).toBeTruthy();
});

it('restores the original order when undo puts the first creation back', async () => {
    const a = createObject(painted(0, 1), 'A', { x: 1, z: 3 });
    const b = createObject(painted(0, 2), 'B', { x: 2, z: 3 });
    const original = { ...world, objects: [a, b] };
    const deleted = { ...world, objects: [b] };
    const accepted = mergeWorld(deleted, deleted, structuredClone(original)).right!;
    expect(accepted.objects.map((item) => item.id)).toEqual(['A', 'B']);
    expect((await unpackWorld(await packWorld(accepted))).right).toEqual(original);
});

it('retains accepted additions and inserts a restored creation before its surviving neighbour', () => {
    const a = createObject(painted(0, 1), 'A', { x: 1, z: 3 });
    const b = createObject(painted(0, 2), 'B', { x: 2, z: 3 });
    const c = createObject(painted(0, 3), 'C', { x: 3, z: 3 });
    const d = createObject(painted(0, 4), 'D', { x: 4, z: 3 });
    const base = { ...world, objects: [b] };
    const accepted = { ...world, objects: [b, c] };
    const next = { ...world, objects: [a, b, d] };
    expect(mergeWorld(base, accepted, next).right?.objects.map((item) => item.id)).toEqual(['A', 'B', 'C', 'D']);
});

it('merges independent terrain edits and refuses incompatible edits to one cell', () => {
    const base = { ...world, terrain: createTerrain('Grasslands', 512, 7) };
    const a = { ...base, terrain: { ...base.terrain, edits: { '3,0,0': 'Rock' as const } } };
    const b = { ...base, terrain: { ...base.terrain, edits: { '-1,0,0': 'Air' as const } } };
    expect(mergeWorld(base, a, b).right?.terrain?.edits).toEqual({ ...a.terrain.edits, ...b.terrain.edits });
    expect(mergeWorld(base, a, { ...base, terrain: { ...base.terrain, edits: { '3,0,0': 'Water' } } }).left).toBeTruthy();
});
