import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { TerrainMesh } from '../../../../apps/fjordfall/src/scene/terrain-mesh.ts';
import { createTerrain, landscapes, sizes } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { chunkKey, editTerrain, groundLevel, terrainCell, touchesCreation } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
for (const landscape of landscapes) {
    it('generates ' + landscape + ' at all four sizes without allocating terrain', () => {
        for (const size of sizes) {
            const world = createTerrain(landscape, size, 87);
            expect(world.edits).toEqual({});
            expect(groundLevel(world, { x: 0, z: 10 })).toBe(0);
            expect(terrainCell(world, { x: -57, z: 73, y: -2 })).toBe(terrainCell(structuredClone(world), { x: -57, z: 73, y: -2 }));
            expect(validateWorld({ ...createWorld('myworld'), terrain: world })).toEqual([]);
        }
    });
}
it('retains below-ground air across negative chunk seams and round trips', () => {
    const initial = createTerrain('Blank world', 2000, 1);
    const cell = { x: -16, z: -1, y: -3 };
    expect(chunkKey(-17, -1)).toBe('-2,-1');
    const carved = editTerrain(initial, cell, { mode: 'Dig', radius: 1, material: 'Rock' });
    expect(terrainCell(carved, cell)).toBe('Air');
    expect(terrainCell(carved, { ...cell, y: -1 })).not.toBe('Air');
    expect(terrainCell(JSON.parse(JSON.stringify(carved)), { ...cell, x: -17 })).toBe('Air');
    expect(terrainCell(initial, cell)).not.toBe('Air');
    expect(validateWorld({ ...createWorld('x'), terrain: carved })).toEqual([]);
});
it('refuses spawn edits and out of range imported cells', () => {
    const world = createTerrain('Grasslands', 256, 5);
    expect(editTerrain(world, { x: 0, z: 10, y: -1 }, { mode: 'Dig', radius: 0, material: 'Snow' })).toEqual(world);
    expect(validateWorld({ ...createWorld('w'), terrain: { ...world, edits: { '129,0,0': 'Rock' } } })).not.toEqual([]);
});
it('keeps a bounded set of resident chunks on long trips', () => {
    const world = createTerrain('Grasslands', 2000, 5);
    const stream = new TerrainMesh();
    for (const x of [-800, -33, -16, 0, 478, 966, -800]) {
        stream.update(world, { x, z: 0 }, 2);
        for (let i = 0; i < 28; i++) {
            stream.buildNext();
        }
        expect(stream.children.length).toBeLessThanOrEqual(25);
        expect(stream.children.length).toBeGreaterThan(10);
    }
    stream.dispose();
    expect(stream.children).toHaveLength(0);
});
it('walks beyond the old bank and through a two-block-high tunnel', () => {
    const world = { ...createWorld('walk'), terrain: createTerrain('Blank world', 256, 8) };
    const terrain = { ...world.terrain, edits: { '3,2,10': 'Rock' as const } };
    const play = new SoloPlay({ ...world, terrain });
    for (let i = 0; i < 360; i++) {
        play.advance(1 / 60, { ...idleInput, strafe: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.camera.x).toBeGreaterThan(23);
    expect(frame.camera.y).toBeLessThan(2);
});

it('refuses a footprint hanging off a terrain boundary and an unreachable game spawn', () => {
    const world = { ...createWorld('w'), terrain: createTerrain('Blank world', 256, 1) };
    const item = { ...createObject(world, 'edge', { x: 127.99, z: 0 }), sketch: createTrout() };
    expect(validateWorld({ ...world, objects: [item] })).not.toEqual([]);
    const game = { instructions: 'Play', seconds: 60, goal: 1, teams: false, spawn: { x: 150, z: 0 }, objectives: [] };
    expect(validateWorld({ ...world, game })).not.toEqual([]);
});

it('protects the full footprint and a custom spawn from terrain strokes', () => {
    const world = createWorld('w');
    const object = { ...createObject(world, 'gate', { x: 4, z: 0 }), sketch: createTrout() };
    const brush = { center: { x: 3, y: 0, z: 0 }, radius: 1, mode: 'Raise', material: 'Rock' } as const;
    expect(touchesCreation({ ...world, objects: [object] }, brush)).toBe(true);
    expect(touchesCreation({ ...world, objects: [object] }, { ...brush, center: { x: 20, z: 0, y: 0 } })).toBe(false);
    expect(touchesCreation({ ...world, game: { instructions: '', goal: 1, seconds: 10, teams: false, objectives: [], spawn: { x: 4, z: 0 } } }, brush)).toBe(
        true
    );
});
