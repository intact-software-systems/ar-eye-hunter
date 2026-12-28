import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { restingCompanion } from '../../../../apps/fjordfall/src/play/companions/travelling-companion.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = { ...createWorld('bay'), sketch: createTrout() };
const start = new SoloPlay(world).resetPoint();
const resident = createObject(world, 'resident', { x: start.x, z: start.z - 4 });
const guest = createObject(world, 'guest', { x: start.x, z: start.z - 1 });

it('cannot introduce a flying guest high above a nearby resident', () => {
    const host = createObject(world, 'host', { x: 0, z: -4 });
    const play = new SoloPlay({ ...world, objects: [host] });
    play.setCompanion({
        home: createObject(world, 'bird', { x: 0, z: 0 }),
        here: false,
        travelling: true,
        movement: 'Fly',
        resting: [restingCompanion(host)]
    });
    expect(play.canIntroduce(host.id)).toBe(true);
    for (let tick = 0; tick < 180; tick++) {
        play.advance(1 / 60, { ...idleInput, lift: 1 }, 'Fly');
    }
    const bird = play.advance(0, idleInput, 'Fly').poses.find((pose) => pose.id !== host.id)!;
    expect(Math.hypot(bird.x - host.x, bird.z - host.z)).toBeLessThan(1);
    expect(bird.y).toBeGreaterThan(30);
    expect(play.canIntroduce(host.id)).toBe(false);
});

it('introduces a nearby traveller and resident only while both are present', () => {
    const far = { ...resident, id: 'far', x: 19 };
    const play = new SoloPlay({ ...world, objects: [resident, far, guest] });
    expect(play.canIntroduce(resident.id)).toBe(false);
    play.setCompanion({ home: guest, travelling: true, here: true, entry: 'meeting' });
    expect(play.canIntroduce(resident.id)).toBe(true);
    expect(play.canIntroduce(guest.id)).toBe(false);
    expect(play.canIntroduce(far.id)).toBe(false);
    play.setCompanion({ home: guest, travelling: false, here: true });
    expect(play.canIntroduce(resident.id)).toBe(false);
});

it('keeps a solid wall between the two friends and a swimmer waiting on dry land out of a greeting', () => {
    const wall = createObject({ ...world, sketch: { ...world.sketch, grid: Array(4096).fill(1) } }, 'wall', {
        x: start.x,
        z: start.z - 2.5
    });
    const play = new SoloPlay({ ...world, objects: [guest, resident, wall] });
    play.setCompanion({ home: guest, travelling: true, here: true, entry: 'meeting' });
    expect(play.canIntroduce(resident.id)).toBe(false);
    const dry = new SoloPlay({ ...world, objects: [resident] });
    dry.setCompanion({ home: guest, travelling: true, here: false, movement: 'Swim' });
    expect(dry.waitingForWater).toBe(true);
    expect(dry.canIntroduce(resident.id)).toBe(false);
});

it('keeps an automatic meeting near the chosen corner, moving and forgetting the spot independently', () => {
    const play = new SoloPlay({ ...world, objects: [resident, guest] });
    play.setCompanion({ home: guest, travelling: true, here: true, entry: 'meeting', resting: [restingCompanion(resident)] });
    expect(play.canIntroduce(resident.id)).toBe(true);
    expect(play.canIntroduce(resident.id, { x: resident.x + 5, z: resident.z })).toBe(false);
    expect(play.canIntroduce(resident.id, resident)).toBe(true);
    expect(play.canIntroduce(resident.id)).toBe(true);
});

it('a flyer ferries a resting walker to clear ground only on arrival', () => {
    const host = createObject(world, 'host', { x: 0, z: -4 });
    const play = new SoloPlay({ ...world, objects: [host] });
    const traveller = { home: guest, travelling: true, here: false, resting: [restingCompanion(host)] };
    play.setCompanion({ ...traveller, movement: 'Fly' });
    const pose = () => play.advance(0, idleInput).poses.find((pose) => pose.id === host.id)!;
    const flight = play.offerLift(host.id)!;
    expect(pose()).toMatchObject({ x: host.x, z: host.z });
    expect(flight.land()).toBe(true);
    expect(pose()).toMatchObject({ x: flight.x, z: flight.z });
    expect(Math.hypot(host.x - flight.x, host.z - flight.z)).toBeGreaterThan(1);
    expect(flight.land()).toBe(false);
});

it('cancels a landing when its resident is removed during the ride', () => {
    const play = new SoloPlay({ ...world, objects: [guest, resident] });
    const traveller = { home: guest, travelling: true, here: true, entry: 'meeting' } as const;
    play.setCompanion({ ...traveller, resting: [restingCompanion(resident)] });
    const flight = play.offerLift(resident.id)!;
    play.setCompanion(traveller);
    expect(flight.land()).toBe(false);
    expect(play.advance(0, idleInput).poses.find((pose) => pose.id === resident.id)).toMatchObject({
        x: resident.x,
        z: resident.z
    });
});
