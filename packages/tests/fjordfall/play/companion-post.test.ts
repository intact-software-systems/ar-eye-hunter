import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { restingCompanion } from '../../../../apps/fjordfall/src/play/companions/travelling-companion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const home = createObject(world, 'post', { x: -4, z: 2 });
const neighbour = createObject(world, 'neighbour', { x: 0, z: 1 });
const porch = { x: 0, z: 2 };
const post = new Map([[home.id, { ...porch, post: neighbour.id }]]);

function start(blocked = false) {
    const objects = [home, neighbour];
    if (blocked) {
        objects.push({ ...createObject(world, 'wall', { x: -1, z: 2 }), turns: 1 });
    }
    const play = new SoloPlay({ ...world, objects });
    play.setCompanion({ home, here: true, travelling: false, resting: [restingCompanion(neighbour)] });
    play.setRoutines(post);
    return play;
}

function trace(play: SoloPlay, seconds: number) {
    return Array.from({ length: seconds * 60 }, () => play.advance(1 / 60, idleInput).poses.find((pose) => pose.id === home.id)!);
}

it('carries a parcel to a neighbouring porch, leaves it there for a visit and returns empty before repeating', () => {
    const play = start();
    const walk = trace(play, 16);
    const arrival = walk.findIndex((pose) => pose.parcel === 'Delivered');
    expect(arrival).toBeGreaterThan(60);
    expect(walk.slice(0, arrival).every((pose) => pose.parcel === 'Carrying')).toBe(true);
    expect(walk[arrival + 60]).toMatchObject({ ...porch, parcel: 'Delivered' });
    const returning = walk.findIndex((pose, tick) => tick > arrival && pose.x < porch.x);
    expect(returning - arrival).toBeGreaterThanOrEqual(120);
    const back = walk.findIndex((pose, tick) => tick > returning && pose.x === home.x);
    expect(back).toBeGreaterThan(returning);
    expect(walk.slice(returning, back + 60).every((pose) => !pose.parcel)).toBe(true);
    expect(walk.slice(back).some((pose) => pose.parcel === 'Delivered')).toBe(true);
    expect(walk.every((pose) => pose.z === porch.z)).toBe(true);
});

it('never marks a blocked route delivered, walking back home to try again', () => {
    const walk = trace(start(true), 12);
    expect(walk[0].parcel).toBe('Carrying');
    expect(walk.every((pose) => pose.x < -1 && pose.parcel !== 'Delivered')).toBe(true);
    const back = walk.findIndex((pose) => pose.x === home.x);
    expect(back).toBeGreaterThan(0);
    expect(walk.slice(back).some((pose) => pose.parcel === 'Carrying')).toBe(true);
});

it('pauses in place, resumes carrying and switches to ordinary play at the same point', () => {
    const play = start();
    const paused = trace(play, 1).at(-1)!;
    play.setRoutines(new Map(), new Set([home.id]));
    expect(trace(play, 1).every((pose) => pose.x === paused.x && !pose.parcel)).toBe(true);
    play.setRoutines(post);
    expect(trace(play, 1)[0].parcel).toBe('Carrying');
    play.setRoutines(new Map([[home.id, porch]]));
    const walk = trace(play, 2);
    expect(walk.every((pose) => !pose.parcel)).toBe(true);
    expect(walk.some((pose) => pose.z > porch.z + .25)).toBe(true);
});

it.each([home.id, 'missing'])('does not send post to an invalid neighbour %s', (target) => {
    const play = start();
    play.setRoutines(new Map([[home.id, { ...porch, post: target }]]));
    expect(trace(play, 1).every((pose) => pose.x === home.x && !pose.parcel)).toBe(true);
});

it.each([180, 271, 420])('resumes the exact delivery phase after pausing at tick %i', (tick) => {
    const play = start();
    const reference = start();
    trace(reference, tick / 60);
    const stopped = trace(play, tick / 60).at(-1)!;
    play.setRoutines(new Map(), new Set([home.id]));
    expect(trace(play, 3).every((pose) => pose.x === stopped.x && !pose.parcel)).toBe(true);
    play.setRoutines(post);
    const resumed = trace(play, 5);
    const expected = trace(reference, 5);
    for (const [index, pose] of resumed.entries()) {
        expect([pose.x, pose.parcel]).toEqual([expected[index].x, expected[index].parcel]);
    }
});
