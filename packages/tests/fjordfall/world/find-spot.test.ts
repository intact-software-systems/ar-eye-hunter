import { expect, it } from 'vitest';
import { proposePower } from '../../../../apps/fjordfall/src/abilities/movement-power.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createSketch, GRID_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { shellBank } from '../../../../apps/fjordfall/src/terrain/shell-bank.ts';
import { cameraDepth } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { coveWaterLevel } from '../../../../apps/fjordfall/src/world/cove.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint, overlaps, spawnPad } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { placementBounds } from '../../../../apps/fjordfall/src/world/geometry/placement-bounds.ts';
import { findSpot } from '../../../../apps/fjordfall/src/world/release/find-spot.ts';
import { adjustLaunch, prepareLaunch } from '../../../../apps/fjordfall/src/world/release/launch.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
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
it('places an ordinary drawing, a boat and a swimmer in the cove away from the bridge and workshop', () => {
    for (const power of ['Stay', 'Float', 'Swim'] as const) {
        const item = proposePower(world, pending, power);
        if (typeof item === 'string') {
            throw Error(item);
        }
        const suggestion = findSpot(world, { pending: item }, 'Water');
        expect(suggestion).toMatchObject({ id: item.id, height: 0 });
        const home = { ...item, x: 11, z: -14, height: 0 };
        expect(findSpot(world, { pending: home, exact: true }, 'Water')).toEqual(home);
        expect(validateWorld({ ...world, objects: [home] })).toEqual([]);
        for (const x of [0, -13, 18]) {
            expect(findSpot(world, { pending: { ...home, x }, exact: true }, 'Water')).toMatch(/water/i);
        }
    }
});
it('explains unavailable surfaces and keeps air placements clear of trees and the world boundary', () => {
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

it('measures depth from the rendered cove surface and keeps flight altitude relative to the banks', () => {
    const channel = { x: 11, z: -14 };
    expect(cameraDepth(undefined, { ...channel, y: coveWaterLevel + 2 })).toBe(0);
    expect(cameraDepth(undefined, { ...channel, y: coveWaterLevel - 2 })).toBeCloseTo(2);
    const bird = proposePower(world, pending, 'Fly');
    if (typeof bird === 'string') {
        throw Error(bird);
    }
    expect(placementBounds({ ...bird, ...channel, height: 4 }).bottom).toBe(4);
    expect(placementBounds({ ...pending, ...channel }).bottom).toBe(coveWaterLevel);
});

it('explains dry ground, narrow water, shallow water and occupied sites separately', () => {
    const anchor = { ...pending, x: 10.5, z: 10.5 };
    const pool = (radius: number) => {
        const edits: Record<string, 'Water'> = {};
        for (let z = 10 - radius; z <= 10 + radius; z++) {
            for (let x = 10 - radius; x <= 10 + radius; x++) {
                edits[[x, -1, z].join(',')] = 'Water';
            }
        }
        return { ...world, terrain: { ...terrain, edits } };
    };
    const fish = proposePower(world, anchor, 'Swim');
    if (typeof fish === 'string') {
        throw new Error(fish);
    }
    const search = { pending: anchor, radius: 1 };
    expect.soft(findSpot({ ...world, terrain }, search, 'Water')).toMatch(/No clear water.*dry/i);
    expect.soft(findSpot(pool(0), search, 'Water')).toMatch(/smaller|wider/i);
    expect.soft(findSpot(pool(4), { ...search, pending: fish }, 'Water')).toMatch(/deeper/i);
    const occupied = { ...pool(4), objects: [{ ...anchor, id: 'other' }] };
    expect.soft(findSpot(occupied, { ...search, exact: true }, 'Water')).toMatch(/occupied/i);
    expect.soft(findSpot(occupied, { ...search, radius: 0 }, 'Water')).toMatch(/occupied/i);
});

it('accepts a close legal spot when the search cannot reach a quieter one', () => {
    const neighbour = { ...pending, id: 'two', z: 5 };
    const crowded = { ...world, objects: [neighbour] };
    expect(findSpot(crowded, { pending: { ...pending, z: 7.5 }, radius: 0, preferredSpacing: 6 }, 'Road')).toMatchObject({ x: 0, z: 7.5 });
    expect(findSpot(crowded, { pending: { ...pending, z: 5 }, radius: 0, preferredSpacing: 6 }, 'Road'))
        .toMatch(/No clear road/);
});

it('leaves room to steer between repeated launches without redirecting a chosen home', () => {
    let destination = world;
    const source = createObject(world, 'original', { x: 0, z: 7.6 });
    let next = 0;
    for (const kind of ['Bird', 'Vehicle', 'Vehicle', 'Vehicle'] as const) {
        const launch = prepareLaunch({ source, kind, destination, nextId: () => 'resident' + ++next });
        if (typeof launch === 'string' || 'issue' in launch) {
            throw Error(typeof launch === 'string' ? launch : launch.issue);
        }
        for (const home of destination.objects) {
            expect(Math.hypot(home.x - launch.item.x, home.z - launch.item.z)).toBeGreaterThanOrEqual(5);
        }
        if (destination.objects.length === 1) {
            const close = { x: 0, z: 5, turns: 0 };
            expect(adjustLaunch(launch, close)).toMatchObject({ item: close });
        }
        destination = launch.world;
    }
});

it('brings a full-size swimmer nearer the rock without changing snapped or ordinary water searches', () => {
    const sketch = createSketch();
    // Same four-by-two-metre profile as the hand-drawn fish in the portrait trial.
    const grid = sketch.grid.map((_, i) => i % GRID_SIZE < 40 && i < 20 * GRID_SIZE ? 3 : 0);
    const islands = { ...world, sketch: { ...sketch, grid }, terrain: createTerrain('Archipelago', 256, 715) };
    const fish = proposePower(islands, createObject(islands, 'fish', shellBank), 'Swim');
    if (typeof fish === 'string') {
        throw Error(fish);
    }
    const search = { pending: fish, refineWaterHome: true };
    expect(findSpot(islands, { pending: fish }, 'Water')).toMatchObject({ x: -5.5, z: 27.5 });
    const snapped = { pending: fish, gridSnap: true };
    expect(findSpot(islands, { ...search, gridSnap: true }, 'Water')).toEqual(findSpot(islands, snapped, 'Water'));
    const home = findSpot(islands, search, 'Water');
    if (typeof home === 'string') {
        throw Error(home);
    }
    expect(Math.hypot(home.x - shellBank.x, home.z - shellBank.z)).toBeLessThanOrEqual(10);
    expect(home).toEqual({ ...fish, x: home.x, z: home.z, height: 0 });
    expect(findSpot(islands, { pending: home, exact: true }, 'Water')).toEqual(home);
});
