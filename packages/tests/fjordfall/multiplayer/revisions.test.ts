import { expect, it } from 'vitest';
import { mergeWorld } from '../../../../apps/fjordfall/src/multiplayer/merge-world.ts';
import { packWorld, unpackWorld } from '../../../../apps/fjordfall/src/multiplayer/world-packet.ts';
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
