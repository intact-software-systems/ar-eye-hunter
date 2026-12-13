import { expect, it } from 'vitest';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { starterTerrain, swimStarter } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { lagoonSites, swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { terrainCell, validateTerrain } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';

const island = createTerrain('Archipelago', 256, 715);
const fish = { radius: 2.3, height: 1.6 };

it('finds open water with a dry bank facing the swimmer from the south', () => {
    const site = lagoonSites(island, fish)[0];
    expect(site).toBeDefined();
    expect(site).toEqual(lagoonSites(structuredClone(island), fish)[0]);
    expect(site.shore.z - site.water.z).toBeGreaterThan(4);
    const x = Math.floor(site.shore.x), z = Math.floor(site.shore.z);
    expect(terrainCell(island, { x, z, y: -1 })).not.toBe('Water');
    expect(terrainCell(island, { x, z, y: 0 })).toBe('Air');
    for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
            for (const y of [-1, -2]) {
                expect(terrainCell(island, { x: Math.floor(site.water.x) + dx, z: Math.floor(site.water.z) + dz, y })).toBe('Water');
            }
        }
    }
});

it('rejects dry, shallow, obstructed and boundary cells including off-centre edits', () => {
    expect(lagoonSites(createTerrain('Blank world', 256, 0), fish)).toHaveLength(0);
    expect(swimmingWater(island, { x: 0, z: 10 }, fish)).toBe(false);
    expect(swimmingWater(island, { x: 128, z: 5 }, fish)).toBe(false);
    const { water } = lagoonSites(island, fish)[0];
    const x = Math.floor(water.x) + 2, z = Math.floor(water.z);
    for (const y of [-2, -1, 0]) {
        expect(swimmingWater({ ...island, edits: { [[x, y, z].join(',')]: 'Rock' } }, water, fish)).toBe(false);
    }
});

it('frames the fish from the waterline rather than stopping inland', () => {
    const { shore, water } = lagoonSites(island, { ...fish, height: 2 })[0];
    expect(shore.z - water.z).toBeLessThanOrEqual(10);
    for (let z = Math.floor(water.z); z < Math.floor(shore.z); z++) {
        expect(terrainCell(island, { x: Math.floor(shore.x), z, y: -1 })).toBe('Water');
    }
});

it('cycles between distinct valid sites without putting swimmers on an occupied bank', () => {
    const first = lagoonSites(island, fish)[0];
    const sites = lagoonSites(island, fish, []);
    expect(sites[0]).toEqual(first);
    expect(sites.length).toBeGreaterThan(1);
    expect(sites.length).toBeLessThanOrEqual(8);
    expect(new Set(sites.map((site) => JSON.stringify(site.water))).size).toBe(sites.length);
    for (const site of sites) {
        expect(swimmingWater(island, site.water, fish)).toBe(true);
    }
    const busy = lagoonSites(island, fish, [{ ...first.shore, radius: 2 }]);
    expect(busy).not.toContainEqual(first);
});

it('skips a release when a creation hides the fish from shore', () => {
    const [first] = lagoonSites(island, fish);
    const obstacle = { ...first.shore, z: first.shore.z - 5, radius: .5 };
    expect(lagoonSites(island, fish, [obstacle])).not.toContainEqual(first);
});

it('provides a contained four-block pond only in the swimming version of Sky Islands', () => {
    const sky = swimStarter('Sky Islands');
    expect(validateTerrain(sky)).toBe('');
    expect(terrainCell(sky, { x: 0, z: 10, y: -1 })).toBe('Grass');
    expect(terrainCell(sky, { x: 0, z: 0, y: -5 })).toBe('Rock');
    expect(terrainCell(sky, { x: 0, z: 0, y: -4 })).toBe('Water');
    expect(lagoonSites(sky, fish).length).toBeGreaterThan(1);
    expect(starterTerrain('Sky Islands').edits).toEqual({});
});

it('frames the starter lagoon with an editable cabin, pines and a timber landing without moving release sites', () => {
    const world = starterTerrain('Archipelago');
    expect(validateTerrain(world)).toBe('');
    const sites = lagoonSites(world, fish);
    expect(sites).toEqual(lagoonSites(island, fish));
    const { shore } = sites[0];
    const x = Math.floor(shore.x), z = Math.floor(shore.z);
    expect(terrainCell(world, { x, y: -1, z })).toBe('Wood');
    expect(terrainCell(world, { x, y: 0, z })).toBe('Air');
    expect(terrainCell(world, { x: 7, y: 2, z: 16 })).toBe('Wood');
    expect(terrainCell(world, { x: 20, y: 6, z: 13 })).toBe('Leaves');
    expect(swimStarter('Archipelago')).toEqual(world);
    expect(island.edits).toEqual({});
});
