import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { swimShore } from '../../../../apps/fjordfall/src/play/swimming/swimming-space.ts';
import { resolveSwimFit } from '../../../../apps/fjordfall/src/swimming/prepare-island.ts';
import { releaseArea } from '../../../../apps/fjordfall/src/swimming/release-area.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = {
    ...createTerrain('Blank world', 256, 1),
    edits: Object.fromEntries(
        Array.from({ length: 30 }, (_, x) => x + 16).flatMap((x) =>
            Array.from({ length: 20 }, (_, z) => z - 10).flatMap((z) => [-1, -2].map((y) => [[x, y, z].join(','), 'Water' as const]))
        )
    )
};
const island = { ...createWorld('test'), terrain };
const fish: WorldObject = {
    ...createObject(island, 'fish', { x: 20.5, z: .5 }),
    sketch: createTrout(),
    speed: 2,
    solid: false,
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
};
const world = { ...island, objects: [fish] };

it('snaps water to a block centre with a shore that also works in Play', () => {
    const point = releaseArea(world)({ x: 29.93, z: -1.33 });
    expect(point.water).toEqual({ x: 29.5, z: -1.5 });
    expect(swimShore({ ...world, objects: [{ ...fish, ...point.water }] })).toEqual({ x: 29.5, z: 10.5 });
});
it('rejects land, shallow water, a distant bank and a blocked shore', () => {
    expect(releaseArea(world)({ x: 29, z: 12 }).issue).toMatch(/water/i);
    const edits = { ...terrain.edits, '29,-2,0': 'Rock' as const };
    expect(releaseArea({ ...world, terrain: { ...terrain, edits } })({ x: 29, z: 0 }).issue).toMatch(/deep/i);
    expect(releaseArea(world)({ x: 29, z: -6 }).issue).toMatch(/shore/i);
    const rock = { ...fish, swim: undefined, id: 'rock', x: 29.5, z: 10.5, solid: true };
    expect(releaseArea({ ...world, objects: [rock, fish] })({ x: 29, z: 0 }).issue).toMatch(/blocked/i);
    expect(releaseArea({ ...world, objects: [{ ...rock, z: 0 }, fish] })({ x: 29, z: 0 }).issue).toMatch(/space/i);
});

it('keeps the camera channel clear of tall terrain and solid creations', () => {
    const wall = { ...fish, id: 'wall', swim: undefined, solid: true, x: 29.5, z: 6.5 };
    const point = { x: 29.5, z: .5 };
    expect(releaseArea({ ...world, objects: [wall, fish] })(point).issue).toMatch(/blocked/i);
    const edits = { ...terrain.edits, '29,0,6': 'Rock' as const, '29,1,6': 'Rock' as const };
    expect(releaseArea({ ...world, terrain: { ...terrain, edits } })(point).issue).toMatch(/shore/i);
});

it('accepts a turning circle in clear water four metres from the same Play bank', () => {
    const point = releaseArea(world)({ x: 29.3, z: 6.3 });
    expect(point.water).toEqual({ x: 29.5, z: 6.5 });
    expect(swimShore({ ...world, objects: [{ ...fish, ...point.water }] })).toEqual({ x: 29.5, z: 10.5 });
});

it('keeps a chosen clear map spot instead of replacing it with a ten-metre camera offset', () => {
    const point = { x: 26.5, z: 2.5 };
    expect(resolveSwimFit(island, fish, point)?.sites[0].water).toEqual(point);
});
