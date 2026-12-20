import { PerspectiveCamera, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { observer } from '../../../../apps/fjordfall/src/play/exploration-map.ts';
import { visiblePlayers } from '../../../../apps/fjordfall/src/scene/player-avatars.ts';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import {
    idleInput,
    SoloPlay,
    type Camera
} from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { nearClip, verticalFovDegrees } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/lagoon-sites.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { cameraDepth } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

function phoneLens(camera: Camera) {
    const lens = new PerspectiveCamera(verticalFovDegrees, 390 / 844, nearClip, 300);
    lens.position.set(camera.x, camera.y, camera.z);
    lens.rotation.set(camera.pitch, camera.yaw, 0, 'YXZ');
    lens.updateMatrixWorld();
    return lens;
}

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
    play.tripCamera.select('Surface');
    const underwater = play.tripFrame({ ...playback, frame, view });
    expect(cameraDepth(terrain, underwater.camera)).toBeGreaterThan(.1);
    expect(play.tripFrame({ ...playback, frame, view, elapsed: 1.75 }).camera.y).toBeGreaterThan(0);
    expect(play.tripFrame({ ...playback, frame, view, sample: { ...idleInput, lift: 1 } })).toBe(frame);
    expect(play.tripCamera.shot).toBe('Steady');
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

it('reports free flight depth only when the smooth dive camera actually passes underwater', () => {
    const terrain = createTerrain('Archipelago', 256, 715);
    const { shore } = lagoonSites(terrain, { radius: 2.3, height: 2 })[0];
    const play = new SoloPlay({ ...world, terrain });
    play.restoreWalk({ ...shore, yaw: 0, pitch: 0, thirdPerson: false });
    play.tripCamera.select('Dive');
    function fly(move: number, lift: number) {
        const sample = { ...idleInput, move, lift };
        const frame = play.advance(1 / 60, sample, 'Fly');
        const presented = play.tripFrame({ ...playback, frame, sample, view: 'Fly' });
        return { frame, presented };
    }
    for (let step = 0; step < 60; step++) {
        fly(1, 0);
    }
    for (let step = 0; step < 15; step++) {
        fly(0, -1);
    }
    const { frame, presented } = fly(0, -1);
    expect(frame.depth).toBeGreaterThan(1);
    expect(presented.camera.y).toBeGreaterThan(0);
    expect(presented.depth).toBe(0);
    for (let step = 0; step < 20; step++) {
        fly(0, -1);
    }
    const submerged = fly(0, -1).presented;
    expect(submerged.camera.y).toBeLessThan(0);
    expect(submerged.depth).toBeCloseTo(-submerged.camera.y);
});

it('abandons an awakening when a wall pins the lens inside the creation', () => {
    const wall = { ...creation, id: 'wall', z: 3.6 };
    const play = new SoloPlay({ ...world, objects: [creation, wall] });
    const frame = play.advance(0, idleInput);
    play.tripCamera.select('Awakening', creation.id);
    const presented = play.tripFrame({ ...playback, frame, elapsed: 2.45 });
    expect(presented.camera).toEqual(frame.camera);
    expect(play.tripCamera.shot).toBe('Steady');
});

it('frames both ends of a nearby trout through the middle of a phone arrival', () => {
    const sample = { ...idleInput, aspect: 390 / 844 };
    const lens = new PerspectiveCamera(verticalFovDegrees, sample.aspect, nearClip, 300);
    const play = new SoloPlay({ ...world, objects: [creation] });
    play.restoreWalk({ x: 0, z: creation.z + 2.5, yaw: 0, pitch: -.25, thirdPerson: false });
    const frame = play.advance(0, sample);
    play.tripCamera.select('Arrival');
    for (const elapsed of [.76, .54, .17]) {
        const { camera } = play.tripFrame({ ...playback, frame, sample, elapsed });
        lens.position.set(camera.x, camera.y, camera.z);
        lens.rotation.set(camera.pitch, camera.yaw, 0, 'YXZ');
        lens.updateMatrixWorld();
        for (const x of [-2.2, 2.2]) {
            const tip = new Vector3(x, .8, creation.z + .3).project(lens);
            expect(Math.abs(tip.x)).toBeLessThan(.96);
            expect(Math.abs(tip.y)).toBeLessThan(.5);
        }
    }
});

it.each([1, 3])('shows the painted side on a sideways drive with nose %i without turning the driver', (forward) => {
    const car = setAbility({ ...creation, forward }, 'Drive', true);
    const play = new SoloPlay({ ...world, objects: [car] });
    play.startAtCreation(car.id);
    const frame = play.advance(1 / 60, { ...idleInput, aspect: 390 / 844, move: 1 });
    const { camera, poses } = frame;
    const heading = poses[0].yaw + forward * Math.PI / 2;
    expect(Math.cos(observer(frame, undefined, undefined).yaw - heading)).toBeCloseTo(1);
    expect(Math.cos(visiblePlayers(frame, 1)[0].yaw - heading)).toBeCloseTo(1);
    expect(Math.cos(camera.yaw - poses[0].yaw)).toBeGreaterThan(.5);
    expect(Math.cos(camera.yaw - heading)).toBeGreaterThan(.75);
    const lens = phoneLens(camera);
    const path = new Vector3(poses[0].x - 8 * Math.sin(heading), 1, poses[0].z - 8 * Math.cos(heading));
    expect(Math.abs(path.project(lens).x)).toBeLessThan(.94);
    const seat = play.advance(1 / 60, { ...idleInput, camera: true });
    expect(Math.cos(seat.camera.yaw - heading)).toBeCloseTo(1);
});

it('separates the walking explorer from a resident straight down the path in portrait', () => {
    const play = new SoloPlay(world);
    play.restoreWalk({ x: 0, z: 0, yaw: 0, pitch: 0, thirdPerson: true });
    const { camera } = play.advance(1 / 60, { ...idleInput, aspect: 390 / 844 });
    const lens = phoneLens(camera);
    const explorer = new Vector3(0, 1.6, 0).project(lens);
    const resident = new Vector3(0, 1.6, -8).project(lens);
    expect(Math.abs(explorer.x - resident.x)).toBeGreaterThan(.32);
    expect(Math.abs(explorer.x)).toBeLessThan(.5);
    expect(Math.abs(resident.x)).toBeLessThan(.5);
});

it('frames a flying drawing and a welcome only until the first control', () => {
    const plane = setAbility(creation, 'Fly', true);
    for (const shot of ['Takeoff', 'Welcome'] as const) {
        const play = new SoloPlay({ ...world, objects: [plane] });
        if (shot === 'Takeoff') {
            play.startAtCreation(plane.id);
            for (let tick = 0; tick < 60; tick++) {
                play.advance(1 / 60, { ...idleInput, lift: 1 });
            }
        }
        else {
            play.setCompanion({ home: plane, travelling: true, here: true });
        }
        const frame = play.advance(0, idleInput);
        play.tripCamera.select(shot);
        const shotFrame = play.tripFrame({ ...playback, frame });
        expect(shotFrame.camera).not.toEqual(frame.camera);
        expect({ ...shotFrame, camera: frame.camera }).toEqual(frame);
        expect(play.tripFrame({ ...playback, frame, cancel: true })).toBe(frame);
        expect(play.tripCamera.shot).toBe('Steady');
        play.tripCamera.select(shot);
        expect(play.tripFrame({ ...playback, frame, reduced: true })).toBe(frame);
    }
});

it('allows room in the portrait for wings outside the drawing', () => {
    function distance(plane: WorldObject) {
        const play = new SoloPlay({ ...world, objects: [plane] });
        play.startAtCreation(plane.id);
        for (let i = 0; i < 60; i++) {
            play.advance(1 / 60, { ...idleInput, lift: 1 });
        }
        const frame = play.advance(0, idleInput);
        play.tripCamera.select('Takeoff');
        const { camera } = play.tripFrame({ ...playback, frame, sample: { ...idleInput, aspect: 390 / 844 } });
        return Math.hypot(camera.x - plane.x, camera.z - plane.z);
    }
    const plain = setAbility(creation, 'Fly', true);
    expect(distance({ ...plain, travelDesign: { version: 1, wings: travelParts.wings } })).toBeGreaterThan(distance(plain));
});
