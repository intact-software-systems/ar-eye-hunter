import { expect, it } from 'vitest';
import { editTerrain } from '../../../../apps/fjordfall/src/terrain/edit-terrain.ts';
import { baseLevel, createTerrain, sizes } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { groundLevel, terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const generation = { mountains: 50, water: 50, islands: 50, vegetation: 0, climate: 'Mild' as const };
const blank = { ...createTerrain('Blank world', 256, 715), generation };
const cells = (ink: number) => Array<number>(4096).fill(ink);
function mapped(relief: number[], biomes = cells(0), blend = 100) {
    return { ...blank, generation: { ...generation, map: { relief, biomes, blend } } };
}
it('turns a drawn sea into swimmable water around a dry starting clearing at every size', () => {
    for (const size of sizes) {
        const terrain = { ...mapped(cells(1)), size };
        expect(swimmingWater(terrain, { x: 24, z: -28 }, { radius: 3, height: 4 })).toBe(true);
        expect(groundLevel(terrain, { x: 0, z: 10 })).toBe(0);
        expect(terrainCell(terrain, { x: 0, z: 10, y: -1 })).toBe('Grass');
        expect(validateWorld({ ...createWorld('isles'), terrain })).toEqual([]);
    }
});
it('keeps painted relief separate from biome and honours later voxel edits', () => {
    const terrain = mapped(cells(4), cells(3));
    const point = { x: 32, z: -35 };
    const height = baseLevel(terrain, point.x, point.z);
    expect(height).toBeGreaterThan(12);
    const top = { ...point, y: height - 1 };
    expect(terrainCell(terrain, top)).toBe('Snow');
    const edited = editTerrain(terrain, top, { mode: 'Paint', material: 'Road', radius: 0 });
    expect(terrainCell(JSON.parse(JSON.stringify(edited)), top)).toBe('Road');
    expect(terrainCell(terrain, top)).toBe('Snow');
    expect(baseLevel(mapped(cells(0)), point.x, point.z)).toBe(0);
});
it('interpolates the ridge and mixes biome edges reproducibly without seams', () => {
    const stripes = cells(2).map((n, i) => i % 64 >= 32 ? 4 : n);
    const colours = cells(1).map((n, i) => i % 64 >= 32 ? 2 : n);
    const hard = mapped(stripes, colours, 0);
    const soft = mapped(stripes, colours);
    expect(baseLevel(soft, 0, -48)).toBeGreaterThan(baseLevel(hard, -1, -48));
    expect(baseLevel(soft, 0, -48)).toBeLessThan(baseLevel(hard, 0, -48));
    const samples = (terrain: typeof soft) =>
        Array.from({ length: 80 }, (_, i) => {
            const z = -120 + i, x = 0;
            return terrainCell(terrain, { x, z, y: baseLevel(terrain, x, z) - 1 });
        });
    expect(new Set(samples(hard))).toEqual(new Set(['Sand']));
    expect(new Set(samples(soft))).toEqual(new Set(['Grass', 'Sand']));
    expect(samples(structuredClone(soft))).toEqual(samples(soft));
});
it('preserves sky gaps and lets the player draw floating land across them', () => {
    const sky = { ...mapped(cells(1)), landscape: 'Sky Islands' as const };
    expect(groundLevel(sky, { x: 52, z: 12 })).toBe(-256);
    const island = { ...mapped(cells(2)), landscape: sky.landscape };
    expect(groundLevel(island, { x: 52, z: 12 })).toBeGreaterThan(0);
    expect(terrainCell(island, { x: 52, z: 12, y: -16 })).toBe('Air');
});
it('requires two complete, bounded layers and an explicit blend in imported maps', () => {
    const world = createWorld('map');
    const terrain = mapped(cells(0));
    expect(validateWorld({ ...world, terrain })).toEqual([]);
    const map = terrain.generation.map;
    for (
        const invalid of [
            { ...map, relief: [] },
            { ...map, biomes: cells(5) },
            { ...map, relief: cells(-1) },
            { ...map, blend: 101 },
            { ...map, extra: true },
            { relief: map.relief }
        ]
    ) {
        expect(validateWorld(JSON.parse(JSON.stringify({ ...world, terrain: { ...terrain, generation: { ...generation, map: invalid } } })))).not.toEqual([]);
    }
});

it('blends two floating slopes without filling the empty sky beneath or beside them', () => {
    const stripes = cells(2).map((n, i) => i % 64 >= 32 ? 4 : n);
    const sky = { ...mapped(stripes), landscape: 'Sky Islands' as const };
    const ridge = baseLevel(sky, 0, -48);
    expect(ridge).toBeGreaterThan(2);
    expect(ridge).toBeLessThan(18);
    expect(terrainCell(sky, { x: 0, z: -48, y: ridge - 7 })).toBe('Air');
    const broken = { ...mapped(stripes.map((n) => n === 2 ? 1 : n)), landscape: sky.landscape };
    expect(baseLevel(broken, 0, -48)).toBe(18);
    expect(baseLevel(broken, -1, -48)).toBe(-256);
});
