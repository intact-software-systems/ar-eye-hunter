import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { cameraDepth, lagoonSites } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('cove');
const creation = { ...createObject(world, 'friend', { x: 0, z: 3 }), sketch: createTrout() };
const playback = { sample: idleInput, view: undefined, elapsed: 1 / 60, reduced: false, cancel: false };

it('lowers the chase view without influencing the next drive step or camera cycle', () => {
    const car = setAbility(creation, 'Drive', true);
    const road = { ...world, objects: [car] };
    const play = new SoloPlay(road);
    const steady = new SoloPlay(road);
    play.startAtCreation(car.id);
    steady.startAtCreation(car.id);
    const frame = play.advance(0, idleInput);
    expect(play.tripFrame({ ...playback, frame })).toBe(frame);
    play.tripCamera.select('Drive');
    const shot = play.tripFrame({ ...playback, frame, elapsed: 1 });
    expect(shot.camera.y).toBeLessThan(frame.camera.y - 1);
    expect(shot.camera.pitch).toBeGreaterThan(frame.camera.pitch);
    expect({ ...shot, camera: frame.camera }).toEqual(frame);
    expect(frame).toEqual(steady.advance(0, idleInput));
    const sample = { ...idleInput, move: 1, camera: true };
    const seat = play.advance(1 / 60, sample);
    expect(seat).toEqual(steady.advance(1 / 60, sample));
    expect(play.tripFrame({ ...playback, sample, frame: seat })).toBe(seat);
    expect(play.tripCamera.shot).toBe('Steady');
});

it('banks gently into turns, levels out and honors reduced motion immediately', () => {
    const play = new SoloPlay(world);
    const sample = { ...idleInput, strafe: 1 };
    const frame = play.advance(1 / 60, sample, 'Fly');
    const flight = { ...playback, frame, view: 'Fly' as const };
    play.tripCamera.select('Bank');
    const turn = play.tripFrame({ ...flight, sample }).camera;
    expect(turn.roll).toBeLessThan(0);
    expect(turn.roll).toBeGreaterThan(-.1);
    expect(Math.abs(play.tripFrame(flight).camera.roll!)).toBeLessThan(Math.abs(turn.roll!));
    expect(play.tripFrame({ ...flight, reduced: true })).toBe(frame);
    expect(play.tripCamera.shot).toBe('Steady');
});

it('descends gradually from the swimmer view into real water and restores the original framing', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    const { water } = lagoonSites(terrain, { radius: 2.3, height: 2 })[0];
    const fish: WorldObject = {
        ...creation,
        ...water,
        solid: false,
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
    };
    const play = new SoloPlay({ ...world, objects: [fish], terrain });
    const view = { id: fish.id, mode: 'Follow' as const };
    const frame = play.advance(0, idleInput, view);
    play.tripCamera.select('Dive');
    let camera = frame.camera;
    expect(camera.y).toBeGreaterThan(0);
    for (let i = 0; i < 120; i++) {
        const next = play.tripFrame({ ...playback, frame, view }).camera;
        expect(Math.abs(next.y - camera.y)).toBeLessThan(.12);
        camera = next;
    }
    expect(cameraDepth(terrain, camera)).toBeGreaterThan(.1);
    play.tripCamera.select('Steady');
    expect(play.tripFrame({ ...playback, frame, view })).toBe(frame);
});

it('tracks the companion while the player walks, and stops when the companion leaves', () => {
    const play = new SoloPlay({ ...world, objects: [creation] });
    play.setCompanion({ home: creation, travelling: true, here: true });
    play.tripCamera.select('Companion');
    const sample = { ...idleInput, strafe: 1 };
    for (let step = 0; step < 120; step++) {
        const frame = play.advance(1 / 60, sample);
        const { camera } = play.tripFrame({ ...playback, frame, sample });
        const friend = frame.poses[0];
        expect(camera.x).toBeCloseTo(friend.x);
        expect(camera.z).toBeGreaterThan(friend.z);
    }
    play.setCompanion({ home: undefined, travelling: false, here: false });
    const frame = play.advance(0, idleInput);
    expect(play.tripFrame({ ...playback, frame })).toBe(frame);
    expect(play.tripCamera.shot).toBe('Steady');
});

it.each(['Arrival', 'Awakening'] as const)('finishes %s in under three seconds and yields on the first input', (shot) => {
    const play = new SoloPlay({ ...world, objects: [creation] });
    const frame = play.advance(0, idleInput);
    play.tripCamera.select(shot, creation.id);
    expect(play.tripFrame({ ...playback, frame, elapsed: 1 }).camera).not.toEqual(frame.camera);
    expect(play.tripFrame({ ...playback, frame, elapsed: 1.95 })).toBe(frame);
    expect(play.tripCamera.shot).toBe('Steady');
    play.tripCamera.select(shot, creation.id);
    expect(play.tripFrame({ ...playback, frame, sample: { ...idleInput, lookX: .01 } })).toBe(frame);
    expect(play.tripCamera.shot).toBe('Steady');
    play.tripCamera.select(shot, creation.id);
    expect(play.tripFrame({ ...playback, frame, cancel: true })).toBe(frame);
    expect(play.tripCamera.shot).toBe('Steady');
});

it('keeps the low lens in front of a low wall that the normal chase clears', () => {
    const car = setAbility(creation, 'Drive', true);
    const wall = { ...creation, id: 'wall', z: creation.z + 3 };
    const play = new SoloPlay({ ...world, objects: [car, wall] });
    play.startAtCreation(car.id);
    const frame = play.advance(0, idleInput);
    expect(frame.camera.z).toBeGreaterThan(wall.z);
    play.tripCamera.select('Drive');
    const { camera } = play.tripFrame({ ...playback, frame });
    expect(camera.z).toBeLessThan(wall.z - .3);
    expect(camera.z).toBeGreaterThan(car.z + 1);
});
