import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint, overlaps, spawnPad } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { findSpot } from '../../../../apps/fjordfall/src/world/release/find-spot.ts';
const world = { ...createWorld('home'), sketch: createTrout() };
const pending = createObject(world, 'one', { x: 0, z: 10 });
const terrain = createTerrain('Blank world', 256, 7);
it('finds distinct road, bank and raised spots without covering the spawn pad', () => {
    const road = findSpot(world, { pending }, 'Road');
    const bank = findSpot(world, { pending }, 'Land');
    const air = findSpot(world, { pending }, 'Air');
    for (const item of [road, bank, air]) {
        if (typeof item === 'string') {
            throw new Error(item);
        }
        expect(overlaps(computeFootprint(item), spawnPad)).toBe(false);
    }
    expect(road).toMatchObject({ x: 0, height: 0 });
    expect(typeof bank !== 'string' && Math.abs(bank.x)).toBeGreaterThanOrEqual(5.2);
    expect(air).toMatchObject({ height: 4 });
    expect(pending).not.toHaveProperty('height');
});
it('checks the rotated footprint and every painted block across an edited channel', () => {
    const edits: Record<string, 'Road' | 'Water'> = {};
    for (let z = 0; z < 6; z++) {
        edits['4,-1,' + z] = 'Road';
        edits['6,-1,' + z] = 'Water';
    }
    const island = { ...world, terrain: { ...terrain, edits } };
    expect(findSpot(island, { pending }, 'Road')).toMatch(/road/i);
    const upright = { pending: { ...pending, turns: 1 } };
    expect(findSpot(island, upright, 'Road')).toMatchObject({ x: 4.5, height: 0 });
    expect(findSpot(island, upright, 'Water')).toMatchObject({ x: 6.5, height: 0 });
    expect(findSpot(island, upright, 'Water')).toEqual(findSpot(island, upright, 'Water'));
});
it('avoids occupied sites and checks the rest of a moving group', () => {
    const anchor = { ...pending, x: 5, z: 5, group: 'one' };
    const friend = { ...anchor, id: 'two', x: 12 };
    const wall = { ...friend, group: undefined, id: 'wall' };
    const spot = findSpot({ ...world, terrain, objects: [anchor, friend, wall] }, { pending: anchor, companions: [friend] }, 'Land');
    if (typeof spot === 'string') {
        throw new Error(spot);
    }
    expect(overlaps(computeFootprint({ ...friend, x: spot.x + 7, z: spot.z }), computeFootprint(wall))).toBe(false);
    expect(findSpot({ ...world, terrain, objects: [anchor, friend] }, { pending: anchor, companions: [friend] }, 'Land')).toMatchObject({ x: 5, z: 5 });
});
it('explains unavailable surfaces and keeps air placements clear of trees and the world boundary', () => {
    expect(findSpot(world, { pending }, 'Water')).toMatch(/Archipelago/);
    expect(findSpot({ ...world, terrain }, { pending }, 'Water')).toMatch(/water/i);
    const tree = { ...terrain, edits: { '124,6,4': 'Leaves' as const } };
    const spot = findSpot({ ...world, terrain: tree }, { pending: { ...pending, x: 127, z: 4 } }, 'Air');
    if (typeof spot === 'string') {
        throw new Error(spot);
    }
    expect(spot.x).toBeLessThanOrEqual(125.8);
    expect(spot.height).toBeGreaterThanOrEqual(4);
});

it('finds clearance above a slope without requiring a level landing below a flying creation', () => {
    const edits: Record<string, 'Rock'> = {};
    for (let z = -24; z <= 24; z++) {
        for (let x = -24; x <= 24; x += 2) {
            edits[[x, 0, z].join(',')] = 'Rock';
        }
    }
    const ridge = { ...world, terrain: { ...terrain, edits } };
    expect(findSpot(ridge, { pending: { ...pending, x: 1, z: 0 } }, 'Air')).toMatchObject({ x: 1, z: 0, height: 4 });
});
