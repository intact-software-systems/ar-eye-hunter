import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { restingCompanion } from '../../../../apps/fjordfall/src/play/companions/travelling-companion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { fitInsideHouse } from '../../../../apps/fjordfall/src/scene/companions/homes/companion-house.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const home = createObject(world, 'trout', { x: -4, z: 2 });
const place = { x: 0, z: 2 };
const route = new Map([[home.id, place]]);

function trace(play: SoloPlay, seconds: number) {
    return Array.from({ length: seconds * 60 }, () => play.advance(1 / 60, idleInput).poses.find((pose) => pose.id === home.id)!);
}

it('opts a resting friend into a walk, play loop, pause, return home and another visit', () => {
    const local = { ...world, objects: [home] };
    const original = structuredClone(local);
    const play = new SoloPlay(local);
    play.setCompanion({ home, here: true, travelling: false });
    expect(trace(play, 3).every((pose) => pose.x === home.x)).toBe(true);
    play.setRoutines(route);
    const walk = trace(play, 20);
    const arrived = walk.findIndex((pose) => pose.x === place.x);
    expect(arrived).toBeGreaterThan(0);
    const loop = walk.slice(arrived);
    expect(loop.some((pose) => Math.abs(pose.z - place.z) > .25)).toBe(true);
    const returned = loop.findIndex((pose) => pose.x === home.x && pose.z === home.z);
    expect(returned).toBeGreaterThan(0);
    expect(loop[returned + 60].x).toBe(home.x);
    expect(loop.slice(returned).some((pose) => pose.x === place.x)).toBe(true);
    expect(local).toEqual(original);
});

it('changes and pauses an inactive route in place, leaving the traveller and ordinary drawings alone', () => {
    const guest = createObject(world, 'visitor', { x: 0, z: -6 });
    const drawing = createObject(world, 'other', { x: 6, z: -3 });
    const local = { ...world, objects: [home, guest, drawing] };
    const play = new SoloPlay(local);
    const control = new SoloPlay(local);
    const selected = { home: guest, here: true, travelling: true, resting: [restingCompanion(home)] };
    play.setCompanion(selected);
    control.setCompanion(selected);
    play.setRoutines(new Map(local.objects.map((item) => [item.id, place])));
    const last = trace(play, 1).at(-1)!;
    expect(last.x).toBeGreaterThan(home.x);
    play.setCompanion({ ...selected, resting: [restingCompanion(home)] });
    play.setRoutines(new Map(), new Set([home.id]));
    expect(trace(play, 2).every((pose) => pose.x === last.x && pose.z === last.z)).toBe(true);
    play.setRoutines(new Map([[home.id, { x: last.x, z: -2 }]]));
    const moved = trace(play, 1).at(-1)!;
    expect(moved.z).toBeLessThan(last.z);
    trace(control, 4);
    const others = (game: SoloPlay) => game.advance(0, idleInput).poses.filter((pose) => pose.id !== home.id);
    expect(others(play)).toEqual(others(control));
    play.setCompanion({
        home: drawing,
        here: true,
        travelling: true,
        resting: [restingCompanion(home), restingCompanion(guest)]
    });
    play.setRoutines(new Map([[home.id, { x: last.x, z: -2 }]]));
    const switched = play.advance(1 / 60, idleInput).poses;
    expect(switched.find((pose) => pose.id === home.id)!.z).toBeLessThan(moved.z);
    expect(switched.find((pose) => pose.id === guest.id)).toMatchObject({ x: guest.x, z: guest.z });
});

it('stops short of a solid wall and walks back home', () => {
    const wall = { ...createObject(world, 'wall', { x: -1, z: 2 }), turns: 1 } as const;
    const play = new SoloPlay({ ...world, objects: [home, wall] });
    play.setCompanion({ home, here: true, travelling: false });
    play.setRoutines(route);
    const positions = trace(play, 5).map((pose) => pose.x);
    expect(Math.max(...positions)).toBeLessThan(wall.x);
    const away = positions.findIndex((x) => x > home.x + .3);
    expect(away).toBeGreaterThan(0);
    expect(positions.slice(away).includes(home.x)).toBe(true);
});

const edits = { '-2,0,2': 'Grass', '-1,0,2': 'Grass', '0,0,2': 'Grass' } as const;
const terrain = { ...createTerrain('Blank world', 256, 7), edits };

it.each([false, true])('keeps a walker paused when another friend takes the lead and is forgotten, cabin %s', (cabin) => {
    const guest = createObject(world, 'visitor', { x: 0, z: -6 });
    const play = new SoloPlay({ ...world, terrain, objects: [home, guest] });
    play.setCompanion({ home, here: true, travelling: false });
    play.setRoutines(route);
    const paused = trace(play, 2).at(-1)!;
    expect(paused.x).toBeGreaterThan(home.x);
    expect(paused.y).toBe(1);
    const pause = () => play.setRoutines(new Map(), new Set([home.id]));
    pause();
    const walker = restingCompanion(home);
    const model = cabin ? fitInsideHouse(walker) : walker;
    expect(model.scale !== walker.scale).toBe(cabin);
    play.setCompanion({ home: guest, here: true, travelling: true, resting: [model] });
    pause();
    const spot = { x: paused.x, z: paused.z, y: paused.y };
    expect(trace(play, 1).at(-1)).toMatchObject(spot);
    play.setCompanion({ home, here: true, travelling: false, resting: [] });
    pause();
    expect(trace(play, 1).at(-1)).toMatchObject(spot);
    play.setRoutines(new Map());
    expect(trace(play, 1).at(-1)).toMatchObject({ x: home.x, z: home.z, y: 0 });
});

it.each([true, false])('returns home on forgetting a place, previously paused %s', (paused) => {
    const play = new SoloPlay({ ...world, objects: [home], terrain });
    play.setCompanion({ home, here: true, travelling: false });
    play.setRoutines(route);
    const away = trace(play, 2).at(-1)!;
    expect(away.y).toBe(1);
    if (paused) {
        play.setRoutines(new Map(), new Set([home.id]));
        expect(trace(play, 1).at(-1)).toMatchObject({ x: away.x, z: away.z, y: 1 });
    }
    play.setRoutines(new Map());
    expect(trace(play, 1).at(-1)).toMatchObject({ x: home.x, z: home.z, y: 0 });
});

it('uses the terrain height at each step and on returning home', () => {
    const play = new SoloPlay({ ...world, objects: [home], terrain });
    play.setCompanion({ home, here: true, travelling: false });
    play.setRoutines(route);
    const walk = trace(play, 11);
    expect(walk.some((pose) => pose.x === place.x && pose.y === 1)).toBe(true);
    expect(walk.at(-1)).toMatchObject({ x: home.x, z: home.z, y: 0 });
});

it('keeps play away from a home under decoration and pauses for precise work without forgetting the walk', () => {
    const play = new SoloPlay({ ...world, objects: [home] });
    play.setCompanion({ home, here: true, travelling: false });
    play.setRoutines(route);
    play.decorateHome(place);
    const moving = trace(play, 3);
    const nearest = moving.at(-1)!;
    expect(nearest.x).toBeGreaterThan(home.x);
    expect(nearest.x).toBeLessThan(place.x - 1.5);
    play.decorateHome('Precise');
    expect(trace(play, 1).every((p) => p.x === nearest.x)).toBe(true);
    play.decorateHome(undefined);
    expect(trace(play, 2).some((p) => p.x === place.x)).toBe(true);
});
