import { expect, it } from 'vitest';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { findLagoon, swimmingWater } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';

const island = createTerrain('Archipelago', 256, 715);
const fish = { radius: 2.3, height: 1.6 };

it('finds open water with a dry bank facing the swimmer from the south', () => {
    const site = findLagoon(island, fish)!;
    expect(site).toBeDefined();
    expect(site).toEqual(findLagoon(structuredClone(island), fish));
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
    expect(findLagoon(createTerrain('Blank world', 256, 0), fish)).toBeUndefined();
    expect(swimmingWater(island, { x: 0, z: 10 }, fish)).toBe(false);
    expect(swimmingWater(island, { x: 128, z: 5 }, fish)).toBe(false);
    const { water } = findLagoon(island, fish)!;
    const x = Math.floor(water.x) + 2, z = Math.floor(water.z);
    for (const y of [-2, -1, 0]) {
        expect(swimmingWater({ ...island, edits: { [[x, y, z].join(',')]: 'Rock' } }, water, fish)).toBe(false);
    }
});

it('frames the fish from the waterline rather than stopping inland', () => {
    const { shore, water } = findLagoon(island, { ...fish, height: 2 })!;
    expect(shore.z - water.z).toBeLessThanOrEqual(10);
    for (let z = Math.floor(water.z); z < Math.floor(shore.z); z++) {
        expect(terrainCell(island, { x: Math.floor(shore.x), z, y: -1 })).toBe('Water');
    }
});
