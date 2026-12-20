import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld, replaceObject, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const cove = { ...createWorld('cove'), sketch: createTrout() };
const drawing = createObject(cove, 'Ripple', { x: 11, z: -14 });
const fish: WorldObject = {
    ...drawing,
    speed: 3,
    solid: false,
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
};
const steering = { id: fish.id, mode: 'Become' as const };

it('dives, steers and keeps a home relative to the cove surface', () => {
    const world = { ...cove, objects: [fish] };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.startAtCreation(fish.id);
    const start = play.advance(0, idleInput, steering).poses[0];
    expect(start.y).toBeLessThan(-3.41);
    for (let tick = 0; tick < 30; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1, strafe: .5, lift: -1 }, steering);
    }
    const pose = play.advance(0, idleInput, steering).poses[0];
    expect(pose.y).toBeCloseTo(start.y - .5);
    expect(pose.x).not.toBeCloseTo(start.x);
    expect(pose.yaw).not.toBeCloseTo(start.yaw);
    const home = play.steeredHome(fish, steering);
    if (typeof home === 'string') {
        throw Error(home);
    }
    expect(home.swim?.homeDepth).toBeCloseTo(.62);
    const kept = replaceObject(world, home);
    expect(validateWorld(kept)).toEqual([]);
    expect(new SoloPlay(kept).advance(0, idleInput).poses[0]).toMatchObject({ x: pose.x, y: pose.y, z: pose.z });
    expect(new SoloPlay(world).advance(0, idleInput).poses[0]).toEqual(start);
});

it('stops the swimmer at the edge and bottom of the cove', () => {
    const play = new SoloPlay({ ...cove, objects: [fish] });
    for (let tick = 0; tick < 600; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1, lift: -1 }, steering);
    }
    const pose = play.advance(0, idleInput, steering).poses[0];
    expect(pose.x).not.toBeCloseTo(fish.x);
    expect(pose.x).toBeGreaterThan(3.95);
    expect(pose.x).toBeLessThan(18);
    expect(pose.y).toBeGreaterThanOrEqual(-11.41);
});

it('starts Float at water level, stays between the banks and keeps the chosen spot', () => {
    const boat = setAbility(drawing, 'Float', true);
    const world = { ...cove, objects: [boat] };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.startAtCreation(boat.id);
    const start = play.advance(0, idleInput);
    expect(start.occupied).toBe(boat.id);
    expect(start.poses[0].y).toBeCloseTo(-3.41);
    for (let tick = 0; tick < 300; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const pose = play.advance(0, idleInput).poses[0];
    expect(pose.z).toBeLessThan(-15);
    expect(pose.z).toBeGreaterThan(-20);
    expect(pose.y).toBeCloseTo(-3.41);
    const home = play.steeredHome(boat, undefined);
    if (typeof home === 'string') {
        throw Error(home);
    }
    expect(home.height).toBe(0);
    const kept = replaceObject(world, home);
    expect(validateWorld(kept)).toEqual([]);
    expect(new SoloPlay(kept).advance(0, idleInput).poses[0]).toMatchObject({ x: pose.x, y: pose.y, z: pose.z });
});

it('keeps the portrait follow camera out of the bank when the swimmer dives', () => {
    const nearBank = { ...fish, z: -10.5 };
    const world = { ...cove, objects: [nearBank] };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    for (let tick = 0; tick < 240; tick++) {
        play.advance(1 / 60, { ...idleInput, lift: -1 }, steering);
    }
    const frame = play.advance(0, { ...idleInput, aspect: 390 / 844 }, { id: fish.id, mode: 'Follow' });
    expect(frame.camera.z).toBeLessThan(-6);
});

it('reports camera immersion from the cove surface while diving', () => {
    const play = new SoloPlay({ ...cove, objects: [fish] });
    for (let tick = 0; tick < 240; tick++) {
        play.advance(1 / 60, { ...idleInput, lift: -1 }, steering);
    }
    const frame = play.advance(0, idleInput, steering);
    expect(frame.camera.y).toBeLessThan(-3.41);
    expect(frame.depth).toBeCloseTo(-3.41 - frame.camera.y);
});

it('starts a seaplane on water and a flying-only drawing above the banks', () => {
    const bird = setAbility({ ...drawing, height: 2 }, 'Fly', true);
    const plane = setAbility(setAbility(drawing, 'Fly', true), 'Float', true);
    expect(validateWorld({ ...cove, objects: [bird] })).toEqual([]);
    expect(validateWorld({ ...cove, objects: [plane] })).toEqual([]);
    const airborne = new SoloPlay({ ...cove, objects: [bird] });
    expect(airborne.advance(0, idleInput).poses[0].y).toBe(2);
    const floating = new SoloPlay({ ...cove, objects: [plane] });
    expect(floating.advance(0, idleInput).poses[0].y).toBeCloseTo(-3.41);
});

it('can fly across a cove bank at constant height after lifting off the water', () => {
    const plane = setAbility(setAbility(drawing, 'Fly', true), 'Float', true);
    const play = new SoloPlay({ ...cove, objects: [plane] });
    play.startAtCreation(plane.id);
    for (let tick = 0; tick < 50; tick++) {
        play.advance(1 / 60, { ...idleInput, lift: 1 });
    }
    for (let tick = 0; tick < 180; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const pose = play.advance(0, idleInput).poses[0];
    expect(pose.z).toBeLessThan(-22);
    expect(pose.y).toBeCloseTo(1.59);
    for (let tick = 0; tick < 30; tick++) {
        play.advance(1 / 60, { ...idleInput, lift: -1 });
    }
    expect(play.advance(0, idleInput).poses[0].y).toBeCloseTo(0);
});

it.each([-3, -14])('can reverse a Drive + Float drawing away from the cliff from z=%i', (z) => {
    const car = setAbility(setAbility({ ...drawing, z }, 'Drive', true), 'Float', true);
    const world = { ...cove, objects: [car] };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.startAtCreation(car.id);
    for (let tick = 0; tick < 120; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const stopped = play.advance(0, idleInput).poses[0];
    expect(stopped.z).toBeLessThan(z - .5);
    expect(stopped.z).toBeGreaterThan(z === -3 ? -6 : -20);
    expect(stopped.y).toBeCloseTo(z === -3 ? 0 : -3.41);
    const home = play.steeredHome(car, undefined);
    expect(home).toMatchObject({ height: 0 });
    for (let tick = 0; tick < 60; tick++) {
        play.advance(1 / 60, { ...idleInput, move: -1 });
    }
    expect(play.advance(0, idleInput).poses[0].z).toBeGreaterThan(stopped.z + 1);
});

it.each(['Drive', 'Float'] as const)('settles a %s drawing from an old ledge home onto the water', (power) => {
    const boat = setAbility({ ...drawing, z: -7, material: power === 'Drive' ? 'Wood' : undefined }, power, true);
    const world = { ...cove, objects: [boat] };
    expect(validateWorld(world)).toEqual([]);
    const play = new SoloPlay(world);
    play.startAtCreation(boat.id);
    for (let tick = 0; tick < 100; tick++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const pose = play.advance(0, idleInput).poses[0];
    expect(pose.z).toBeLessThan(-10);
    expect(pose.y).toBeCloseTo(-3.41);
    expect(play.steeredHome(boat, undefined)).toMatchObject({ height: 0 });
});

it('frames the painted side of a visited cove swimmer from the channel until the player moves', () => {
    const trout = { ...fish, z: -10.5 };
    const play = new SoloPlay({ ...cove, objects: [trout] });
    const portrait = { ...idleInput, aspect: 390 / 844 };
    play.visitCreation(trout.id, portrait.aspect);
    const first = play.advance(0, portrait);
    expect(first.camera.z).toBeLessThan(trout.z);
    expect(first.camera.z).toBeGreaterThan(-20);
    expect(Math.abs(Math.cos(first.camera.pitch))).toBeGreaterThan(.45);
    const moving = play.advance(1 / 60, { ...portrait, move: 1 });
    expect(moving.camera.y).toBeGreaterThan(0);
});
