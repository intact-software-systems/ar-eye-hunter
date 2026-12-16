import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { TerrainMesh } from '../../../../apps/fjordfall/src/scene/landscape/terrain-mesh.ts';
import { editTerrain, touchesCreation } from '../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { baseLevel, createTerrain, landscapes, sizes } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { designTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { chunkKey, groundLevel, terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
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

const generation = { mountains: 50, water: 50, islands: 50, vegetation: 0, climate: 'Mild' as const };
it('changes relief, shoreline, island scale and climate without moving the flat spawn', () => {
    const original = createTerrain('Archipelago', 512, 42);
    const mild = { ...original, generation };
    const points = Array.from({ length: 141 }, (_, i) => ({ x: i - 70, z: -44 }));
    const heights = (terrain: typeof original) => points.map((p) => baseLevel(terrain, p.x, p.z));
    expect(heights(mild)).toEqual(heights(original));
    const wet = { ...original, generation: { ...generation, water: 100 } };
    expect(heights(wet).filter((y) => y < 0).length).toBeGreaterThan(heights(mild).filter((y) => y < 0).length);
    const peaks = { ...original, generation: { ...generation, mountains: 100 } };
    expect(Math.max(...heights(peaks))).toBeGreaterThan(Math.max(...heights(mild)));
    const islands = { ...original, generation: { ...generation, islands: 100 } };
    expect(heights(islands)).not.toEqual(heights(mild));
    for (const terrain of [wet, peaks, islands]) {
        expect(groundLevel(terrain, { x: 0, z: 10 })).toBe(0);
        expect(validateWorld({ ...createWorld('design'), terrain })).toEqual([]);
    }
    for (const [climate, material] of [['Polar', 'Snow'], ['Dry', 'Sand'], ['Mild', 'Grass']] as const) {
        const design = { ...original, generation: { ...generation, climate } };
        expect(terrainCell(design, { x: 0, y: -1, z: 10 })).toBe(material);
    }
});
it('recreates bounded, editable trees for a seed on every designed landscape', () => {
    for (const landscape of landscapes) {
        const template = { ...createTerrain(landscape, 2000, 42), generation: { ...generation, vegetation: 100 } };
        const forest = designTerrain(template);
        expect(forest).toEqual(designTerrain(structuredClone(template)));
        expect(Object.values(forest.edits)).toContain('Wood');
        expect(Object.keys(forest.edits).length).toBeLessThan(20000);
        expect(validateWorld({ ...createWorld('design'), terrain: forest })).toEqual([]);
        expect(designTerrain({ ...template, generation }).edits).toEqual({});
        expect(groundLevel(forest, { x: 0, z: 10 })).toBe(0);
    }
});
it('rejects malformed generation controls while retaining old worlds', () => {
    const terrain = createTerrain('Highlands', 256, 0);
    const world = { ...createWorld('design'), terrain };
    expect(validateWorld(world)).toEqual([]);
    expect(validateWorld({ ...world, terrain: { ...terrain, generation } })).toEqual([]);
    for (
        const options of [{ mountains: 20 }, { ...generation, water: 101 }, { ...generation, vegetation: -1 }, { ...generation, islands: 0.5 }, {
            ...generation,
            climate: 'Unknown'
        }, { ...generation, extra: true }]
    ) {
        expect(validateWorld(JSON.parse(JSON.stringify({ ...world, terrain: { ...terrain, generation: options } })))).not.toEqual([]);
    }
});

it('keeps a safe starting clearing while bringing a designed shoreline close to the player', () => {
    const custom = { ...createTerrain('Archipelago', 256, 715), generation: { ...generation, water: 100 } };
    for (let x = -4; x <= 4; x++) {
        for (let z = 6; z <= 14; z++) {
            expect(terrainCell(custom, { x, z, y: -1 })).toBe('Grass');
        }
    }
    expect(terrainCell(custom, { x: 0, z: 0, y: -1 })).toBe('Water');
    expect(terrainCell(createTerrain('Archipelago', 256, 715), { x: 0, z: 0, y: -1 })).toBe('Grass');
});
